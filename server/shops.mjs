import { randomUUID } from 'node:crypto'
import { transaction } from './database.mjs'
import { earningBalance, openRefund } from './refund-state.mjs'

const fail = (status, message) => { throw Object.assign(new Error(message), { status }) }
const str = (value, label, max, optional = false) => {
  if (typeof value !== 'string' || value.length > max || (!optional && !value.trim())) fail(400, `请正确填写${label}`)
  return value.trim()
}
const money = value => Number.isSafeInteger(value) && value > 0 && value <= 100000000
const fields = (body, allowed) => {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k => !allowed.includes(k))) {
    fail(400, '提交内容包含不支持的字段')
  }
}

const VALID_THEMES = ['pine', 'ocean', 'terracotta', 'green', 'blue', 'violet']

export const PAYOUT_NETWORKS = {
  arb: { key: 'arb', label: 'Arbitrum One · USDT', kind: 'evm' },
  bep20: { key: 'bep20', label: 'BNB Smart Chain (BEP20) · USDT', kind: 'evm' },
  trc20: { key: 'trc20', label: 'TRON (TRC20) · USDT', kind: 'tron' },
  polygon: { key: 'polygon', label: 'Polygon · USDT', kind: 'evm' },
  xlayer: { key: 'xlayer', label: 'X Layer · USDT', kind: 'evm' },
}
const isTronAddress = v => /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(v)
const isEvmAddress = v => /^0x[0-9a-fA-F]{40}$/.test(v)

function computeUsdtMicro(netCents, rateBp) {
  if (!Number.isSafeInteger(netCents) || netCents <= 0 || !Number.isSafeInteger(rateBp) || rateBp <= 0) return null
  return Number((BigInt(netCents) * 100_000_000n + BigInt(Math.floor(rateBp / 2))) / BigInt(rateBp))
}

function formatEstimatedUsdt(micro) {
  if (!Number.isSafeInteger(micro) || micro <= 0) return null
  const whole = Math.floor(micro / 1_000_000)
  const frac = String(micro % 1_000_000).padStart(6, '0').slice(0, 2)
  return `${whole}.${frac}`
}

export function createShops(db, { products, exposeProduct, serialize, audit, event, env = {}, nowMs = Date.now, getUsdtRateBp = null }) {
  const now = () => new Date(nowMs()).toISOString()

  const rawHold = env.SHOP_SETTLEMENT_HOLD_HOURS !== undefined && String(env.SHOP_SETTLEMENT_HOLD_HOURS).trim() !== ''
    ? Number(env.SHOP_SETTLEMENT_HOLD_HOURS)
    : 24
  const holdHours = Number.isFinite(rawHold) && rawHold >= 0 && rawHold <= 720 ? rawHold : 24
  const holdMs = Math.round(holdHours * 3600000)

  const rawMinYuan = env.SHOP_MIN_WITHDRAW_YUAN !== undefined && String(env.SHOP_MIN_WITHDRAW_YUAN).trim() !== ''
    ? Number(env.SHOP_MIN_WITHDRAW_YUAN)
    : 50
  const minWithdrawCents = Number.isFinite(rawMinYuan) && rawMinYuan >= 1 && rawMinYuan <= 100000
    ? Math.round(rawMinYuan * 100)
    : 5000

  const rawFeeBps = env.SHOP_WITHDRAW_FEE_BPS !== undefined && String(env.SHOP_WITHDRAW_FEE_BPS).trim() !== ''
    ? Number(env.SHOP_WITHDRAW_FEE_BPS)
    : 0
  const withdrawFeeBps = Number.isInteger(rawFeeBps) && rawFeeBps >= 0 && rawFeeBps <= 2000 ? rawFeeBps : 0

  const byOwner = user => db.prepare('SELECT * FROM shops WHERE owner_id=?').get(user.id)

  function owned(user, write = false) {
    const shop = byOwner(user)
    if (!shop) fail(404, '尚未开通分店')
    if (write && (user.role !== 'agent' || user.agent_status !== 'approved')) {
      fail(403, '代理资格暂停，暂不能修改店铺或商品；历史订单仍可查看')
    }
    return shop
  }

  function selling(shop) {
    if (!shop) fail(404, '分店不存在')
    const owner = db.prepare('SELECT role,agent_status FROM users WHERE id=?').get(shop.owner_id)
    return shop.status === 'approved' && owner?.role === 'agent' && owner.agent_status === 'approved'
  }

  const publicShop = (shop, viewer = null) => ({
    id: shop.id,
    slug: shop.slug,
    name: shop.name,
    description: shop.description,
    logoUrl: shop.logo_url,
    theme: shop.theme,
    support: shop.support,
    contacts: {
      telegram: shop.contact_telegram || '',
      qq: shop.contact_qq || '',
      wechat: shop.contact_wechat || '',
      x: shop.contact_x || '',
    },
    available: selling(shop),
    ...(viewer && !viewer.guest && viewer.id === shop.owner_id && viewer.role === 'agent' && viewer.agent_status === 'approved'
      ? { isOwner: true }
      : {}),
  })

  function payoutProfile(shop) {
    const method = shop.payout_method || ''
    const usdtNetwork = PAYOUT_NETWORKS[shop.payout_usdt_network] ? shop.payout_usdt_network : 'arb'
    const usdtAddress = shop.payout_usdt_address || ''
    const alipayAccount = shop.payout_alipay_account || ''
    const alipayName = shop.payout_alipay_name || ''
    const configured =
      (method === 'usdt' && !!usdtAddress) ||
      (method === 'alipay' && !!alipayAccount && !!alipayName)
    return {
      method,
      usdtNetwork,
      usdtNetworkLabel: PAYOUT_NETWORKS[usdtNetwork].label,
      usdtAddress,
      alipayAccount,
      alipayName,
      configured,
    }
  }

  function policySnapshot(readyCents = 0) {
    const rateBp = Number(getUsdtRateBp?.()) || 72000
    const fee = withdrawFeeBps > 0 && readyCents > 0 ? Math.round((readyCents * withdrawFeeBps) / 10000) : 0
    const netReady = Math.max(0, readyCents - fee)
    return {
      holdHours,
      minWithdrawCents,
      feeBps: withdrawFeeBps,
      feePercent: Number((withdrawFeeBps / 100).toFixed(2)),
      usdtRate: Number((rateBp / 10000).toFixed(4)),
      readyEstimatedUsdt: formatEstimatedUsdt(computeUsdtMicro(netReady, rateBp)),
      networks: Object.values(PAYOUT_NETWORKS),
    }
  }

  function resolveDeliveredAtMs(orderRow) {
    if (orderRow.delivered_at) {
      const parsed = Date.parse(orderRow.delivered_at)
      if (Number.isFinite(parsed)) return parsed
    }
    const ev = db.prepare("SELECT MAX(created_at) AS t FROM events WHERE order_id=? AND title LIKE '%交付%'").get(orderRow.id)
    if (ev?.t) {
      const parsed = Date.parse(ev.t)
      if (Number.isFinite(parsed)) return parsed
    }
    const created = Date.parse(orderRow.created_at)
    return Number.isFinite(created) ? created : nowMs()
  }

  function autoSettleDueOrders(targetShopId = null) {
    const sql = `
      SELECT o.id, o.fulfillment, o.payment, o.status, o.delivered_at, o.created_at, so.shop_id, s.owner_id
      FROM shop_orders so
      JOIN orders o ON o.id = so.order_id
      JOIN shops s ON s.id = so.shop_id
      WHERE o.payment = 'paid'
        AND o.fulfillment = 'delivered'
        ${targetShopId ? 'AND so.shop_id = ?' : ''}
        AND EXISTS (SELECT 1 FROM shop_ledger l WHERE l.order_id = o.id AND l.kind = 'accrual')
        AND NOT EXISTS (SELECT 1 FROM shop_ledger l WHERE l.order_id = o.id AND l.kind IN ('settlement', 'payout'))
    `
    const candidates = targetShopId ? db.prepare(sql).all(targetShopId) : db.prepare(sql).all()
    if (!candidates.length) return 0
    let settledCount = 0
    const currentMs = nowMs()
    transaction(db, () => {
      for (const c of candidates) {
        if (openRefund(db)(c.id)) continue
        if (db.prepare("SELECT 1 FROM tickets WHERE order_id=? AND status='open'").get(c.id)) continue
        const deliveredMs = resolveDeliveredAtMs(c)
        if (currentMs - deliveredMs < holdMs) continue
        const bal = earningBalance(db, c.id)
        if (!bal || bal.available <= 0) continue
        const noteText = holdHours > 0
          ? `交付完成满 ${holdHours} 小时无售后异常，自动转入可提现余额`
          : '交付完成无售后异常，自动转入可提现余额'
        const ins = db.prepare('INSERT OR IGNORE INTO shop_ledger VALUES (?,?,?,?,?,0,0,?,?,?)')
          .run(randomUUID(), c.shop_id, c.id, 'settlement', bal.available, noteText, c.owner_id, now())
        if (ins.changes) settledCount++
      }
    })
    return settledCount
  }

  function normalizeHandle(raw, label, domainRe) {
    const clean = str(raw ?? '', label, 80, true)
    if (!clean) return ''
    const stripped = clean.replace(domainRe, '').replace(/^\/+|\/+$/g, '').replace(/^@+/, '')
    if (!/^[A-Za-z0-9_.-]{2,50}$/.test(stripped)) fail(400, `请填写有效的${label}用户名（如 @username）`)
    return '@' + stripped
  }

  function settings(b) {
    const name = str(b.name, '店铺名称', 30)
    const description = str(b.description ?? '', '店铺简介', 180, true)
    const support = str(b.support ?? '', '客服说明', 180, true)
    const logo = str(b.logoUrl ?? '', 'Logo 地址', 500, true)
    const contactTelegram = normalizeHandle(b.contactTelegram ?? b.contacts?.telegram, 'Telegram 客服', /^https?:\/\/(?:t\.me|telegram\.me)\//i)
    const contactQq = str(b.contactQq ?? b.contacts?.qq ?? '', '客服 QQ', 32, true)
    if (contactQq && !/^[1-9][0-9]{4,14}$/.test(contactQq)) fail(400, '客服 QQ 请填写 5–15 位纯数字号码')
    const contactWechat = str(b.contactWechat ?? b.contacts?.wechat ?? '', '客服微信', 40, true)
    if (contactWechat && !/^[A-Za-z0-9_-]{3,40}$/.test(contactWechat)) fail(400, '客服微信号仅支持字母、数字、下划线或连字符')
    const contactX = normalizeHandle(b.contactX ?? b.contacts?.x, 'X 账号', /^https?:\/\/(?:www\.)?(?:x\.com|twitter\.com)\//i)
    if (!VALID_THEMES.includes(b.theme)) fail(400, '请选择有效主题色')
    if (logo) {
      let u
      try { u = new URL(logo) } catch { fail(400, 'Logo 请填写完整 HTTPS 图片地址') }
      if (u.protocol !== 'https:' || u.username || u.password) fail(400, 'Logo 请使用不含登录信息的 HTTPS 图片地址')
    }
    return [name, description, logo, b.theme, support, contactTelegram, contactQq, contactWechat, contactX]
  }

  function catalog(shop) {
    const listings = db.prepare('SELECT * FROM shop_listings WHERE shop_id=?').all(shop.id)
    return products().map(p => {
      const pub = exposeProduct(p, null)
      return {
        ...pub,
        packages: p.packages.map(k => {
          const l = listings.find(x => x.package_id === k.id)
          const inverted = (k.agentPrice != null && k.agentPrice < k.dealerPriceCents)
          const listable = Boolean(p.active && !p.listingOnly && !inverted && money(k.agentPrice))
          const inStock = Boolean(listable && p.upstreamStatus === 'on_sale' && k.stock >= (p.onceMinCount || 1))
          const retailBenchmark = money(k.price) && money(k.agentPrice) ? Math.max(k.price, k.agentPrice) : null
          const listedActive = Boolean(listable && l?.active && l.price >= k.agentPrice)
          return {
            id: k.id,
            skuKey: k.skuKey,
            name: k.name,
            image: k.image,
            duration: k.duration,
            region: k.region,
            stock: p.upstreamStatus === 'on_sale' ? k.stock : 0,
            inStock,
            supply: k.agentPrice,
            retailPrice: retailBenchmark,
            price: l?.price ?? retailBenchmark,
            listed: !!l?.active,
            eligible: listable,
            sellable: listedActive,
            purchasable: Boolean(listedActive && inStock),
          }
        }),
      }
    })
  }

  function storefront(slug, viewer = null) {
    const shop = db.prepare('SELECT * FROM shops WHERE slug=?').get(slug)
    if (!shop) fail(404, '分店不存在')
    const list = selling(shop)
      ? catalog(shop)
          .map(p => {
            const { externalShopUrl: _omitExternal, externalShopPrice: _omitExternalPrice, ...restProd } = p
            return {
              ...restProd,
              packages: p.packages
                .filter(k => k.sellable)
                .map(k => ({
                  id: k.id,
                  skuKey: k.skuKey,
                  name: k.name,
                  image: k.image,
                  duration: k.duration,
                  region: k.region,
                  stock: k.stock,
                  price: k.price,
                  retailPrice: k.price,
                  available: k.purchasable,
                })),
            }
          })
          .filter(p => p.packages.length)
      : []
    return { shop: publicShop(shop, viewer), products: list }
  }

  function quote(slug, packageId) {
    const shop = db.prepare('SELECT * FROM shops WHERE slug=?').get(slug)
    if (!selling(shop)) fail(409, '分店暂未营业，请勿重复下单')
    const p = catalog(shop).find(x => x.packages.some(k => k.id === packageId && k.purchasable))
    const k = p?.packages.find(x => x.id === packageId && x.purchasable)
    if (!k) fail(409, '此规格暂未在分店开放、当前暂时缺货，或供货价格已变化，请刷新后重新选择')
    return { shop: publicShop(shop), retail: k.price, supply: k.supply }
  }

  function recordOrder(id, q, quantity = 1) {
    db.prepare('INSERT INTO shop_orders VALUES (?,?,?,?)').run(id, q.shop.id, q.retail * quantity, q.supply * quantity)
  }

  function assertPayable(id) {
    const sale = db.prepare('SELECT s.* FROM shop_orders so JOIN shops s ON s.id=so.shop_id WHERE so.order_id=?').get(id)
    if (sale && !selling(sale)) fail(409, '分店已暂停接单，此订单暂不能付款；已付款订单仍可继续处理')
  }

  function accrue(id, actor) {
    const sale = db.prepare("SELECT so.* FROM shop_orders so JOIN orders o ON o.id=so.order_id WHERE so.order_id=? AND o.payment='paid'").get(id)
    if (sale) {
      db.prepare("INSERT OR IGNORE INTO shop_ledger VALUES (?,?,?,'accrual',?,0,0,?,?,?)")
        .run(randomUUID(), sale.shop_id, id, sale.retail - sale.supply, '付款已确认，待核对交付与售后', actor, now())
    }
  }

  function ledger(shop) {
    const rows = db.prepare('SELECT id,order_id,kind,amount,fee,deduction,note,created_at FROM shop_ledger WHERE shop_id=? ORDER BY created_at DESC,rowid DESC').all(shop.id)
    const changes = db.prepare('SELECT a.*,r.reference AS recovery_reference,r.created_at AS recovered_at FROM shop_refund_adjustments a LEFT JOIN shop_refund_recoveries r ON r.refund_id=a.refund_id WHERE a.shop_id=?').all(shop.id)
    for (const a of changes) {
      rows.push({
        id: 'refund-' + a.refund_id,
        refundId: a.refund_id,
        order_id: a.order_id,
        kind: 'refund_adjustment',
        amount: -a.amount,
        fee: 0,
        deduction: 0,
        note: a.note + (a.basis === 'payout' ? '；已结算收益需返还' : '；已冲减未结算收益'),
        created_at: a.created_at,
        canRecover: a.basis === 'payout' && !a.recovery_reference,
      })
      if (a.recovery_reference) {
        rows.push({ id: 'recovery-' + a.refund_id, order_id: a.order_id, kind: 'recovery', amount: a.amount, fee: 0, deduction: 0, note: '追回凭据：' + a.recovery_reference, created_at: a.recovered_at })
      }
    }
    return rows.sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
  }

  function serializeWithdrawal(w) {
    const items = db.prepare('SELECT order_id, amount FROM shop_withdrawal_items WHERE withdrawal_id=? ORDER BY order_id').all(w.id)
    return {
      id: w.id,
      shopId: w.shop_id,
      amount: w.amount,
      fee: w.fee,
      netAmount: w.net_amount,
      method: w.method,
      network: w.network || '',
      networkLabel: w.network && PAYOUT_NETWORKS[w.network] ? PAYOUT_NETWORKS[w.network].label : '',
      account: w.account,
      accountName: w.account_name || '',
      rate: w.rate_bp ? Number((w.rate_bp / 10000).toFixed(4)) : null,
      estimatedUsdtMicro: w.estimated_usdt_micro || null,
      estimatedUsdt: formatEstimatedUsdt(w.estimated_usdt_micro),
      status: w.status,
      note: w.note || '',
      payoutReference: w.payout_reference || null,
      reviewNote: w.review_note || '',
      itemCount: items.length,
      orderIds: items.map(i => i.order_id),
      createdAt: w.created_at,
      updatedAt: w.updated_at,
    }
  }

  function sales(shop) {
    const openWdOrders = new Set(
      db.prepare(`
        SELECT wi.order_id
        FROM shop_withdrawal_items wi
        JOIN shop_withdrawals w ON w.id = wi.withdrawal_id
        WHERE w.shop_id = ? AND w.status = 'pending'
      `).all(shop.id).map(r => r.order_id)
    )

    return db.prepare('SELECT o.*,so.retail,so.supply FROM orders o JOIN shop_orders so ON so.order_id=o.id WHERE so.shop_id=? ORDER BY o.created_at DESC').all(shop.id).map(row => {
      const o = serialize(row)
      const entries = db.prepare('SELECT kind,amount FROM shop_ledger WHERE order_id=?').all(row.id)
      const balance = earningBalance(db, row.id)
      const state = entries.some(l => l.kind === 'payout')
        ? 'paid'
        : o.refundSummary.refunded >= row.amount
          ? 'offset'
          : openWdOrders.has(row.id)
            ? 'withdrawing'
            : entries.some(l => l.kind === 'settlement')
              ? 'ready'
              : entries.length
                ? 'pending'
                : 'unpaid'
      const refundPending = !!openRefund(db)(row.id)
      const support = o.tickets.some(t => t.status === 'open')
      const attention = o.progress.key === 'attention' || refundPending
      const delivered = o.fulfillment === 'delivered'
      const canSettle = state === 'pending' && !attention && !support && delivered
      const canPayout = state === 'ready' && !attention && !support

      let settlementHint = '等待核对订单状态'
      if (refundPending) {
        settlementHint = '退款正在核对，暂缓核算与结算'
      } else if (state === 'offset') {
        settlementHint = '已全额退款，未结算收益已冲减'
      } else if (state === 'paid') {
        settlementHint = '已打款结算归档'
      } else if (state === 'withdrawing') {
        settlementHint = '已纳入提现申请单，等待总部打款'
      } else if (state === 'unpaid') {
        settlementHint = '客户尚未付款，暂不计入收益'
      } else if (support) {
        settlementHint = '有待处理售后，请先回复'
      } else if (attention) {
        settlementHint = '交付存在异常，等待总部核对'
      } else if (!delivered) {
        settlementHint = '等待充值交付完成'
      } else if (state === 'ready') {
        settlementHint = '已转入可提现余额，满额可申请提现'
      } else if (canSettle) {
        const remMs = holdMs > 0 ? Math.max(0, resolveDeliveredAtMs(row) + holdMs - nowMs()) : 0
        settlementHint = remMs > 0
          ? `已交付，预计 ${Math.max(1, Math.ceil(remMs / 3600000))} 小时后自动转可提现`
          : '已具备核算条件，即将转入可提现余额'
      }

      return {
        id: o.id,
        name: o.snapshot.name,
        packageName: o.snapshot.packageName,
        retail: row.retail,
        supply: row.supply,
        gross: row.retail - row.supply,
        earningRemaining: balance?.available ?? 0,
        refunded: o.refundSummary.refunded,
        payment: o.payment,
        progress: o.progress,
        created_at: o.created_at,
        contact: row.contact.replace(/^(.).+(@.*)$/, '$1***$2'),
        tickets: o.tickets,
        settlement: state,
        canSettle,
        canPayout,
        settlementHint,
      }
    })
  }

  function workspace(shop) {
    if (!shop) {
      return {
        shop: null,
        catalog: [],
        orders: [],
        ledger: [],
        withdrawals: [],
        totals: { pending: 0, ready: 0, withdrawing: 0, paid: 0 },
        recovery: 0,
        settlementPolicy: policySnapshot(0),
      }
    }
    autoSettleDueOrders(shop.id)
    const freshShop = db.prepare('SELECT * FROM shops WHERE id=?').get(shop.id) || shop
    const entries = ledger(freshShop)
    const rows = sales(freshShop)
    const totals = { pending: 0, ready: 0, withdrawing: 0, paid: 0 }
    for (const o of rows) {
      if (o.settlement === 'paid') totals.paid += entries.find(l => l.order_id === o.id && l.kind === 'payout')?.amount || 0
      else if (['pending', 'ready', 'withdrawing'].includes(o.settlement)) totals[o.settlement] += o.earningRemaining
    }
    const withdrawals = db.prepare('SELECT * FROM shop_withdrawals WHERE shop_id=? ORDER BY created_at DESC, rowid DESC LIMIT 50')
      .all(freshShop.id)
      .map(serializeWithdrawal)
    const recovery = entries.filter(e => e.kind === 'refund_adjustment' && e.canRecover).reduce((sum, e) => sum - e.amount, 0)
    const owner = db.prepare('SELECT role,agent_status FROM users WHERE id=?').get(freshShop.owner_id)
    return {
      shop: {
        ...publicShop(freshShop),
        status: freshShop.status,
        reviewNote: freshShop.review_note,
        payout: payoutProfile(freshShop),
      },
      canEdit: owner?.role === 'agent' && owner.agent_status === 'approved',
      catalog: catalog(freshShop),
      orders: rows,
      ledger: entries,
      withdrawals,
      totals,
      recovery,
      settlementPolicy: policySnapshot(totals.ready),
    }
  }

  const CONTACT_FIELDS = ['contactTelegram', 'contactQq', 'contactWechat', 'contactX', 'contacts']

  function create(user, b) {
    fields(b, ['slug', 'name', 'description', 'logoUrl', 'theme', 'support', ...CONTACT_FIELDS])
    if (user.role !== 'agent' || user.agent_status !== 'approved') fail(403, '请先申请并通过代理审核')
    const slug = str(b.slug, '店铺链接', 32).toLowerCase()
    if (!/^[a-z][a-z0-9-]{2,31}$/.test(slug) || ['admin', 'api', 'www', 'help', 'account', 'login', 'support', 'xbuding', 'superai'].includes(slug)) {
      fail(400, '店铺链接请使用 3–32 位小写字母、数字或连字符，以字母开头')
    }
    const values = settings(b)
    return transaction(db, () => {
      if (byOwner(user)) fail(409, '一个代理账号只能开设一家分店')
      if (db.prepare('SELECT id FROM shops WHERE slug=?').get(slug)) fail(409, '这个店铺链接已被使用，请换一个')
      const id = randomUUID(), time = now()
      db.prepare('INSERT INTO shops(id,owner_id,slug,name,description,logo_url,theme,support,contact_telegram,contact_qq,contact_wechat,contact_x,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(id, user.id, slug, ...values, time, time)
      const seedListing = db.prepare('INSERT OR IGNORE INTO shop_listings VALUES (?,?,?,1)')
      for (const p of products()) {
        if (!p.active || p.listingOnly) continue
        for (const k of p.packages || []) {
          if (money(k.agentPrice) && !(k.agentPrice < k.dealerPriceCents)) {
            const seedPrice = money(k.price) ? Math.max(k.price, k.agentPrice) : k.agentPrice + 1000
            seedListing.run(id, k.id, seedPrice)
          }
        }
      }
      audit(user, 'shop.apply', id)
      return workspace(byOwner(user))
    })
  }

  function configure(user, b) {
    fields(b, ['name', 'description', 'logoUrl', 'theme', 'support', ...CONTACT_FIELDS])
    const values = settings(b), shop = owned(user, true)
    return transaction(db, () => {
      db.prepare('UPDATE shops SET name=?,description=?,logo_url=?,theme=?,support=?,contact_telegram=?,contact_qq=?,contact_wechat=?,contact_x=?,updated_at=? WHERE id=?').run(...values, now(), shop.id)
      audit(user, 'shop.settings', shop.id)
      return workspace(byOwner(user))
    })
  }

  function configurePayout(user, b) {
    fields(b, ['method', 'usdtNetwork', 'usdtAddress', 'alipayAccount', 'alipayName'])
    const shop = owned(user, true)
    const method = str(b.method ?? '', '默认提现方式', 16, true)
    if (!['', 'usdt', 'alipay'].includes(method)) fail(400, '请选择有效的默认提现收款方式')
    const usdtNetwork = str(b.usdtNetwork ?? 'arb', 'USDT 收款网络', 16)
    const netSpec = PAYOUT_NETWORKS[usdtNetwork]
    if (!netSpec) fail(400, '请选择支持的 USDT 网络')
    const rawUsdtAddr = str(b.usdtAddress ?? '', 'USDT 收款地址', 80, true)
    if (rawUsdtAddr) {
      const ok = netSpec.kind === 'tron' ? isTronAddress(rawUsdtAddr) : isEvmAddress(rawUsdtAddr)
      if (!ok) {
        fail(400, netSpec.kind === 'tron'
          ? '请填写以 T 开头的 34 位有效 TRON (TRC20) 收款地址'
          : `请填写以 0x 开头的 42 位有效 ${netSpec.label.split('·')[0].trim()} 收款地址`)
      }
    }
    const alipayAccount = str(b.alipayAccount ?? '', '支付宝账号', 100, true)
    if (alipayAccount && !/^[A-Za-z0-9_.+-@]{5,100}$/.test(alipayAccount)) {
      fail(400, '支付宝收款账号请填写有效的手机号或邮箱账号')
    }
    const alipayName = str(b.alipayName ?? '', '支付宝实名姓名', 40, true)
    if (alipayName && alipayName.length < 2) {
      fail(400, '请填写支付宝账户对应的真实姓名（用于打款核对）')
    }
    if (method === 'usdt' && !rawUsdtAddr) {
      fail(400, '选择 USDT 作为提现方式时，请填写对应的链上收款地址')
    }
    if (method === 'alipay' && (!alipayAccount || !alipayName)) {
      fail(400, '选择支付宝作为提现方式时，请同时填写支付宝账号与真实姓名')
    }

    return transaction(db, () => {
      db.prepare(`
        UPDATE shops
        SET payout_method=?, payout_usdt_network=?, payout_usdt_address=?, payout_alipay_account=?, payout_alipay_name=?, updated_at=?
        WHERE id=?
      `).run(method, usdtNetwork, rawUsdtAddr, alipayAccount, alipayName, now(), shop.id)
      audit(user, 'shop.payout_settings', shop.id, JSON.stringify({ method, usdtNetwork, hasUsdt: !!rawUsdtAddr, hasAlipay: !!alipayAccount }))
      return workspace(byOwner(user))
    })
  }

  function requestWithdrawal(user, b = {}) {
    fields(b, ['method', 'note'])
    const shop = owned(user, true)
    const note = str(b.note ?? '', '提现备注', 200, true)

    return transaction(db, () => {
      autoSettleDueOrders(shop.id)
      const freshShop = db.prepare('SELECT * FROM shops WHERE id=?').get(shop.id)
      if (db.prepare("SELECT id FROM shop_withdrawals WHERE shop_id=? AND status='pending'").get(shop.id)) {
        fail(409, '您有一笔提现申请正在处理中，请等待总部打款完成后再发起新申请')
      }

      const method = str(b.method || freshShop.payout_method || '', '提现收款方式', 16, true)
      if (!['usdt', 'alipay'].includes(method)) {
        fail(400, '请先在「收款与店铺设置」绑定并启用 USDT 收款地址或支付宝收款账户')
      }
      let network = ''
      let account = ''
      let accountName = ''
      if (method === 'usdt') {
        network = PAYOUT_NETWORKS[freshShop.payout_usdt_network] ? freshShop.payout_usdt_network : 'arb'
        account = freshShop.payout_usdt_address || ''
        if (!account) fail(400, '尚未填写 USDT 收款地址，请先前往「收款与店铺设置」保存地址')
      } else {
        account = freshShop.payout_alipay_account || ''
        accountName = freshShop.payout_alipay_name || ''
        if (!account || !accountName) fail(400, '尚未完整填写支付宝账号与真实姓名，请先前往「收款与店铺设置」补全')
      }

      const eligible = sales(freshShop).filter(o => o.settlement === 'ready' && o.canPayout && o.earningRemaining > 0)
      const grossAmount = eligible.reduce((sum, o) => sum + o.earningRemaining, 0)
      if (grossAmount < minWithdrawCents) {
        fail(409, `当前可提现余额 ¥${(grossAmount / 100).toFixed(2)}，满 ¥${(minWithdrawCents / 100).toFixed(2)} 即可发起提现`)
      }

      const fee = withdrawFeeBps > 0 ? Math.round((grossAmount * withdrawFeeBps) / 10000) : 0
      const netAmount = grossAmount - fee
      if (netAmount <= 0) fail(409, '扣除服务费后实际可提金额不足')

      const rateBp = method === 'usdt' ? (Number(getUsdtRateBp?.()) || 72000) : null
      const estimatedUsdtMicro = method === 'usdt' ? computeUsdtMicro(netAmount, rateBp) : null
      const wdId = `WD${nowMs()}${randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase()}`
      const time = now()

      db.prepare(`
        INSERT INTO shop_withdrawals(
          id, shop_id, owner_id, amount, fee, net_amount, method, network, account, account_name,
          rate_bp, estimated_usdt_micro, status, note, created_at, updated_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'pending',?,?,?)
      `).run(
        wdId,
        shop.id,
        user.id,
        grossAmount,
        fee,
        netAmount,
        method,
        network,
        account,
        accountName,
        rateBp,
        estimatedUsdtMicro,
        note,
        time,
        time
      )

      const insItem = db.prepare('INSERT INTO shop_withdrawal_items(withdrawal_id, order_id, amount) VALUES (?,?,?)')
      for (const o of eligible) {
        insItem.run(wdId, o.id, o.earningRemaining)
      }

      audit(user, 'shop.withdrawal_request', wdId, JSON.stringify({ amount: grossAmount, fee, netAmount, method, network, itemCount: eligible.length }))
      const savedWd = serializeWithdrawal(db.prepare('SELECT * FROM shop_withdrawals WHERE id=?').get(wdId))
      return { workspace: workspace(byOwner(user)), withdrawal: savedWd }
    })
  }

  function reviewWithdrawal(adminUser, shopId, withdrawalId, b = {}) {
    fields(b, ['decision', 'reference', 'note'])
    if (!['paid', 'rejected'].includes(b.decision)) fail(400, '请选择确认打款或驳回提现')
    const shop = db.prepare('SELECT * FROM shops WHERE id=?').get(shopId)
    if (!shop) fail(404, '分店不存在')

    return transaction(db, () => {
      const wd = db.prepare('SELECT * FROM shop_withdrawals WHERE id=? AND shop_id=?').get(withdrawalId, shopId)
      if (!wd) fail(404, '提现申请不存在')
      if (wd.status !== 'pending') {
        if (wd.status === b.decision && (!b.reference || wd.payout_reference === b.reference.trim())) {
          return { ok: true, withdrawal: serializeWithdrawal(wd) }
        }
        fail(409, '该笔提现申请已处理，不能重复审核或覆盖凭据')
      }

      const time = now()
      if (b.decision === 'rejected') {
        const reviewNote = str(b.note, '驳回原因说明', 300)
        db.prepare("UPDATE shop_withdrawals SET status='rejected', review_note=?, reviewer=?, updated_at=? WHERE id=?")
          .run(reviewNote, adminUser.id, time, withdrawalId)
        audit(adminUser, 'shop.withdrawal_rejected', withdrawalId, reviewNote)
        return { ok: true, withdrawal: serializeWithdrawal(db.prepare('SELECT * FROM shop_withdrawals WHERE id=?').get(withdrawalId)) }
      }

      const reference = str(b.reference, '打款凭据（TxHash 或转账流水号）', 120)
      const reviewNote = str(b.note ?? '', '打款备注', 300, true)
      if (db.prepare('SELECT id FROM shop_withdrawals WHERE payout_reference=? AND id!=?').get(reference, withdrawalId)) {
        fail(409, '该打款凭据已关联其他提现记录，请核对流水号或链上哈希')
      }

      const items = db.prepare('SELECT * FROM shop_withdrawal_items WHERE withdrawal_id=? ORDER BY order_id').all(withdrawalId)
      if (!items.length) fail(409, '提现单关联明细异常')

      for (const item of items) {
        if (openRefund(db)(item.order_id)) {
          fail(409, `关联订单 ${item.order_id} 存在处理中退款，请先驳回本提现单并核实退款`)
        }
        if (db.prepare("SELECT 1 FROM shop_ledger WHERE order_id=? AND kind='payout'").get(item.order_id)) {
          fail(409, `关联订单 ${item.order_id} 已有结算打款记录，请勿重复出账`)
        }
        const bal = earningBalance(db, item.order_id)
        if (!bal || bal.available < item.amount) {
          fail(409, `关联订单 ${item.order_id} 的可结算收益已变化，请先驳回提现单重新核算`)
        }
      }

      let feeRemaining = wd.fee
      const methodTag = wd.method === 'usdt' ? (wd.network || 'USDT').toUpperCase() : '支付宝'
      items.forEach((item, idx) => {
        const itemFee = idx === items.length - 1
          ? feeRemaining
          : (wd.fee > 0 ? Math.min(feeRemaining, Math.round((item.amount * wd.fee) / wd.amount)) : 0)
        feeRemaining -= itemFee
        const itemNet = item.amount - itemFee
        const ledgerNote = `提现单 ${wd.id} 已打款（${methodTag} 凭据：${reference}）${reviewNote ? ' · ' + reviewNote : ''}`
        db.prepare('INSERT INTO shop_ledger VALUES (?,?,?,?,?,?,?,?,?,?)')
          .run(randomUUID(), shopId, item.order_id, 'payout', itemNet, itemFee, 0, ledgerNote.slice(0, 300), adminUser.id, time)
      })

      db.prepare("UPDATE shop_withdrawals SET status='paid', payout_reference=?, review_note=?, reviewer=?, updated_at=? WHERE id=?")
        .run(reference, reviewNote, adminUser.id, time, withdrawalId)
      audit(adminUser, 'shop.withdrawal_paid', withdrawalId, JSON.stringify({ netAmount: wd.net_amount, reference }))
      return { ok: true, withdrawal: serializeWithdrawal(db.prepare('SELECT * FROM shop_withdrawals WHERE id=?').get(withdrawalId)) }
    })
  }

  function resubmit(user, b) {
    fields(b, [])
    const shop = owned(user, true)
    if (shop.status !== 'rejected') fail(409, '仅审核未通过的申请可以重新提交；暂停营业需由总部恢复')
    return transaction(db, () => {
      db.prepare("UPDATE shops SET status='pending',updated_at=? WHERE id=?").run(now(), shop.id)
      audit(user, 'shop.resubmit', shop.id)
      return workspace(byOwner(user))
    })
  }

  function updateListings(user, b) {
    fields(b, ['items'])
    const shop = owned(user, true)
    if (!Array.isArray(b.items) || b.items.length > 500 || b.items.some(k => !k || typeof k !== 'object') || new Set(b.items.map(k => k.packageId)).size !== b.items.length) {
      fail(400, '商品配置不正确')
    }
    const available = products().flatMap(p => p.packages.map(k => ({
      ...k,
      productListable: p.active && !p.listingOnly && !(k.agentPrice != null && k.agentPrice < k.dealerPriceCents),
    })))
    for (const item of b.items) {
      fields(item, ['packageId', 'price', 'active'])
      const k = available.find(x => x.id === item.packageId)
      if (!k || !money(item.price) || typeof item.active !== 'boolean') fail(400, '请填写有效规格和人民币售价')
      if (item.active && (!k.productListable || !money(k.agentPrice) || item.price < k.agentPrice)) {
        fail(409, '上架规格须已开放供货，且售价不能低于当前代理供货价')
      }
    }
    return transaction(db, () => {
      db.prepare('DELETE FROM shop_listings WHERE shop_id=?').run(shop.id)
      for (const item of b.items) db.prepare('INSERT INTO shop_listings VALUES (?,?,?,?)').run(shop.id, item.packageId, item.price, Number(item.active))
      audit(user, 'shop.products', shop.id, `listed=${b.items.filter(i => i.active).length}/${b.items.length}`)
      return workspace(shop)
    })
  }

  function reply(user, id, b) {
    fields(b, ['ticketId', 'message'])
    const shop = owned(user), message = str(b.message, '售后回复', 1000), ticketId = str(b.ticketId, '售后单号', 80)
    return transaction(db, () => {
      if (!db.prepare('SELECT order_id FROM shop_orders WHERE shop_id=? AND order_id=?').get(shop.id, id)) fail(404, '本店订单不存在')
      const result = db.prepare("UPDATE tickets SET reply=?,status='resolved' WHERE id=? AND order_id=? AND status='open'").run('分店回复：' + message, ticketId, id)
      if (!result.changes) fail(409, '售后单不存在或已处理')
      event(id, '分店已回复售后', message)
      audit(user, 'shop.support_reply', id)
      return workspace(shop)
    })
  }

  function adminList() {
    autoSettleDueOrders()
    return db.prepare('SELECT * FROM shops ORDER BY created_at DESC').all().map(s => ({
      ...workspace(s),
      owner: db.prepare('SELECT name,email FROM users WHERE id=?').get(s.owner_id),
    }))
  }

  function review(user, id, b) {
    fields(b, ['status', 'note'])
    const note = str(b.note, '审核说明', 300, true)
    if (!['approved', 'rejected', 'suspended'].includes(b.status)) fail(400, '审核状态不正确')
    const shop = db.prepare('SELECT * FROM shops WHERE id=?').get(id)
    if (!shop) fail(404, '分店不存在')
    const owner = db.prepare('SELECT role,agent_status FROM users WHERE id=?').get(shop.owner_id)
    if (b.status === 'approved' && (owner.role !== 'agent' || owner.agent_status !== 'approved')) fail(409, '请先恢复店主的代理资格')
    return transaction(db, () => {
      db.prepare('UPDATE shops SET status=?,review_note=?,updated_at=? WHERE id=?').run(b.status, note, now(), id)
      audit(user, 'shop.' + b.status, id, note)
      return { ok: true }
    })
  }

  function settle(user, id, b, kind) {
    fields(b, kind === 'settlement' ? ['orderId', 'fee', 'deduction', 'note'] : ['orderId', 'note'])
    const note = str(b.note, kind === 'payout' ? '结算记录' : '核算说明', 300)
    const orderId = str(b.orderId, '订单号', 80)
    return transaction(db, () => {
      const shop = db.prepare('SELECT * FROM shops WHERE id=?').get(id)
      if (!shop) fail(404, '分店不存在')
      const sale = sales(shop).find(o => o.id === orderId)
      if (!sale) fail(404, '本店订单不存在')
      const previous = db.prepare('SELECT * FROM shop_ledger WHERE order_id=? AND kind=?').get(orderId, kind)
      if (previous) {
        if (previous.note !== note || (kind === 'settlement' && (previous.fee !== b.fee || previous.deduction !== b.deduction))) fail(409, '此订单已有不同核算记录，不能覆盖')
        return { ok: true }
      }
      let amount, fee = 0, deduction = 0
      if (kind === 'settlement') {
        if (!sale.canSettle) fail(409, '请先完成交付并处理未结售后与异常')
        fee = b.fee; deduction = b.deduction
        if (![fee, deduction].every(n => Number.isSafeInteger(n) && n >= 0) || fee + deduction > sale.earningRemaining) fail(400, '手续费和扣减须为非负人民币分')
        amount = sale.earningRemaining - fee - deduction
      } else {
        if (!sale.canPayout) fail(409, '请先完成核算并确保未处于其他待处理提现单或售后中')
        amount = sale.earningRemaining
      }
      db.prepare('INSERT INTO shop_ledger VALUES (?,?,?,?,?,?,?,?,?,?)').run(randomUUID(), id, orderId, kind, amount, fee, deduction, note, user.id, now())
      audit(user, 'shop.' + kind, orderId, JSON.stringify({ amount, fee, deduction, note }))
      return { ok: true }
    })
  }

  return {
    storefront,
    quote,
    recordOrder,
    assertPayable,
    accrue,
    autoSettleDueOrders,
    workspace: user => workspace(byOwner(user)),
    create,
    configure,
    configurePayout,
    requestWithdrawal,
    reviewWithdrawal,
    resubmit,
    updateListings,
    reply,
    adminList,
    review,
    settle,
  }
}
