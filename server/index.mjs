import { randomBytes, randomUUID, createHash, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { openDatabase, transaction } from './database.mjs'
import { admallConfig, createAdmallClient } from './admall-client.mjs'
import { createAdmallMock } from './admall-mock.mjs'
import { createCatalogSync, normalizeExternalShopUrl } from './catalog-sync.mjs'
import { createFulfillment } from './fulfillment.mjs'
import { createSecurity, securityConfig } from './security.mjs'
import { createGuestOrders } from './guest-orders.mjs'
import { orderProgress } from './order-progress.mjs'
import { createShops } from './shops.mjs'
import { createRefunds } from './refunds.mjs'
import { deliveryHold } from './refund-state.mjs'
import { createUsdtPayments, usdtConfig, paymentNetworkKeys, NETWORKS } from './usdt-payments.mjs'
import { alipayConfig, createAlipayPayments } from './alipay-payments.mjs'
import { createManualRefunds } from './manual-refunds.mjs'
import { verifyRefundReceipt } from './refund-receipts.mjs'
import { createMfa } from './mfa.mjs'
import { operationalAlertLabel, setAlertHook } from './operational-alerts.mjs'
import { createSupplierBudget } from './supplier-budget.mjs'
import { monitorBackupHealth } from './backup-health.mjs'
import { assertProductionStartup, readinessReport } from './runtime-readiness.mjs'
import { createNotifier, maskEmail } from './notifier.mjs'
import { createOpsReports } from './ops-reports.mjs'
import { createMailer, mailerConfig } from './mailer.mjs'
import { createAnalytics, VALID_ANALYTICS_EVENT_TYPES } from './analytics.mjs'

const derive = promisify(scrypt)
const nowIso = () => new Date().toISOString()
const fail = (status, message) => { throw Object.assign(new Error(message), { status }) }
const text = (value, label, max = 1000, required = true) => {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) fail(400, `请正确填写${label}`)
  return value.trim()
}
const email = value => {
  const result = text(value, '邮箱', 254).toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result)) fail(400, '邮箱格式不正确')
  return result
}
const safeUser = u => (u ? { id: u.id, email: u.email, name: u.name, role: u.role, agentStatus: u.agent_status, hasPassword: !!u.password, guest: !!u.guest } : null)
const passwordValue = value => {
  if (typeof value !== 'string' || !value || value.length > 128) fail(400, '请正确填写密码')
  return value
}
const hash = value => createHash('sha256').update(value).digest('hex')

async function passwordHash(value) {
  const salt = randomBytes(16).toString('hex')
  return `${salt}:${Buffer.from(await derive(value, salt, 64)).toString('hex')}`
}

async function verifyPassword(value, stored) {
  const [salt, expected] = (stored || 'dummy:00').split(':')
  const actual = Buffer.from(await derive(value || '', salt, 64))
  const target = Buffer.from(expected || '00', 'hex')
  return target.length === actual.length && timingSafeEqual(target, actual)
}

const OFFLINE_SEED_PRODUCTS = [
  {
    id: 'p-2001',
    upstreamProductId: 2001,
    cateId: 101,
    category: 'ChatGPT 会员代充',
    provider: 'OpenAI',
    name: 'ChatGPT Plus / Pro 官方会员直充',
    subtitle: '官方渠道代付开通，零密码接触，进度全程留档。',
    description: '当前处于离线展示模式，配置供货网关并同步后开放实时下单。',
    logo: '/brands/openai.svg',
    type: 1,
    unitName: '份',
    specType: 1,
    attr: [{ attr_name: '订阅档位', attr_values: ['Plus 月度会员'] }],
    active: true,
    listingOnly: true,
    upstreamStatus: 'on_sale',
    onceMinCount: 1,
    onceMaxCount: 5,
    payLimit: 1,
    refundSwitch: 1,
    displayOrder: 1,
    salesPolicy: {
      confirmed: false,
      accountRequirements: '支持未订阅或已到期的 OpenAI 个人账号。',
      warrantySummary: '充值失败全额退回。',
      deliverySla: '付款确认后 1–15 分钟内处理。',
    },
    packages: [
      { id: 'sku-2001-9001', valueId: 9001, skuKey: '订阅档位:Plus 月度会员', name: 'Plus 月度会员', image: '/brands/openai.svg', dealerPriceCents: 9600, price: 14500, agentPrice: 12000, stock: 50, duration: '1 个月', region: '全球通用' },
    ],
  },
]

export function createApi({
  database = process.env.DATABASE_PATH || '.local/data/xbuding.sqlite',
  origin = process.env.APP_ORIGIN || 'http://127.0.0.1:5190',
  testMode = process.env.NODE_ENV !== 'production',
  security: securityOptions = {},
  admall: admallOptions = {},
  payments: paymentOptions = {},
  notify: notifyOptions = {},
  mailer: mailerOptions = {},
  worker = true,
} = {}) {
  const runtimeEnv = securityOptions.env || process.env
  const clock = securityOptions.now || Date.now
  const nowStamp = () => new Date(clock()).toISOString()
  const demoAccounts = testMode && runtimeEnv.APP_DEMO_ACCOUNTS === 'true'
  const simulatedPayments = testMode && runtimeEnv.APP_SIMULATED_PAYMENTS === 'true'
  // Production always requires admins to have TOTP enabled before touching /api/admin/*.
  const requireAdminMfa = !testMode || runtimeEnv.APP_REQUIRE_ADMIN_MFA === 'true'

  const config = securityConfig(runtimeEnv, testMode, origin)
  const admallCfg = admallConfig(runtimeEnv)
  const usdt = usdtConfig(runtimeEnv)
  const alipayCfg = alipayConfig(runtimeEnv)
  const envShop16688Url = normalizeExternalShopUrl(runtimeEnv.SHOP_16688_URL || '', 'SHOP_16688_URL')
  const DEFAULT_CNY_LABEL = '支付宝 / 微信支付'
  const DEFAULT_CNY_HINT = '点击弹出付款二维码，手机微信或支付宝扫一扫即可完成付款并自动发卡'
  const DEFAULT_16688_SUPPLIER_CODE = ''
  // Browse-only launch: ordering is closed whenever no payment channel can actually collect money,
  // or when explicitly paused. Catalog, prices, help, guest lookup and agent applications stay available.
  const orderingOpen = (usdt.enabled || alipayCfg.enabled || simulatedPayments) && runtimeEnv.APP_ORDERING_PAUSED !== 'true'
  const rawOrderingNotice = runtimeEnv.APP_ORDERING_NOTICE === undefined
    ? '支付通道即将开放，当前可浏览全部商品与实时报价。'
    : String(runtimeEnv.APP_ORDERING_NOTICE || '')
  const orderingNotice = ['off', 'none'].includes(rawOrderingNotice.trim().toLowerCase()) ? '' : rawOrderingNotice.trim().slice(0, 120)
  const assertOrderingOpen = () => {
    if (!orderingOpen) throw Object.assign(new Error(orderingNotice || '本站暂未开放下单'), { status: 503, code: 'ORDERING_CLOSED' })
  }
  const notifier = createNotifier(runtimeEnv, { fetchImpl: notifyOptions.fetchImpl || fetch, now: clock, origin })

  // Strict safety boundaries: real money or real dealer wallet never meets demo accounts, simulated payments, or mock upstream.
  if (admallCfg.mode === 'live' && (demoAccounts || simulatedPayments)) {
    throw new Error('ADMALL_MODE=live requires APP_DEMO_ACCOUNTS=false and APP_SIMULATED_PAYMENTS=false')
  }
  if (usdt.mode === 'live' && (demoAccounts || simulatedPayments)) {
    throw new Error('USDT_MODE=live requires APP_DEMO_ACCOUNTS=false and APP_SIMULATED_PAYMENTS=false')
  }
  if (usdt.mode === 'live' && admallCfg.mode === 'mock') {
    throw new Error('USDT_MODE=live cannot be combined with ADMALL_MODE=mock')
  }
  if (alipayCfg.isLive && (demoAccounts || simulatedPayments)) {
    throw new Error(`ALIPAY_MODE=${alipayCfg.mode} requires APP_DEMO_ACCOUNTS=false and APP_SIMULATED_PAYMENTS=false`)
  }
  if (alipayCfg.isLive && admallCfg.mode === 'mock') {
    throw new Error(`ALIPAY_MODE=${alipayCfg.mode} cannot be combined with ADMALL_MODE=mock`)
  }

  const db = openDatabase(database)
  setAlertHook(db, a => {
    notifier.send('alert', a.label, [a.target ? `对象：${a.target}` : '', `代码：${a.code}`], { dedupeKey: 'alert:' + a.key, path: '/admin' })
  })
  const mfa = createMfa(db, { env: runtimeEnv, now: clock })
  const security = createSecurity(db, config, { ...securityOptions, verifyPassword, mfa })

  const mockServer = admallCfg.mode === 'mock'
    ? (admallOptions.mock || createAdmallMock({
        accessKey: admallCfg.accessKey,
        secretKey: admallCfg.secretKey,
        tzOffsetHours: admallCfg.tzOffsetHours,
        now: clock,
        autoShipAfterPolls: admallOptions.autoShipAfterPolls ?? 1,
      }))
    : null

  const admall = createAdmallClient(admallCfg, {
    fetchImpl: admallOptions.fetchImpl || fetch,
    now: clock,
    mockTransport: mockServer?.transport || null,
  })

  const audit = (u, action, target, detail = '') =>
    db.prepare('INSERT INTO audit(actor,action,target,detail,created_at) VALUES (?,?,?,?,?)').run(u.id, action, target, detail, nowStamp())
  const event = (id, title, body = '') =>
    db.prepare('INSERT INTO events(order_id,title,body,created_at) VALUES (?,?,?,?)').run(id, title, body, nowStamp())

  const mailer = createMailer(db, {
    config: mailerConfig(runtimeEnv),
    origin,
    fetchImpl: mailerOptions.fetchImpl || fetch,
    ...(mailerOptions.smtpSend ? { smtpSend: mailerOptions.smtpSend } : {}),
    now: clock,
  })
  const agentProgramEnabled = runtimeEnv.APP_AGENT_PROGRAM_ENABLED === 'true' || testMode
  const catalogSync = createCatalogSync(db, { admall, config: admallCfg, env: runtimeEnv, agentProgramEnabled, audit, now: clock })
  const ops = createOpsReports(db, { notifier, catalogSync, admallCfg, env: runtimeEnv, now: clock })
  const budget = createSupplierBudget(db, { mode: admallCfg.mode, env: runtimeEnv, now: clock })
  const fulfillment = createFulfillment(db, {
    admall,
    catalogSync,
    budget,
    env: runtimeEnv,
    event,
    audit,
    onDelivered: id => mailer.sendOrderDelivered(id),
    now: clock,
  })

  const getReadiness = () =>
    readinessReport({
      db,
      env: runtimeEnv,
      origin,
      security: config,
      mfa,
      admallCfg,
      budget,
      products: catalogSync.rawProducts(),
      notifications: notifier.status(),
      now: clock(),
    })

  try {
    assertProductionStartup(getReadiness(), { env: { ...runtimeEnv, NODE_ENV: process.env.NODE_ENV || runtimeEnv.NODE_ENV } })
  } catch (err) {
    setAlertHook(db, null)
    db.close()
    throw err
  }

  const backupMonitorEnabled = runtimeEnv.BACKUP_MONITOR_ENABLED === 'true' || process.env.NODE_ENV === 'production'
  if (backupMonitorEnabled) monitorBackupHealth(db, clock())
  const backupTimer = worker && backupMonitorEnabled
    ? setInterval(() => { try { monitorBackupHealth(db, clock()) } catch {} }, 60000)
    : null
  backupTimer?.unref?.()

  if (demoAccounts) {
    for (const [id, name, role, agentStatus] of [
      ['dev-customer', '体验客户', 'customer', 'none'],
      ['dev-agent', '星河工作室', 'agent', 'approved'],
      ['dev-admin', 'Lens', 'admin', 'none'],
    ]) {
      db.prepare('INSERT OR IGNORE INTO users VALUES (?,?,?,?,?,?,?)').run(id, `${role}@example.test`, name, null, role, agentStatus, nowIso())
    }
  } else {
    db.prepare("DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE password IS NULL OR id LIKE 'dev-%')").run()
  }

  // Bootstrap initial catalog if empty
  const existingProductCount = db.prepare('SELECT COUNT(*) n FROM products').get().n
  let readyPromise = Promise.resolve()
  if (existingProductCount === 0) {
    if (admallCfg.mode === 'mock') {
      readyPromise = catalogSync.syncAll().catch(err => console.error('Initial mock sync failed:', err.message))
    } else if (admallCfg.mode === 'disabled') {
      const ins = db.prepare('INSERT OR IGNORE INTO products(id,upstream_product_id,data) VALUES (?,?,?)')
      for (const p of OFFLINE_SEED_PRODUCTS) ins.run(p.id, p.upstreamProductId, JSON.stringify(p))
    }
  }

  const paymentNetworks = paymentNetworkKeys(runtimeEnv).map(key => ({
    key,
    label: NETWORKS[key].label,
    confirmations: NETWORKS[key].confirmations,
  }))
  const allowedOrigins = new Set([origin, origin.replace('127.0.0.1', 'localhost')])

  let usdtRateGetter = () => Math.round((Number(runtimeEnv.USDT_CNY_RATE || runtimeEnv.ADMALL_CNY_MULTIPLIER || 7.2) || 7.2) * 10000)

  const shops = createShops(db, {
    products: () => catalogSync.rawProducts(),
    exposeProduct: (p, u) => catalogSync.exposeProduct(p, u),
    serialize: (r, a) => serialize(r, a),
    audit,
    event,
    testMode,
    env: runtimeEnv,
    nowMs: clock,
    getUsdtRateBp: () => usdtRateGetter(),
  })
  const refunds = createRefunds(db, {
    audit,
    event,
    testMode,
    fulfillment,
    now: clock,
    manualReceiptEnabled: runtimeEnv.MANUAL_REFUND_RECEIPTS_ENABLED === 'true' && usdt.mode !== 'mock',
  })
  const guests = createGuestOrders(db, { secureCookies: config.secureCookies, passwordHash, verifyPassword, security, now: clock })
  const analytics = createAnalytics(db, {
    products: () => catalogSync.rawProducts(),
    now: clock,
    selfHostname: new URL(origin).hostname,
  })
  const agentFeeUsdt = Math.max(0.01, Number(runtimeEnv.AGENT_FEE_USDT ?? 5) || 5)
  const agentFeeMicro = Math.round(agentFeeUsdt * 1_000_000)

  function findUserAgentOrders(userId) {
    return db.prepare('SELECT * FROM orders WHERE user_id=? ORDER BY created_at DESC').all(userId).filter(r => {
      try {
        return JSON.parse(r.snapshot || '{}').kind === 'agent_activation'
      } catch {
        return false
      }
    })
  }

  function confirmPayment(id, { channel, reference = '' }) {
    const row = db.prepare('SELECT * FROM orders WHERE id=?').get(id)
    if (!row || row.payment === 'paid') return
    if (row.status !== 'pending') fail(409, '订单已关闭，请重新下单')
    const snap = JSON.parse(row.snapshot || '{}')
    if ((usdt.mode === 'live' || alipayCfg.isLive) && channel !== 'simulator' && snap.realPaymentEligible !== true) {
      fail(409, '此订单创建时尚未开启正式收款，请重新下单')
    }
    if (snap.kind === 'agent_activation') {
      db.prepare('INSERT INTO payments VALUES (?,?,?,?,?)').run(randomUUID(), id, row.amount, channel, nowStamp())
      db.prepare("UPDATE orders SET status='completed',payment='paid',fulfillment='delivered',delivery_note=? WHERE id=?")
        .run(`${snap.feeUsdt || agentFeeUsdt} USDT 代理开通费已到账，您的一级代理资格与独立分店权限已自动激活。`, id)
      db.prepare("UPDATE users SET role='agent',agent_status='approved' WHERE id=? AND role!='admin'").run(row.user_id)
      db.prepare("UPDATE applications SET status='approved' WHERE user_id=?").run(row.user_id)
      event(
        id,
        `${snap.feeUsdt || agentFeeUsdt} USDT 开通费已到账，一级代理已自动激活`,
        `已确认转账${reference ? `（${reference.slice(0, 10)}…${reference.slice(-6)}）` : ''}。您的账户已自动升级为一级代理，现可享全站代理供货价并前往 /agent/shop 免费开设独立分店。`
      )
      try {
        notifier.send('order.paid', `新的一级代理已付费 ${snap.feeUsdt || agentFeeUsdt} USDT 自动开通`, [
          `订单：${id}`,
          `渠道：${channel}`,
          `代理：${maskEmail(row.contact)}`,
        ], { path: '/admin' })
      } catch {}
      analytics.recordServerOrderEvent(null, 'order_paid', row, { channel, kind: 'agent_activation' })
      return
    }
    shops.assertPayable(id)
    db.prepare('INSERT INTO payments VALUES (?,?,?,?,?)').run(randomUUID(), id, row.amount, channel, nowStamp())
    db.prepare("UPDATE orders SET status='active',payment='paid',fulfillment='queued' WHERE id=?").run(id)
    if (snap.productId && snap.packageId) {
      catalogSync.decrementManualStock(snap.productId, snap.packageId, snap.quantity || 1)
    }
    shops.accrue(id, row.user_id)
    if (channel === 'simulator') {
      event(id, '测试付款已确认', '系统即将向供货端提交订单，处理结果会同步在本页。')
    } else if (channel.startsWith('alipay:')) {
      event(id, '支付宝扫码付款已到账', `已确认收款流水${reference ? `（${reference}）` : ''}，正在自动向供货端派单。`)
    } else {
      event(id, '链上付款已到账', `已确认转账${reference ? `（${reference.slice(0, 10)}…${reference.slice(-6)}）` : ''}，正在自动向供货端派单。`)
    }
    try {
      notifier.send('order.paid', `新订单已付款 ¥${(row.amount / 100).toFixed(2)}`, [
        `订单：${id}`,
        `商品：${snap.name || ''}${snap.packageName ? ' · ' + snap.packageName : ''} ×${snap.quantity || 1}`,
        `渠道：${channel}${snap.shop?.name ? ` · 分店 ${snap.shop.name}` : ''}`,
        `联系：${maskEmail(row.contact)}`,
      ], { path: '/admin' })
    } catch {}
    analytics.recordServerOrderEvent(null, 'order_paid', row, { channel })
    queueMicrotask(() => {
      fulfillment.submitOrderNow(id).catch(() => {})
    })
  }

  const payments = createUsdtPayments(db, {
    config: usdt,
    onPaid: confirmPayment,
    onReview: info => {
      const titleMap = {
        unmatched: `收到待核对链上转账 ${info.amount} ${info.asset}`,
        late: `收到超时/待确认转账 ${info.amount} ${info.asset}`,
        duplicate: `检测到重复链上转账 ${info.amount} ${info.asset}`,
      }
      notifier.send(
        'alert',
        titleMap[info.status] || `链上转账待核对 ${info.amount} ${info.asset}`,
        [
          `网络：${info.label || info.network.toUpperCase()}`,
          `实到：${info.amount} ${info.asset}${info.expectedAmount ? `（疑似应付 ${info.expectedAmount} ${info.asset}）` : ''}`,
          ...(info.suggestedOrderId ? [`疑似订单：${info.suggestedOrderId}（可在后台「收款核对」一键绑定入账）`] : ['状态：未自动匹配订单，请前往后台「收款核对」处理']),
          `哈希：${String(info.txHash || '').slice(0, 14)}…${String(info.txHash || '').slice(-8)}`,
        ],
        { dedupeKey: `transfer:${info.network}:${info.txHash}`, path: '/admin' }
      )
    },
    event,
    audit,
    now: paymentOptions.now || clock,
    fetchImpl: paymentOptions.fetchImpl || fetch,
  })
  usdtRateGetter = () => payments.currentRate()?.rateBp || Math.round((Number(runtimeEnv.USDT_CNY_RATE || runtimeEnv.ADMALL_CNY_MULTIPLIER || 7.2) || 7.2) * 10000)
  const alipayPayments = createAlipayPayments(db, {
    config: alipayCfg,
    origin,
    onPaid: confirmPayment,
    event,
    audit,
    now: paymentOptions.now || clock,
    fetchImpl: paymentOptions.fetchImpl || fetch,
  })

  const receiptsEnabled = runtimeEnv.MANUAL_REFUND_RECEIPTS_ENABLED === 'true'
  const receiptConfig = receiptsEnabled && !usdt.enabled ? usdtConfig({ ...runtimeEnv, USDT_MODE: 'live' }) : usdt
  const manualRefunds = createManualRefunds(db, {
    refunds,
    audit,
    now: clock,
    enabled: receiptsEnabled && usdt.mode !== 'mock',
    verifyReceipt: payout => verifyRefundReceipt(receiptConfig.networks[payout.network], payout, { fetchImpl: paymentOptions.fetchImpl || fetch, tronApiKey: receiptConfig.tronApiKey }),
  })

  const paymentTimer = worker && paymentOptions.worker !== false && (usdt.mode !== 'disabled' || alipayCfg.isLive)
    ? setInterval(() => {
        payments.tick().catch(() => {})
        alipayPayments.tick().catch(() => {})
      }, paymentOptions.interval || 15000)
    : null
  paymentTimer?.unref?.()

  let syncTickCounter = 0
  if (worker && admallCfg.enabled && admallCfg.mode !== 'mock' && catalogSync.isSyncSwitchEnabled()) {
    catalogSync.refreshBalance().catch(() => {})
  }
  const supplierTimer = worker && admallCfg.enabled
    ? setInterval(() => {
        if (!catalogSync.isSyncSwitchEnabled()) return
        fulfillment.pollDueOrders().catch(() => {})
        syncTickCounter++
        if (syncTickCounter % 30 === 0) {
          catalogSync.syncChanges().catch(() => {})
          catalogSync.refreshOffers().catch(() => {})
          catalogSync.refreshBalance().catch(() => {})
        }
      }, 10000)
    : null
  supplierTimer?.unref?.()

  const opsTimer = worker
    ? setInterval(() => {
        try { shops.autoSettleDueOrders() } catch {}
        ops.tick().catch(() => {})
      }, 60000)
    : null
  opsTimer?.unref?.()
  if (worker && !testMode && notifier.enabled) {
    notifier.send('system', '服务已启动', [`供货：${admallCfg.mode}${admallCfg.spendingEnabled ? '（已开启扣款）' : ''}`, `收款：${usdt.mode}`, `下单：${orderingOpen ? '开放' : '关闭（仅浏览）'}`], { dedupeKey: 'system:startup', throttleMs: 60000 })
  }

  function expireOrders() {
    const rows = db.prepare("SELECT id FROM orders WHERE status='pending' AND expires_at<=?").all(nowStamp())
    if (!rows.length) return
    transaction(db, () => {
      for (const r of rows) {
        db.prepare("UPDATE orders SET status='closed',payment='closed' WHERE id=?").run(r.id)
        event(r.id, '订单已超时关闭', '超过有效付款时间未支付，请返回商城重新下单。')
      }
    })
  }

  function getOrderRow(id, user) {
    const row = db.prepare('SELECT * FROM orders WHERE id=?').get(id)
    if (!row || (user.role !== 'admin' && row.user_id !== user.id)) fail(404, '订单不存在或无权查看')
    return row
  }

  function readCnyChannelSettings() {
    const raw = db.prepare("SELECT value FROM operational_settings WHERE key='cny_channel_16688'").get()?.value
    let saved = null
    if (raw) {
      try { saved = JSON.parse(raw) } catch { saved = null }
    }
    const enabled = saved ? !!saved.enabled : runtimeEnv.SHOP_16688_ENABLED === 'true'
    const shopUrl = saved ? String(saved.shopUrl || '') : envShop16688Url
    const label = String((saved?.label ?? runtimeEnv.SHOP_16688_LABEL) || DEFAULT_CNY_LABEL).trim().slice(0, 40) || DEFAULT_CNY_LABEL
    const hint = String((saved?.hint ?? runtimeEnv.SHOP_16688_HINT) || DEFAULT_CNY_HINT).trim().slice(0, 120) || DEFAULT_CNY_HINT
    const linkedProductCount = catalogSync.rawProducts().filter(p => p.active && (p.externalShopUrl || (p.packages || []).some(k => k.externalShopUrl))).length
    const effective = enabled && (Boolean(shopUrl) || linkedProductCount > 0)
    return {
      enabled,
      effective,
      shopUrl,
      label,
      hint,
      supplierCode: DEFAULT_16688_SUPPLIER_CODE,
      linkedProductCount,
      updatedAt: saved?.updatedAt || null,
    }
  }

  function publicCnyChannel() {
    const s = readCnyChannelSettings()
    return {
      enabled: s.effective,
      configured: s.enabled,
      shopUrl: s.effective ? s.shopUrl : '',
      label: s.label,
      hint: s.hint,
    }
  }

  function resolveOrderCnyUrl(snapshot) {
    if (!snapshot || snapshot.shop || snapshot.kind === 'agent_activation') return null
    const s = readCnyChannelSettings()
    if (!s.effective) return null
    const rawProd = catalogSync.rawProducts().find(p => p.id === snapshot.productId)
    const pack = rawProd?.packages?.find(k => k.id === snapshot.packageId)
    return pack?.externalShopUrl || rawProd?.externalShopUrl || s.shopUrl || null
  }

  function resolveOrderCnyPrice(snapshot) {
    if (!snapshot || snapshot.shop || snapshot.kind === 'agent_activation') return null
    const s = readCnyChannelSettings()
    if (!s.effective) return null
    const rawProd = catalogSync.rawProducts().find(p => p.id === snapshot.productId)
    const pack = rawProd?.packages?.find(k => k.id === snapshot.packageId)
    const unitCents = pack?.externalShopPrice ?? rawProd?.externalShopPrice ?? null
    return Number.isSafeInteger(unitCents) && unitCents > 0
      ? unitCents * Math.max(1, Number(snapshot.quantity || 1))
      : null
  }

  function serialize(row, admin = false) {
    const { request, idempotency_key, ...result } = row
    result.snapshot = JSON.parse(row.snapshot)
    result.events = db.prepare('SELECT title,body,created_at FROM events WHERE order_id=? ORDER BY id').all(row.id)
    result.tickets = db.prepare('SELECT id,message,reply,status,created_at FROM tickets WHERE order_id=? ORDER BY created_at').all(row.id)
    result.supplier = admin ? fulfillment.adminSupplierView(row.id) : fulfillment.publicSupplierView(row.id)
    result.refunds = refunds.forOrder(row.id)
    result.refundSummary = refunds.summary(row)
    result.paymentChannel = db.prepare('SELECT channel FROM payments WHERE order_id=?').get(row.id)?.channel || null
    result.deliveryHold = result.refundSummary.deliveryHold
    result.usdt = usdt.enabled ? payments.invoiceFor(row.id) : null
    result.alipay = alipayCfg.enabled ? alipayPayments.invoiceFor(row.id) : null
    result.cnyPurchaseUrl = result.status === 'pending' ? resolveOrderCnyUrl(result.snapshot) : null
    result.cnyPurchasePrice = result.status === 'pending' ? resolveOrderCnyPrice(result.snapshot) : null
    result.progress = orderProgress(result)
    if (admin) {
      result.customer = safeUser(db.prepare('SELECT * FROM users WHERE id=?').get(row.user_id))
    } else {
      delete result.assigned_to
      delete result.user_id
    }
    return result
  }

  function canonicalOrderRequest(b, contact) {
    return JSON.stringify({
      packageId: String(b.packageId || ''),
      quantity: Number(b.quantity ?? 1),
      contact,
      note: String(b.note || '').trim(),
      shopSlug: b.shopSlug ? String(b.shopSlug).trim() : undefined,
      buyerInfo: Array.isArray(b.buyerInfo) ? b.buyerInfo : [],
      shipping: b.shipping || undefined,
    })
  }

  function createOrder(user, b, req, guestInfo = null) {
    assertOrderingOpen()
    if (user.role === 'admin' || user.agent_status === 'disabled') fail(403, '管理员或已停用代理账户不能直接下单')
    const packageId = text(b.packageId, '商品规格', 100)
    const contact = email(b.contact)
    const note = text(b.note ?? '', '订单备注', 255, false)
    const key = text(req.headers['idempotency-key'], '下单幂等标识', 100)
    const shopSlug = b.shopSlug === undefined ? undefined : text(b.shopSlug, '分店标识', 32)
    const quantity = b.quantity === undefined ? 1 : Number(b.quantity)
    const requestStr = canonicalOrderRequest(b, contact)

    return transaction(db, () => {
      if (guestInfo) {
        db.prepare('INSERT INTO users VALUES (?,?,?,?,?,?,?)').run(user.id, user.email, user.name, null, 'customer', 'none', nowIso())
      }
      const previous = db.prepare('SELECT * FROM orders WHERE user_id=? AND idempotency_key=?').get(user.id, key)
      if (previous) {
        if (previous.request !== requestStr) fail(409, '下单内容已变化，请刷新页面重新提交')
        return serialize(previous)
      }

      const rawProd = catalogSync.rawProducts().find(p => p.packages.some(k => k.id === packageId))
      if (!rawProd || !rawProd.active) fail(409, '商品已下架或暂停销售')
      if (rawProd.listingOnly || rawProd.upstreamStatus !== 'on_sale') fail(409, '此商品当前仅供浏览或上游缺货暂停')

      const pack = rawProd.packages.find(k => k.id === packageId)
      const cate = catalogSync.getCategoryMap().get(rawProd.cateId)
      const prepared = fulfillment.validateCheckoutInput({
        product: rawProd,
        category: cate,
        quantity,
        buyerInfoInput: b.buyerInfo,
        shippingInput: b.shipping,
      })

      const effectiveStock = rawProd.source === 'manual' && rawProd.fulfillmentMode === 'cdk'
        ? Number(pack.cdkPoolAvailable ?? 0)
        : Number(pack.stock ?? 0)
      if (effectiveStock < quantity) fail(409, `当前规格库存仅剩 ${effectiveStock} ${rawProd.unitName || '份'}`)
      const inverted = (pack.price != null && pack.price < pack.dealerPriceCents) || (agentProgramEnabled && pack.agentPrice != null && pack.agentPrice < pack.dealerPriceCents)
      if (inverted) fail(409, '该规格供货价格正在校准，暂时停止下单')

      const shopQuote = agentProgramEnabled && shopSlug ? shops.quote(shopSlug, packageId) : null
      const unitPrice = shopQuote
        ? shopQuote.retail
        : agentProgramEnabled && user.role === 'agent' && user.agent_status === 'approved'
          ? pack.agentPrice
          : pack.price

      if (!Number.isSafeInteger(unitPrice) || unitPrice < 1) {
        fail(409, '此规格售价尚未设定，暂不开放下单')
      }
      if ((usdt.mode === 'live' || alipayCfg.isLive) && db.prepare("SELECT value FROM operational_settings WHERE key='spending_paused'").get()?.value === 'true') {
        fail(409, '系统当前暂停接收新订单，请稍后再试')
      }

      const totalAmount = unitPrice * quantity
      const orderId = `XB${Date.now()}${randomBytes(5).toString('hex').toUpperCase()}`
      const snapshot = {
        productId: rawProd.id,
        upstreamProductId: rawProd.upstreamProductId,
        name: rawProd.name,
        logo: rawProd.logo,
        packageId: pack.id,
        skuKey: pack.skuKey,
        packageName: pack.name,
        quantity,
        unitPrice,
        unitName: rawProd.unitName || '份',
        duration: pack.duration,
        region: pack.region,
        refundSwitch: rawProd.refundSwitch,
        salesPolicy: rawProd.salesPolicy,
        terms: [
          rawProd.salesPolicy?.accountRequirements,
          rawProd.salesPolicy?.warrantySummary,
          rawProd.salesPolicy?.deliverySla,
        ].filter(Boolean).join('\n'),
        realPaymentEligible: usdt.mode === 'live' || alipayCfg.isLive,
        priceType: shopQuote ? '分店零售价' : user.role === 'agent' && user.agent_status === 'approved' ? '代理供货价' : '商城零售价',
        ...(shopQuote ? { shop: shopQuote.shop } : {}),
      }

      db.prepare('INSERT INTO orders(id,user_id,idempotency_key,request,snapshot,amount,contact,note,created_at,expires_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(orderId, user.id, key, requestStr, JSON.stringify(snapshot), totalAmount, contact, note, nowStamp(), new Date(clock() + 1800000).toISOString())

      fulfillment.createSupplierRecord({
        orderId,
        product: rawProd,
        sku: pack,
        quantity,
        prepared,
      })

      if (guestInfo) guests.record({ ...guestInfo, user: { id: user.id }, key }, orderId)
      if (shopQuote) shops.recordOrder(orderId, shopQuote, quantity)

      event(
        orderId,
        '订单已创建',
        alipayCfg.enabled && usdt.enabled
          ? '可在下方选择「支付宝直接扫码付款」或「USDT 链上转账」。'
          : alipayCfg.enabled
            ? '请使用手机支付宝扫描页面付款二维码完成支付。'
            : usdt.enabled
              ? '请选择 USDT 付款网络并按页面显示的精确金额转账。'
              : simulatedPayments
                ? '本地开发环境可使用模拟付款验证自动派单。'
                : '付款通道暂未开放。'
      )
      audit(user, 'order.create', orderId, `${pack.skuKey} x${quantity}`)
      const createdRow = getOrderRow(orderId, user)
      analytics.recordServerOrderEvent(req, 'order_create', createdRow)
      return serialize(createdRow)
    })
  }

  function authenticate(req) {
    const token = /(?:^|;\s*)xb_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1]
    const found = token
      ? db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires_at>?').get(hash(token), clock())
      : undefined
    return found && (!demoAccounts && (!found.password || found.id.startsWith('dev-'))) ? undefined : found
  }

  function issueSession(res, user, req) {
    const old = /(?:^|;\s*)xb_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1]
    if (old) db.prepare('DELETE FROM sessions WHERE token=?').run(hash(old))
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(clock())
    const token = randomBytes(32).toString('hex')
    db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(hash(token), user.id, clock() + 86400000)
    res.setHeader('Set-Cookie', `xb_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400${config.secureCookies ? '; Secure' : ''}`)
    return safeUser(user)
  }

  async function parseBody(req) {
    const chunks = []; let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > 32768) fail(413, '提交内容过长')
      chunks.push(chunk)
    }
    const buffer = Buffer.concat(chunks)
    try {
      const value = JSON.parse(buffer.toString('utf8') || '{}')
      if (!value || Array.isArray(value) || typeof value !== 'object') fail(400, '请求格式不正确')
      return value
    } catch {
      fail(400, '请求格式不正确')
    } finally {
      buffer.fill(0)
      for (const c of chunks) c.fill(0)
    }
  }

  async function route(req, res, path) {
    await readyPromise
    const method = req.method
    if (method !== 'GET') {
      if (!allowedOrigins.has(req.headers.origin)) fail(403, '请求来源无效，请从本站页面重试')
      if (!req.headers['content-type']?.startsWith('application/json')) fail(415, '请求格式不正确')
    }
    if (method === 'POST' && ((path === '/api/dev/session' && !demoAccounts) || (/^\/api\/orders\/[^/]+\/pay$/.test(path) && !simulatedPayments))) {
      fail(403, '当前站点未开放体验登录或模拟付款')
    }

    let user = authenticate(req)
    security.rateRequest(req, user)
    const { _verification, ...b } = method === 'GET' ? {} : await parseBody(req)
    const accessPath = path === '/api/security/challenge' ? '/api' + b.path : path
    user = guests.authenticate(req, accessPath) || user

    if (path === '/api/security/challenge' && method === 'POST') {
      if ((b.path === '/dev/session' && !demoAccounts) || (/^\/orders\/[^/]+\/pay$/.test(b.path || '') && !simulatedPayments)) {
        fail(403, '此操作尚未开放')
      }
      return security.begin(req, res, user, b, demoAccounts)
    }

    if (method === 'POST' && path !== '/api/auth/logout') {
      await security.protect(req, user, path.slice(4), b, _verification, testMode)
      if (user) {
        const fresh = guests.authenticate(req, accessPath) || authenticate(req)
        if (!fresh || fresh.id !== user.id || fresh.password !== user.password || fresh.role !== user.role || fresh.agent_status !== user.agent_status) {
          fail(401, '登录状态或权限已变化，请重新验证后操作')
        }
        user = fresh
      }
    }

    if (path === '/api/session' && method === 'GET') {
      return {
        user: safeUser(user),
        testMode,
        demoAccounts,
        simulatedPayments,
        paymentEnabled: usdt.enabled,
        alipayEnabled: alipayCfg.enabled,
        orderingOpen,
        orderingNotice: orderingOpen ? '' : orderingNotice,
        usdt: usdt.enabled ? payments.options() : null,
        alipay: alipayCfg.enabled ? alipayPayments.options() : null,
        cnyChannel: publicCnyChannel(),
        paymentNetworks,
        supplierMode: admallCfg.mode,
        verificationMode: config.mode,
      }
    }

    if (path === '/api/payment/options' && method === 'GET') {
      if (!usdt.enabled) return null
      await payments.refreshRate()
      return payments.options()
    }

    if (path === '/api/categories' && method === 'GET') {
      return catalogSync.listCategoriesFromDb()
    }

    if (path === '/api/products' && method === 'GET') {
      return catalogSync
        .rawProducts()
        .filter(p => p.active)
        .map(p => catalogSync.exposeProduct(p, user))
    }

    const storefront = /^\/api\/shops\/([a-z][a-z0-9-]{2,31})$/.exec(path)
    if (storefront && method === 'GET') return shops.storefront(storefront[1], user)

    if (path === '/api/auth/register' && method === 'POST') {
      const mail = email(b.email), name = text(b.name, '称呼', 40), password = passwordValue(b.password)
      if (password.length < 10) fail(400, '密码至少需要 10 个字符')
      if (db.prepare('SELECT id FROM users WHERE email=?').get(mail)) fail(409, '此邮箱已注册，请直接登录')
      const digest = await passwordHash(password)
      const id = randomUUID()
      try {
        db.prepare('INSERT INTO users VALUES (?,?,?,?,?,?,?)').run(id, mail, name, digest, 'customer', 'none', nowIso())
      } catch (e) {
        if (e.message.includes('UNIQUE')) fail(409, '此邮箱已注册，请直接登录')
        throw e
      }
      user = db.prepare('SELECT * FROM users WHERE id=?').get(id)
      return issueSession(res, user, req)
    }

    if (path === '/api/auth/login' && method === 'POST') {
      user = db.prepare('SELECT * FROM users WHERE email=?').get(email(b.email))
      if (!(await verifyPassword(passwordValue(b.password), user?.password))) {
        security.log('login_failed', req, 'login')
        fail(401, '邮箱或密码不正确')
      }
      if (user.role === 'admin' && mfa.enabled(user.id)) mfa.verify(user.id, b.otp)
      return issueSession(res, user, req)
    }

    if (path === '/api/dev/session' && method === 'POST' && demoAccounts) {
      if (!['customer', 'agent', 'admin'].includes(b.role)) fail(400, '体验角色无效')
      user = db.prepare('SELECT * FROM users WHERE id=?').get(`dev-${b.role}`)
      return issueSession(res, user, req)
    }

    if (path === '/api/guest/clear' && method === 'POST') return guests.clear(req, res)
    if (path === '/api/guest/lookup' && method === 'POST') return guests.lookup(req, res, b)
    if (path === '/api/guest/orders' && method === 'POST') {
      assertOrderingOpen()
      const info = await guests.prepare(req, b, req.headers['idempotency-key'])
      let result
      if (info.previous) {
        const old = db.prepare('SELECT * FROM orders WHERE id=?').get(info.previous.order_id)
        if (old.request !== canonicalOrderRequest(b, info.previous.contact)) fail(409, '下单内容已变化，请重新确认')
        result = serialize(old)
      } else {
        result = createOrder(info.user, { ...b, contact: info.contact }, req, info)
      }
      guests.grant(req, res, result.id)
      return result
    }

    if ((path === '/api/agent' || path.startsWith('/api/agent/') || path.startsWith('/api/shops/')) && runtimeEnv.APP_AGENT_PROGRAM_ENABLED !== 'true' && !testMode) {
      fail(404, '页面或操作不存在')
    }

    if (path === '/api/agent' && method === 'GET') {
      expireOrders()
      const activeUser = user && !user.guest ? user : null
      const agentOrders = activeUser ? findUserAgentOrders(activeUser.id) : []
      const latestOrder = agentOrders.find(r => r.payment === 'paid') || agentOrders.find(r => r.status === 'pending') || agentOrders[0] || null
      const catalog = catalogSync
        .rawProducts()
        .filter(p => p.active)
        .map(p => {
          const pub = catalogSync.exposeProduct(p, null)
          return {
            ...pub,
            packages: (p.packages || []).map((k, idx) => ({
              ...pub.packages[idx],
              retailPrice: k.price ?? null,
              agentPrice: k.agentPrice ?? null,
            })),
          }
        })
      return {
        user: safeUser(activeUser),
        feeUsdt: agentFeeUsdt,
        application: activeUser ? (db.prepare('SELECT reason,status,created_at FROM applications WHERE user_id=?').get(activeUser.id) || null) : null,
        feeOrder: latestOrder ? serialize(latestOrder) : null,
        catalog,
      }
    }

    if (!user) fail(401, '请先登录')

    if (path === '/api/auth/logout' && method === 'POST') {
      const token = /xb_session=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1]
      if (token) db.prepare('DELETE FROM sessions WHERE token=?').run(hash(token))
      res.setHeader('Set-Cookie', `xb_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${config.secureCookies ? '; Secure' : ''}`)
      return { ok: true }
    }

    if (path === '/api/account/sessions' && method === 'GET') {
      const rawToken = /xb_session=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1]
      return db.prepare('SELECT token,expires_at FROM sessions WHERE user_id=? AND expires_at>? ORDER BY expires_at DESC').all(user.id, clock())
        .map(s => ({ current: s.token === hash(rawToken || ''), expiresAt: s.expires_at }))
    }

    if (path === '/api/account/sessions/revoke' && method === 'POST') {
      const rawToken = /xb_session=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1]
      const result = db.prepare('DELETE FROM sessions WHERE user_id=? AND token!=?').run(user.id, hash(rawToken || ''))
      audit(user, 'account.revoke_sessions', user.id)
      return { revoked: Number(result.changes) }
    }

    if (path === '/api/account/password' && method === 'POST') {
      if (!user.password || user.guest) fail(403, '当前账户不支持修改登录密码')
      const nextPassword = passwordValue(b.newPassword)
      if (nextPassword.length < 10) fail(400, '新密码至少需要 10 个字符')
      const newHash = await passwordHash(nextPassword)
      transaction(db, () => {
        const changed = db.prepare('UPDATE users SET password=? WHERE id=? AND password=?').run(newHash, user.id, user.password)
        if (changed.changes !== 1) fail(409, '密码已变化，请重新登录')
        db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id)
        audit(user, 'account.change_password', user.id)
      })
      return issueSession(res, { ...user, password: newHash }, req)
    }

    if (path === '/api/account/mfa' && method === 'GET') return mfa.status(user.id)
    if (path === '/api/account/mfa/start' && method === 'POST') {
      if (user.role !== 'admin' || user.guest) fail(403, '仅管理员可设置双重验证')
      audit(user, 'mfa.enrollment_start', user.id)
      return mfa.start(user)
    }
    if (path === '/api/account/mfa/enable' && method === 'POST') {
      if (user.role !== 'admin' || user.guest) fail(403, '仅管理员可设置双重验证')
      const result = mfa.enable(user, b.otp)
      audit(user, 'mfa.enabled', user.id)
      res.setHeader('Set-Cookie', `xb_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${config.secureCookies ? '; Secure' : ''}`)
      return result
    }

    expireOrders()

    if (path === '/api/agent' && method === 'POST') {
      assertOrderingOpen()
      if (user.guest || user.role !== 'customer' || user.agent_status === 'approved' || user.agent_status === 'disabled') {
        fail(409, '当前状态无法提交申请')
      }
      const reasonText = text(b.reason, '申请说明', 1000)
      const rateNum = payments.options()?.rate || Number(runtimeEnv.USDT_CNY_RATE || runtimeEnv.ADMALL_CNY_MULTIPLIER || 6.665) || 6.665
      const feeCents = Math.max(100, Math.round(agentFeeUsdt * rateNum * 100))
      const feeOrder = transaction(db, () => {
        db.prepare("INSERT INTO applications VALUES (?,?,'pending',?) ON CONFLICT(user_id) DO UPDATE SET reason=excluded.reason,status='pending',created_at=excluded.created_at")
          .run(user.id, reasonText, nowIso())
        db.prepare("UPDATE users SET agent_status='pending' WHERE id=?").run(user.id)
        const existingPending = findUserAgentOrders(user.id).find(r => r.status === 'pending' && r.payment === 'pending' && Date.parse(r.expires_at) > clock())
        if (existingPending) {
          db.prepare('UPDATE orders SET note=? WHERE id=?').run(reasonText.slice(0, 255), existingPending.id)
          audit(user, 'agent.apply_update', existingPending.id)
          return getOrderRow(existingPending.id, user)
        }
        const orderId = `XB${Date.now()}${randomBytes(5).toString('hex').toUpperCase()}`
        const snapshot = {
          kind: 'agent_activation',
          fixedUsdtMicro: agentFeeMicro,
          feeUsdt: agentFeeUsdt,
          productId: 'agent-tier-1',
          name: '巴小卡AI小店 一级代理资格开通',
          logo: '/favicon.svg',
          packageId: 'pkg-agent-tier-1',
          skuKey: 'agent_tier_1',
          packageName: `一级代理开通费（${agentFeeUsdt} USDT · 终身有效）`,
          quantity: 1,
          unitPrice: feeCents,
          unitName: '项',
          duration: '长期有效',
          region: '全站通用',
          refundSwitch: 1,
          terms: '链上确认支付 5 USDT 后系统自动秒开一级代理资格，立享全站商品代理供货价并可免费开设独立品牌分店。',
          realPaymentEligible: usdt.mode === 'live' || alipayCfg.isLive,
          priceType: `${agentFeeUsdt} USDT 代理开通费`,
        }
        const reqKey = String(req.headers['idempotency-key'] || randomUUID()).slice(0, 100)
        db.prepare('INSERT INTO orders(id,user_id,idempotency_key,request,snapshot,amount,contact,note,created_at,expires_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
          .run(
            orderId,
            user.id,
            reqKey,
            JSON.stringify({ kind: 'agent_activation', feeUsdt: agentFeeUsdt }),
            JSON.stringify(snapshot),
            feeCents,
            user.email,
            reasonText.slice(0, 255),
            nowStamp(),
            new Date(clock() + 1800000).toISOString()
          )
        event(orderId, '已提交一级代理申请，待支付开通费', `请选择 USDT 付款网络并支付 ${agentFeeUsdt} USDT 开通费，链上到账后系统自动秒开一级代理资格与独立分店权限。`)
        audit(user, 'agent.apply', orderId, `${agentFeeUsdt} USDT`)
        const createdRow = getOrderRow(orderId, user)
        analytics.recordServerOrderEvent(req, 'order_create', createdRow, { kind: 'agent_activation' })
        return createdRow
      })
      notifier.send('review.pending', `新的一级代理申请（待付 ${agentFeeUsdt} USDT）`, [`申请人：${user.name} (${maskEmail(user.email)})`, `开通单号：${feeOrder.id}`], { path: '/admin' })
      return { ok: true, orderId: feeOrder.id, order: serialize(feeOrder) }
    }

    if (path === '/api/agent/shop' && method === 'GET') return shops.workspace(user)
    if (path === '/api/agent/shop' && method === 'POST') {
      const result = shops.create(user, b)
      notifier.send('review.pending', '新的代理分店开店申请待审核', [`店主：${user.name} (${maskEmail(user.email)})`], { path: '/admin' })
      return result
    }
    if (path === '/api/agent/shop/settings' && method === 'POST') return shops.configure(user, b)
    if (path === '/api/agent/shop/payout' && method === 'POST') return shops.configurePayout(user, b)
    if (path === '/api/agent/shop/withdrawals' && method === 'POST') {
      const res = shops.requestWithdrawal(user, b)
      const w = res.withdrawal
      notifier.send(
        'withdrawal.requested',
        `分店提现申请 ¥${(w.netAmount / 100).toFixed(2)}${w.estimatedUsdt ? `（≈ ${w.estimatedUsdt} USDT）` : ''}`,
        [
          `分店：${res.workspace.shop?.name || ''} (/s/${res.workspace.shop?.slug || ''})`,
          `店主：${user.name} (${maskEmail(user.email)})`,
          `收款：${w.method === 'usdt' ? `${w.networkLabel} · ${w.account}` : `支付宝 · ${w.account} (${w.accountName})`}`,
          `笔数：关联 ${w.itemCount} 笔订单 · 单号 ${w.id}`,
        ],
        { dedupeKey: 'withdraw:' + w.id, path: '/admin' }
      )
      return res.workspace
    }
    if (path === '/api/agent/shop/resubmit' && method === 'POST') return shops.resubmit(user, b)
    if (path === '/api/agent/shop/products' && method === 'POST') return shops.updateListings(user, b)
    const shopReply = /^\/api\/agent\/shop\/orders\/([^/]+)\/reply$/.exec(path)
    if (shopReply && method === 'POST') return shops.reply(user, shopReply[1], b)

    if (path === '/api/orders' && method === 'GET') {
      if (user.guest) fail(403, '请使用订单查询入口查看单笔游客订单')
      return db.prepare('SELECT * FROM orders WHERE user_id=? ORDER BY created_at DESC').all(user.id).map(r => serialize(r))
    }
    if (path === '/api/orders' && method === 'POST') return createOrder(user, b, req)

    const refundRequest = /^\/api\/orders\/([^/]+)\/refunds(?:\/([^/]+)\/(cancel))?$/.exec(path)
    if (refundRequest && method === 'POST') {
      const row = getOrderRow(refundRequest[1], user)
      if (row.user_id !== user.id) fail(403, '退款申请仅供订单本人操作')
      if (refundRequest[3]) refunds.cancel(user, row, refundRequest[2], b)
      else {
        refunds.request(user, row, b, req.headers['idempotency-key'])
        notifier.send('refund.requested', '客户提交了退款申请', [`订单：${row.id}`, `原因：${String(b.reason || '').slice(0, 120)}`], { dedupeKey: 'refund:' + row.id, path: '/admin' })
      }
      return serialize(getOrderRow(row.id, user))
    }

    const alipayMatch = /^\/api\/orders\/([^/]+)\/payment\/alipay(\/mock)?$/.exec(path)
    if (alipayMatch && method === 'POST') {
      const row = getOrderRow(alipayMatch[1], user)
      if (row.user_id !== user.id) fail(403, '此操作仅供订单所有者使用')
      if (alipayMatch[2]) {
        alipayPayments.simulate(row.id)
        return serialize(getOrderRow(row.id, user))
      }
      shops.assertPayable(row.id)
      await alipayPayments.createInvoice(row.id, { clientIp: security.ip(req) })
      audit(user, 'payment.alipay_invoice', row.id, alipayCfg.mode)
      return serialize(getOrderRow(row.id, user))
    }

    const usdtMatch = /^\/api\/orders\/([^/]+)\/payment\/usdt(\/mock)?$/.exec(path)
    if (usdtMatch && method === 'POST') {
      const row = getOrderRow(usdtMatch[1], user)
      if (row.user_id !== user.id) fail(403, '此操作仅供订单所有者使用')
      if (usdtMatch[2]) {
        payments.simulate(row.id)
        return serialize(getOrderRow(row.id, user))
      }
      if (Object.keys(b).some(k => k !== 'network') || typeof b.network !== 'string') fail(400, '请选择付款网络')
      shops.assertPayable(row.id)
      await payments.refreshRate()
      shops.assertPayable(row.id)
      payments.createInvoice(row.id, b.network)
      audit(user, 'payment.invoice', row.id, b.network)
      return serialize(getOrderRow(row.id, user))
    }

    const orderMatch = /^\/api\/orders\/([^/]+)(?:\/(pay|cancel|supplement|support))?$/.exec(path)
    if (orderMatch) {
      const [, id, action] = orderMatch
      if (method === 'GET' && !action) return serialize(getOrderRow(id, user))
      if (method === 'POST') {
        return transaction(db, () => {
          const row = getOrderRow(id, user)
          if (row.user_id !== user.id) fail(403, '此操作仅供订单所有者使用')
          if (action === 'pay') {
            if (!simulatedPayments) fail(403, '付款尚未开放')
            if (row.payment === 'paid') return serialize(getOrderRow(id, user))
            if (row.status !== 'pending') fail(409, '订单已关闭，请重新下单')
            confirmPayment(id, { channel: 'simulator' })
          } else if (action === 'cancel') {
            if (row.status !== 'pending') fail(409, '仅待支付订单可以取消')
            db.prepare("UPDATE orders SET status='cancelled',payment='closed' WHERE id=?").run(id)
            event(id, '订单已取消')
          } else if (action === 'supplement') {
            if (deliveryHold(db, id)) fail(409, '本订单退款处理中或已停止交付')
            if (row.fulfillment !== 'needs_info') fail(409, '订单当前不需要补充资料')
            const message = text(b.message, '补充说明', 1000)
            db.prepare("UPDATE orders SET fulfillment='processing' WHERE id=?").run(id)
            event(id, '客户已补充资料', message)
          } else if (action === 'support') {
            const message = text(b.message, '售后问题', 1000)
            if (db.prepare("SELECT id FROM tickets WHERE order_id=? AND status='open'").get(id)) fail(409, '此订单已有待处理的售后，请等待回复')
            db.prepare('INSERT INTO tickets(id,order_id,user_id,message,created_at) VALUES (?,?,?,?,?)').run(randomUUID(), id, user.id, message, nowStamp())
            event(id, '售后申请已提交', '运营将在本订单内跟进并回复。')
            notifier.send('ticket.new', '新的订单售后工单', [`订单：${id}`, `内容：${message.slice(0, 160)}`], { dedupeKey: 'ticket:' + id, path: '/admin' })
          } else fail(404, '操作不存在')
          audit(user, `order.${action}`, id)
          return serialize(getOrderRow(id, user))
        })
      }
    }

    if (path.startsWith('/api/admin/')) {
      if (user.role !== 'admin' || user.guest) fail(403, '需要管理员权限')
      if (requireAdminMfa && !mfa.enabled(user.id)) {
        throw Object.assign(new Error('生产环境管理员须先在「个人中心」完成 TOTP 双重验证绑定，才能进入管理后台'), { status: 403, code: 'MFA_SETUP_REQUIRED' })
      }

      if (path === '/api/admin/analytics' && method === 'GET') {
        const params = new URL(req.url, origin).searchParams
        return {
          analytics: analytics.queryOverview({
            range: params.get('range') || '7d',
            eventType: params.get('eventType') || 'all',
            search: params.get('q') || '',
            limit: Number(params.get('limit') || 80),
          }),
        }
      }

      if (path === '/api/admin/today' && method === 'GET') {
        const nowMs = clock()
        const tzHours = Number.isFinite(ops.tzOffset) ? ops.tzOffset : 8
        const tzMs = tzHours * 3600000
        const shifted = new Date(nowMs + tzMs)
        const y = shifted.getUTCFullYear()
        const m = shifted.getUTCMonth()
        const d = shifted.getUTCDate()
        const todayStartMs = Date.UTC(y, m, d) - tzMs
        const yesterdayStartMs = todayStartMs - 86400000
        const elapsedMs = Math.max(0, nowMs - todayStartMs)
        const yesterdaySamePointMs = yesterdayStartMs + elapsedMs

        const todayKey = new Date(todayStartMs + tzMs).toISOString().slice(0, 10)
        const yesterdayKey = new Date(yesterdayStartMs + tzMs).toISOString().slice(0, 10)
        const todayStartIso = new Date(todayStartMs).toISOString()
        const nowEndIso = new Date(nowMs + 1).toISOString()
        const yesterdayStartIso = new Date(yesterdayStartMs).toISOString()
        const yesterdaySameIso = new Date(yesterdaySamePointMs + 1).toISOString()

        const skuCostMap = new Map()
        const prodCostMap = new Map()
        for (const p of catalogSync.rawProducts()) {
          for (const k of p.packages || []) {
            if (Number.isFinite(k.dealerPriceCents)) {
              skuCostMap.set(`${p.id}:${k.id}`, k.dealerPriceCents)
              if (!prodCostMap.has(p.id)) prodCostMap.set(p.id, k.dealerPriceCents)
            }
          }
        }
        const cnyMult = admallCfg.cnyMultiplier || 1

        function queryWindowPaid(startIso, endIso) {
          const rows = db.prepare(`
            SELECT
              p.order_id,
              p.amount AS paid_amount,
              p.channel,
              p.created_at AS paid_at,
              o.snapshot,
              o.fulfillment,
              so.shop_id,
              so.retail AS shop_retail,
              so.supply AS shop_supply,
              s.name AS shop_name,
              sup.pay_price AS sup_pay_price
            FROM payments p
            JOIN orders o ON o.id = p.order_id
            LEFT JOIN shop_orders so ON so.order_id = p.order_id
            LEFT JOIN shops s ON s.id = so.shop_id
            LEFT JOIN supplier_orders sup ON sup.order_id = p.order_id
            WHERE p.created_at >= ? AND p.created_at < ?
          `).all(startIso, endIso)

          let revenueCents = 0
          let supplierCostCents = 0
          let agentCommissionCents = 0
          let deliveredCount = 0
          const channels = {
            usdt: { count: 0, amountCents: 0 },
            alipay: { count: 0, amountCents: 0 },
            other: { count: 0, amountCents: 0 },
          }
          const sources = {
            mainSite: { paidCount: 0, revenueCents: 0 },
            subShops: { paidCount: 0, revenueCents: 0, commissionCents: 0, activeShopIds: new Set() },
          }

          for (const r of rows) {
            const amt = Number(r.paid_amount || 0)
            revenueCents += amt
            if (r.fulfillment === 'delivered') deliveredCount++

            const ch = String(r.channel || '')
            if (ch.startsWith('usdt:')) {
              channels.usdt.count++
              channels.usdt.amountCents += amt
            } else if (ch.startsWith('alipay:')) {
              channels.alipay.count++
              channels.alipay.amountCents += amt
            } else {
              channels.other.count++
              channels.other.amountCents += amt
            }

            let snap = {}
            try { snap = JSON.parse(r.snapshot || '{}') } catch {}

            let orderCost = 0
            if (snap.kind === 'agent_activation') {
              orderCost = 0
            } else if (r.sup_pay_price && Number(r.sup_pay_price) > 0) {
              orderCost = Math.round(Number(r.sup_pay_price) * 100 * cnyMult)
            } else {
              const unitCost =
                skuCostMap.get(`${snap.productId}:${snap.packageId}`) ??
                prodCostMap.get(snap.productId) ??
                Math.round((snap.unitPrice || amt) * 0.88)
              orderCost = unitCost * Math.max(1, Number(snap.quantity || 1))
            }
            supplierCostCents += orderCost

            if (r.shop_id) {
              const comm = Math.max(0, Number(r.shop_retail || 0) - Number(r.shop_supply || 0))
              agentCommissionCents += comm
              sources.subShops.paidCount++
              sources.subShops.revenueCents += amt
              sources.subShops.commissionCents += comm
              sources.subShops.activeShopIds.add(r.shop_id)
            } else {
              sources.mainSite.paidCount++
              sources.mainSite.revenueCents += amt
            }
          }

          const refRow = db.prepare(
            "SELECT COUNT(*) n, COALESCE(SUM(amount),0) total FROM refunds WHERE status='succeeded' AND updated_at>=? AND updated_at<?"
          ).get(startIso, endIso)
          const refundCents = Number(refRow?.total || 0)
          const refundCount = Number(refRow?.n || 0)
          const netProfitCents = revenueCents - refundCents - supplierCostCents - agentCommissionCents

          return {
            paidCount: rows.length,
            revenueCents,
            supplierCostCents,
            agentCommissionCents,
            refundCount,
            refundCents,
            netProfitCents,
            deliveredCount,
            channels,
            sources: {
              mainSite: sources.mainSite,
              subShops: {
                paidCount: sources.subShops.paidCount,
                revenueCents: sources.subShops.revenueCents,
                commissionCents: sources.subShops.commissionCents,
                activeShopCount: sources.subShops.activeShopIds.size,
              },
            },
          }
        }

        const todayPaid = queryWindowPaid(todayStartIso, nowEndIso)
        const yesterdayFull = queryWindowPaid(yesterdayStartIso, todayStartIso)
        const yesterdaySame = queryWindowPaid(yesterdayStartIso, yesterdaySameIso)

        const createdToday = Number(
          db.prepare('SELECT COUNT(*) n FROM orders WHERE created_at>=? AND created_at<?').get(todayStartIso, nowEndIso)?.n || 0
        )
        const createdYesterday = Number(
          db.prepare('SELECT COUNT(*) n FROM orders WHERE created_at>=? AND created_at<?').get(yesterdayStartIso, todayStartIso)?.n || 0
        )
        const pendingToday = Number(
          db.prepare("SELECT COUNT(*) n FROM orders WHERE status='pending' AND payment='pending' AND created_at>=? AND expires_at>?").get(todayStartIso, new Date(nowMs).toISOString())?.n || 0
        )

        const todayVisit = db.prepare('SELECT pv_count, uv_count FROM daily_visits WHERE date_key=?').get(todayKey)
        const yesterdayVisit = db.prepare('SELECT pv_count, uv_count FROM daily_visits WHERE date_key=?').get(yesterdayKey)
        const fiveMinIso = new Date(nowMs - 5 * 60000).toISOString()
        const liveVisitors = Number(
          db.prepare("SELECT COUNT(DISTINCT visitor_id) cnt FROM analytics_events WHERE created_at>=? AND visitor_id!='' AND os_name!='Unknown'").get(fiveMinIso)?.cnt || 0
        )

        return {
          dateKey: todayKey,
          tzOffsetHours: tzHours,
          generatedAt: new Date(nowMs).toISOString(),
          createdCount: createdToday,
          pendingCount: pendingToday,
          paidCount: todayPaid.paidCount,
          deliveredCount: todayPaid.deliveredCount,
          revenueCents: todayPaid.revenueCents,
          supplierCostCents: todayPaid.supplierCostCents,
          agentCommissionCents: todayPaid.agentCommissionCents,
          refundCount: todayPaid.refundCount,
          refundCents: todayPaid.refundCents,
          netProfitCents: todayPaid.netProfitCents,
          avgOrderCents: todayPaid.paidCount > 0 ? Math.round(todayPaid.revenueCents / todayPaid.paidCount) : 0,
          payRatePct: createdToday > 0 ? Number(((todayPaid.paidCount / createdToday) * 100).toFixed(1)) : 0,
          marginPct: todayPaid.revenueCents > 0 ? Number(((todayPaid.netProfitCents / todayPaid.revenueCents) * 100).toFixed(1)) : 0,
          channels: todayPaid.channels,
          sources: todayPaid.sources,
          traffic: {
            liveVisitors,
            todayPv: Number(todayVisit?.pv_count || 0),
            todayUv: Number(todayVisit?.uv_count || 0),
            yesterdayPv: Number(yesterdayVisit?.pv_count || 0),
            yesterdayUv: Number(yesterdayVisit?.uv_count || 0),
          },
          yesterday: {
            dateKey: yesterdayKey,
            createdCount: createdYesterday,
            paidCount: yesterdayFull.paidCount,
            revenueCents: yesterdayFull.revenueCents,
            netProfitCents: yesterdayFull.netProfitCents,
            sameHourRevenueCents: yesterdaySame.revenueCents,
            sameHourPaidCount: yesterdaySame.paidCount,
          },
        }
      }

      if (path === '/api/admin/pricing/rule' && method === 'GET') return catalogSync.getPricingRule()
      if (path === '/api/admin/pricing/preview' && method === 'GET') {
        const params = new URL(req.url, origin).searchParams
        let rule
        try { rule = JSON.parse(params.get('rule') || '{}') } catch { fail(400, '定价规则格式不正确') }
        return catalogSync.applyPricingRule({
          rule,
          scope: params.get('scope') || 'unpriced',
          activate: params.get('activate') === 'true',
          categoryId: params.get('categoryId') || null,
          dryRun: true,
        })
      }
      if (path === '/api/admin/pricing/apply' && method === 'POST') {
        return catalogSync.applyPricingRule({
          actor: user,
          rule: b.rule,
          scope: b.scope,
          activate: b.activate === true,
          categoryId: b.categoryId ?? null,
        })
      }

      if (path === '/api/admin/notify/status' && method === 'GET') {
        return { ...notifier.status(), dailyReportHour: ops.reportHour, reportTzOffset: ops.tzOffset }
      }
      if (path === '/api/admin/notify/test' && method === 'POST') {
        await notifier.sendNow('test', '运营通知测试', [`操作人：${user.name}`, '如果你看到这条消息，说明告警推送已经打通。'], { path: '/admin' })
        audit(user, 'notify.test', 'channels')
        return { ...notifier.status(), dailyReportHour: ops.reportHour, reportTzOffset: ops.tzOffset }
      }
      if (path === '/api/admin/notify/report' && method === 'GET') return ops.buildReport({ dayOffset: 0 })
      if (path === '/api/admin/notify/report' && method === 'POST') {
        const report = ops.buildReport({ dayOffset: 0 })
        await notifier.sendNow('system', report.title, report.lines, { path: '/admin' })
        audit(user, 'notify.report', 'today')
        return report
      }

      if (path === '/api/admin/admall' && method === 'GET') {
        const alerts = db.prepare('SELECT key,severity,code,target,first_at AS firstAt,last_at AS lastAt FROM operational_alerts WHERE resolved_at IS NULL ORDER BY last_at DESC LIMIT 50')
          .all()
          .map(a => ({ ...a, label: operationalAlertLabel(a.code) }))
        return { ...catalogSync.adminOverview(), budget: budget.summary(), alerts }
      }

      if (path === '/api/admin/readiness' && method === 'GET') {
        return getReadiness()
      }

      if (path === '/api/admin/admall/sync' && method === 'POST') {
        const res = await catalogSync.syncAll({ actor: user })
        return { ...res, overview: catalogSync.adminOverview() }
      }

      if (path === '/api/admin/admall/offers' && method === 'POST') {
        const res = await catalogSync.refreshOffers({ actor: user })
        return { ...res, overview: catalogSync.adminOverview() }
      }

      if (path === '/api/admin/admall/balance' && method === 'POST') {
        await catalogSync.refreshBalance()
        audit(user, 'admall.balance_check', 'account')
        return catalogSync.adminOverview()
      }

      if (path === '/api/admin/operations/pause' && method === 'POST') {
        const paused = !!b.paused
        db.prepare("INSERT INTO operational_settings(key,value) VALUES ('spending_paused',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
          .run(paused ? 'true' : 'false')
        audit(user, paused ? 'operations.pause_spending' : 'operations.resume_spending', 'all')
        return catalogSync.adminOverview()
      }

      if (path === '/api/admin/operations/sync-toggle' && method === 'POST') {
        if (typeof b.enabled !== 'boolean') fail(400, '请指定代理商品同步开关状态')
        catalogSync.setSyncSwitchEnabled(user, b.enabled)
        return catalogSync.adminOverview()
      }

      const supOp = /^\/api\/admin\/orders\/([^/]+)\/supplier\/(submit|poll)$/.exec(path)
      if (supOp && method === 'POST') {
        const [, id, action] = supOp
        getOrderRow(id, user)
        if (action === 'submit') await fulfillment.submitOrderNow(id, { bypassRiskHold: true })
        else await fulfillment.pollDueOrders({ forceOrderId: id })
        audit(user, `supplier.${action}`, id)
        return serialize(getOrderRow(id, user), true)
      }

      if (path === '/api/admin/orders' && method === 'GET') {
        return db.prepare('SELECT * FROM orders ORDER BY created_at DESC').all().map(r => serialize(r, true))
      }
      const adminOrder = /^\/api\/admin\/orders\/([^/]+)$/.exec(path)
      if (adminOrder && method === 'GET') return serialize(getOrderRow(adminOrder[1], user), true)

      if (path === '/api/admin/products' && method === 'GET') return catalogSync.rawProducts()
      if (path === '/api/admin/products' && method === 'POST') return catalogSync.createManualProduct(user, b)
      const productDeleteMatch = /^\/api\/admin\/products\/([^/]+)\/delete$/.exec(path)
      if (productDeleteMatch && method === 'POST') return catalogSync.deleteManualProduct(user, productDeleteMatch[1])
      const productMatch = /^\/api\/admin\/products\/([^/]+)$/.exec(path)
      if (productMatch && method === 'POST') return catalogSync.updateAdminProduct(user, productMatch[1], b)

      if (path === '/api/admin/cdk-pool' && method === 'GET') {
        const params = new URL(req.url, origin).searchParams
        return catalogSync.listCdkPool({
          productId: params.get('productId') || '',
          skuKey: params.get('skuKey') || '',
          status: params.get('status') || '',
          limit: Number(params.get('limit') || 200),
        })
      }
      if (path === '/api/admin/cdk-pool/import' && method === 'POST') {
        return catalogSync.importCdkCodes(user, b)
      }
      const cdkDeleteMatch = /^\/api\/admin\/cdk-pool\/([^/]+)\/delete$/.exec(path)
      if (cdkDeleteMatch && method === 'POST') {
        return catalogSync.deleteCdkCode(user, cdkDeleteMatch[1])
      }

      if (path === '/api/admin/agents' && method === 'GET') {
        return db.prepare("SELECT u.id,u.name,u.email,u.role,u.agent_status,a.reason,a.created_at FROM users u LEFT JOIN applications a ON a.user_id=u.id WHERE u.agent_status!='none'").all().map(a => {
          const agentOrders = findUserAgentOrders(a.id)
          const paidOrder = agentOrders.find(r => r.payment === 'paid')
          const latestOrder = paidOrder || agentOrders[0] || null
          return {
            ...a,
            feeUsdt: agentFeeUsdt,
            feePaid: !!paidOrder,
            feeOrderId: latestOrder?.id || null,
            feeOrderStatus: latestOrder?.payment || null,
          }
        })
      }
      const agentMatch = /^\/api\/admin\/agents\/([^/]+)$/.exec(path)
      if (agentMatch && method === 'POST') {
        return transaction(db, () => {
          if (!['approved', 'rejected', 'disabled'].includes(b.status)) fail(400, '审核状态不正确')
          const target = db.prepare('SELECT * FROM users WHERE id=?').get(agentMatch[1])
          if (!target || target.role === 'admin' || target.agent_status === 'none') fail(404, '代理申请不存在')
          db.prepare('UPDATE users SET role=?,agent_status=? WHERE id=?').run(b.status === 'approved' || b.status === 'disabled' ? 'agent' : 'customer', b.status, target.id)
          db.prepare('UPDATE applications SET status=? WHERE user_id=?').run(b.status, target.id)
          audit(user, `agent.${b.status}`, target.id)
          return { ok: true }
        })
      }

      if (path === '/api/admin/shops' && method === 'GET') return shops.adminList()
      const shopWithdrawAdmin = /^\/api\/admin\/shops\/([^/]+)\/withdrawals\/([^/]+)$/.exec(path)
      if (shopWithdrawAdmin && method === 'POST') {
        return shops.reviewWithdrawal(user, shopWithdrawAdmin[1], shopWithdrawAdmin[2], b)
      }
      const shopAdmin = /^\/api\/admin\/shops\/([^/]+)\/(review|settlement|payout)$/.exec(path)
      if (shopAdmin && method === 'POST') {
        return shopAdmin[2] === 'review' ? shops.review(user, shopAdmin[1], b) : shops.settle(user, shopAdmin[1], b, shopAdmin[2])
      }

      if (path === '/api/admin/channels/16688' && method === 'GET') {
        return readCnyChannelSettings()
      }
      if (path === '/api/admin/channels/16688' && method === 'POST') {
        if (typeof b.enabled !== 'boolean') fail(400, '请指定通道开启状态')
        const shopUrl = normalizeExternalShopUrl(b.shopUrl, '全站 16688 店铺链接')
        const label = b.label === undefined || b.label === '' ? DEFAULT_CNY_LABEL : text(b.label, '入口标题', 40)
        const hint = b.hint === undefined || b.hint === '' ? DEFAULT_CNY_HINT : (text(b.hint, '辅助说明', 120, false) || DEFAULT_CNY_HINT)
        const next = { enabled: b.enabled, shopUrl, label, hint, updatedAt: nowStamp() }
        db.prepare("INSERT INTO operational_settings(key,value) VALUES ('cny_channel_16688',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
          .run(JSON.stringify(next))
        audit(user, 'channel.16688_update', '16688', JSON.stringify({ enabled: b.enabled, hasShopUrl: !!shopUrl }))
        return readCnyChannelSettings()
      }

      if (path === '/api/admin/payments' && method === 'GET') {
        return { ...payments.adminList(), alipay: alipayPayments.adminSummary() }
      }
      const transferResolve = /^\/api\/admin\/payments\/transfers\/([^/]+)\/resolve$/.exec(path)
      if (transferResolve && method === 'POST') {
        let key
        try { key = decodeURIComponent(transferResolve[1]) } catch { fail(400, '转账编号无效') }
        return payments.resolve(user, key, b)
      }

      if (path === '/api/admin/refunds' && method === 'GET') return refunds.list(Object.fromEntries(new URL(req.url, origin).searchParams))
      if (path === '/api/admin/finance/summary' && method === 'GET') return refunds.finance()
      const refundDetail = /^\/api\/admin\/refunds\/([^/]+)$/.exec(path)
      if (refundDetail && method === 'GET') return refunds.inspect(refundDetail[1])
      const refundAdmin = /^\/api\/admin\/refunds\/([^/]+)\/(review|execute)$/.exec(path)
      if (refundAdmin && method === 'POST') {
        return refundAdmin[2] === 'review' ? refunds.review(user, refundAdmin[1], b) : refunds.execute(user, refundAdmin[1], b)
      }
      const manualRefund = /^\/api\/admin\/refunds\/([^/]+)\/manual\/(plan|verify)$/.exec(path)
      if (manualRefund && method === 'POST') {
        return manualRefund[2] === 'plan' ? manualRefunds.plan(user, manualRefund[1], b) : manualRefunds.verify(user, manualRefund[1], b)
      }
      const recovery = /^\/api\/admin\/shops\/([^/]+)\/recoveries\/([^/]+)$/.exec(path)
      if (recovery && method === 'POST') return refunds.recover(user, recovery[1], recovery[2], b)

      if (path === '/api/admin/audit' && method === 'GET') return db.prepare('SELECT * FROM audit ORDER BY id DESC LIMIT 100').all()
      if (path === '/api/admin/security' && method === 'GET') {
        return { mode: config.mode, events: db.prepare('SELECT id,kind,action,actor,created_at FROM security_events ORDER BY id DESC LIMIT 100').all() }
      }

      const task = /^\/api\/admin\/orders\/([^/]+)\/(claim|complete|needs-info|fail|reply|close-ticket|reopen-ticket)$/.exec(path)
      if (task && method === 'POST') {
        return transaction(db, () => {
          const [, id, action] = task
          const row = getOrderRow(id, user)
          if (action === 'reply') {
            const message = text(b.message, '售后回复', 1000)
            const ticketId = text(b.ticketId, '售后单号', 80)
            const existing = db.prepare("SELECT id,reply FROM tickets WHERE id=? AND order_id=? AND status='open'").get(ticketId, id)
            if (!existing) fail(409, '售后单已结单或不存在')
            const mergedReply = existing.reply ? `${existing.reply}\n${message}` : message
            const nextStatus = b.close === true ? 'resolved' : 'open'
            db.prepare('UPDATE tickets SET reply=?,status=? WHERE id=? AND order_id=?').run(mergedReply, nextStatus, ticketId, id)
            event(id, nextStatus === 'resolved' ? '售后已有回复并结单' : '售后已有回复', message)
          } else if (action === 'close-ticket') {
            const ticketId = text(b.ticketId, '售后单号', 80)
            const existing = db.prepare("SELECT id,reply FROM tickets WHERE id=? AND order_id=? AND status='open'").get(ticketId, id)
            if (!existing) fail(409, '售后单已结单或不存在')
            const extra = typeof b.message === 'string' && b.message.trim() ? text(b.message, '售后回复', 1000) : ''
            const mergedReply = extra ? (existing.reply ? `${existing.reply}\n${extra}` : extra) : existing.reply
            db.prepare("UPDATE tickets SET reply=?,status='resolved' WHERE id=? AND order_id=?").run(mergedReply, ticketId, id)
            event(id, '售后工单已结单', extra || '该售后工单已处理完成并关闭。')
          } else if (action === 'reopen-ticket') {
            const ticketId = text(b.ticketId, '售后单号', 80)
            const result = db.prepare("UPDATE tickets SET status='open' WHERE id=? AND order_id=? AND status='resolved'").run(ticketId, id)
            if (result.changes !== 1) fail(409, '售后单当前无需重新打开')
            event(id, '售后工单已重新打开', '运营已重新开启该售后工单继续跟进。')
          } else {
            const supRow = db.prepare('SELECT state,terminal FROM supplier_orders WHERE order_id=?').get(id)
            if (supRow && ['unknown_create', 'paid_unshipped', 'shipped'].includes(supRow.state) && !supRow.terminal) {
              fail(409, '供货渠道正在处理该订单，请先点击「同步渠道状态」核实，勿直接人工覆盖')
            }
            if (action === 'claim') {
              if (deliveryHold(db, id)) fail(409, '此订单正在核对退款，暂不能领取')
              const result = db.prepare("UPDATE orders SET assigned_to=?,fulfillment='processing' WHERE id=? AND payment='paid' AND fulfillment IN ('queued','failed','processing')").run(user.id, id)
              if (result.changes !== 1) fail(409, '任务当前无法人工领取')
              event(id, '运营已接手人工跟进', '正在核对充值进度与资料。')
            } else {
              if (row.payment !== 'paid') fail(409, '订单尚未完成付款')
              const message = text(b.message, action === 'complete' ? '交付说明' : '处理说明', 1000)
              if (action === 'complete') {
                db.prepare("UPDATE orders SET status='completed',fulfillment='delivered',delivery_note=?,delivered_at=COALESCE(delivered_at,?) WHERE id=?").run(message, nowStamp(), id)
                db.prepare("UPDATE supplier_orders SET terminal=1,delivery_summary=?,updated_at=? WHERE order_id=?").run(message, nowIso(), id)
                event(id, '人工兜底交付已完成', message)
                Promise.resolve(mailer.sendOrderDelivered(id)).catch(() => {})
              } else {
                db.prepare('UPDATE orders SET fulfillment=? WHERE id=?').run(action === 'fail' ? 'failed' : 'needs_info', id)
                event(id, action === 'fail' ? '交付异常，等待核对' : '需要补充资料', message)
              }
            }
          }
          audit(user, `task.${action}`, id)
          return serialize(getOrderRow(id, user), true)
        })
      }
    }

    fail(404, '页面或操作不存在')
  }

  async function parseWebhookParams(req) {
    if (req.method === 'GET') {
      return Object.fromEntries(new URL(req.url, origin).searchParams)
    }
    const chunks = []; let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > 32768) fail(413, '提交内容过长')
      chunks.push(chunk)
    }
    const raw = Buffer.concat(chunks).toString('utf8').trim()
    if (!raw) return {}
    if (req.headers['content-type']?.startsWith('application/json') || raw.startsWith('{')) {
      const parsed = JSON.parse(raw)
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    }
    return Object.fromEntries(new URLSearchParams(raw))
  }

  return {
    db,
    mock: mockServer,
    catalogSync,
    fulfillment,
    payments,
    alipayPayments,
    ops,
    publicSeoSnapshot: () => {
      const categories = catalogSync.listCategoriesFromDb()
      const products = catalogSync
        .rawProducts()
        .filter(p => p.active)
        .map(p => catalogSync.exposeProduct(p, null))
      const approvedShops = db
        .prepare("SELECT slug, name, description, updated_at FROM shops WHERE status='approved' ORDER BY updated_at DESC")
        .all()
      return {
        categories,
        products,
        shops: approvedShops,
        publicSession: {
          orderingOpen,
          orderingNotice: orderingOpen ? '' : orderingNotice,
          paymentEnabled: usdt.enabled,
          alipayEnabled: alipayCfg.enabled,
          cnyChannel: publicCnyChannel(),
          paymentNetworks,
          supplierMode: admallCfg.mode,
          verificationMode: config.mode,
        },
      }
    },
    ready: () => readyPromise,
    tick: async () => {
      await readyPromise
      await payments.tick()
      await alipayPayments.tick()
      await fulfillment.pollDueOrders()
      shops.autoSettleDueOrders()
    },
    close: () => {
      if (paymentTimer) clearInterval(paymentTimer)
      if (supplierTimer) clearInterval(supplierTimer)
      if (backupTimer) clearInterval(backupTimer)
      if (opsTimer) clearInterval(opsTimer)
      setAlertHook(db, null)
      db.close()
    },
    handler: async (req, res, next) => {
      const path = req.url?.split('?')[0]
      if (!path?.startsWith('/api/')) { next?.(); return }
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      if (path === '/api/webhooks/alipay' && req.method === 'POST') {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8')
        try {
          security.rateRequest(req, null)
          const params = await parseWebhookParams(req)
          alipayPayments.handleAlipayWebhook(params)
          res.end('success')
        } catch (err) {
          res.statusCode = err.status || 400
          res.end('fail')
        }
        return
      }
      if (path === '/api/webhooks/epay' && (req.method === 'GET' || req.method === 'POST')) {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8')
        try {
          security.rateRequest(req, null)
          const params = await parseWebhookParams(req)
          await alipayPayments.handleEpayWebhook(params)
          res.end('success')
        } catch (err) {
          res.statusCode = err.status || 400
          res.end('fail')
        }
        return
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      if (path === '/api/healthz' && (req.method === 'GET' || req.method === 'HEAD')) {
        // Liveness/readiness probe: no session, no rate limit, no business details.
        try {
          db.prepare('SELECT 1').get()
          res.end(req.method === 'HEAD' ? undefined : '{"ok":true}')
        } catch {
          res.statusCode = 503
          res.end(req.method === 'HEAD' ? undefined : '{"ok":false}')
        }
        return
      }
      if (path === '/api/analytics/track' && req.method === 'POST') {
        try {
          if (req.headers.origin && !allowedOrigins.has(req.headers.origin)) {
            res.statusCode = 403
            res.end('{"ok":false,"message":"请求来源无效"}')
            return
          }
          security.rateRequest(req, null)
          const chunks = []; let size = 0
          for await (const chunk of req) {
            size += chunk.length
            if (size > 16384) fail(413, '上报内容过长')
            chunks.push(chunk)
          }
          let body = {}
          const rawText = Buffer.concat(chunks).toString('utf8').trim()
          if (rawText) {
            try {
              const parsed = JSON.parse(rawText)
              if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) body = parsed
            } catch {}
          }
          const isPrefetch =
            req.headers.purpose === 'prefetch' ||
            String(req.headers['sec-purpose'] || '').includes('prefetch')
          const client = analytics.extractClientMeta(req, {
            visitorId: typeof body.visitorId === 'string' ? body.visitorId : '',
            sessionId: typeof body.sessionId === 'string' ? body.sessionId : '',
            timezone: typeof body.timezone === 'string' ? body.timezone : '',
          })
          if (isPrefetch || client.isBot) {
            res.end(JSON.stringify({ ok: true, skipped: true, stats: analytics.getPublicStats() }))
            return
          }
          const rawType = String(body.eventType || 'pageview').trim()
          const eventType = VALID_ANALYTICS_EVENT_TYPES.has(rawType) ? rawType : 'pageview'
          const stats = analytics.recordEvent({
            visitorId: client.visitorId,
            sessionId: client.sessionId,
            eventType,
            eventName: typeof body.eventName === 'string' ? body.eventName : '',
            pagePath: typeof body.pagePath === 'string' && body.pagePath.trim() ? body.pagePath : '/',
            targetSlug: typeof body.targetSlug === 'string' ? body.targetSlug : '',
            category: typeof body.category === 'string' ? body.category : '',
            referrer: typeof body.referrer === 'string' ? body.referrer : String(req.headers.referer || ''),
            utmSource: typeof body.utmSource === 'string' ? body.utmSource : '',
            ipMasked: client.ipMasked,
            country: client.country,
            deviceType: client.deviceType,
            osName: client.osName,
            browserName: client.browserName,
            screenSize: typeof body.screenSize === 'string' ? body.screenSize : '',
            meta: body.meta && typeof body.meta === 'object' && !Array.isArray(body.meta) ? body.meta : undefined,
          })
          const secureFlag = config.secureCookies ? '; Secure' : ''
          const existingCookies = res.getHeader('Set-Cookie')
          const cookieList = existingCookies ? (Array.isArray(existingCookies) ? existingCookies : [String(existingCookies)]) : []
          res.setHeader('Set-Cookie', [
            ...cookieList,
            `xb_vid=${client.visitorId}; SameSite=Lax; Path=/; Max-Age=31536000${secureFlag}`,
            `xb_sid=${client.sessionId}; SameSite=Lax; Path=/; Max-Age=1800${secureFlag}`,
          ])
          res.end(JSON.stringify({ ok: true, stats }))
        } catch (err) {
          res.statusCode = err.status || 400
          res.end(JSON.stringify({ ok: false, message: err.status ? err.message : '上报失败' }))
        }
        return
      }
      try {
        const result = await route(req, res, path)
        res.end(JSON.stringify(result))
      } catch (error) {
        res.statusCode = error.status || 500
        if (error.retryAfter) res.setHeader('Retry-After', String(error.retryAfter))
        if (!error.status) console.error('API failure:', error.message)
        res.end(JSON.stringify({
          message: error.status ? error.message : '服务暂时不可用，请稍后重试',
          code: error.code || 'REQUEST_FAILED',
          retryAfter: error.retryAfter,
        }))
      }
    },
  }
}
