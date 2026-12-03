import {
  createHash,
  createPrivateKey,
  createPublicKey,
  createSign,
  createVerify,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto'
import { transaction } from './database.mjs'

const fail = (status, code, message) => {
  throw Object.assign(new Error(message), { status, code })
}

export function normalizePemKey(raw = '', kind = 'PRIVATE KEY') {
  const cleaned = String(raw || '').replace(/\\n/g, '\n').trim()
  if (!cleaned) return ''
  if (cleaned.startsWith('-----BEGIN ')) return cleaned
  const compact = cleaned.replace(/\s+/g, '')
  const lines = compact.match(/.{1,64}/g) || []
  return `-----BEGIN ${kind}-----\n${lines.join('\n')}\n-----END ${kind}-----`
}

function parseAlipayPrivateKey(raw) {
  const pkcs8 = normalizePemKey(raw, 'PRIVATE KEY')
  try {
    return createPrivateKey(pkcs8)
  } catch {
    const pkcs1 = normalizePemKey(raw, 'RSA PRIVATE KEY')
    return createPrivateKey(pkcs1)
  }
}

function parseAlipayPublicKey(raw) {
  const spki = normalizePemKey(raw, 'PUBLIC KEY')
  return createPublicKey(spki)
}

export function formatAlipayTimestamp(ms = Date.now(), tzOffsetHours = 8) {
  const d = new Date(ms + tzOffsetHours * 3600000)
  const pad = n => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
}

export function signAlipayParams(params, privateKey) {
  const keyObj = typeof privateKey === 'string' ? parseAlipayPrivateKey(privateKey) : privateKey
  const content = Object.keys(params)
    .filter(k => k !== 'sign' && params[k] !== undefined && params[k] !== null && params[k] !== '')
    .sort()
    .map(k => `${k}=${params[k]}`)
    .join('&')
  return createSign('RSA-SHA256').update(content, 'utf8').sign(keyObj, 'base64')
}

export function verifyAlipayNotify(params, publicKey) {
  const sign = String(params?.sign || '').trim()
  if (!sign) return false
  const keyObj = typeof publicKey === 'string' ? parseAlipayPublicKey(publicKey) : publicKey
  const content = Object.keys(params)
    .filter(k => k !== 'sign' && k !== 'sign_type' && params[k] !== undefined && params[k] !== null && params[k] !== '')
    .sort()
    .map(k => `${k}=${params[k]}`)
    .join('&')
  try {
    return createVerify('RSA-SHA256').update(content, 'utf8').verify(keyObj, sign, 'base64')
  } catch {
    return false
  }
}

export function signEpayParams(params, secretKey) {
  const content = Object.keys(params)
    .filter(k => k !== 'sign' && k !== 'sign_type' && params[k] !== undefined && params[k] !== null && String(params[k]) !== '')
    .sort()
    .map(k => `${k}=${params[k]}`)
    .join('&')
  return createHash('md5').update(content + String(secretKey), 'utf8').digest('hex')
}

export function verifyEpayParams(params, secretKey) {
  const actual = String(params?.sign || '').trim().toLowerCase()
  if (!/^[a-f0-9]{32}$/.test(actual)) return false
  const expected = signEpayParams(params, secretKey)
  return timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(expected, 'hex'))
}

export function computeAlipayAmounts(baseCents, feeBps = 0) {
  const base = Number(baseCents) || 0
  const bps = Number(feeBps) || 0
  const feeCents = bps > 0 ? Math.round((base * bps) / 10000) : 0
  return { baseCents: base, feeCents, payableCents: base + feeCents }
}

export function alipayConfig(env = {}) {
  const mode = String(env.ALIPAY_MODE || 'disabled').trim()
  if (!['disabled', 'mock', 'f2f', 'epay'].includes(mode)) {
    throw new Error('ALIPAY_MODE supports disabled, mock, f2f, or epay')
  }
  const invoiceMinutes = Number(env.ALIPAY_INVOICE_MINUTES || 15)
  if (!Number.isInteger(invoiceMinutes) || invoiceMinutes < 5 || invoiceMinutes > 120) {
    throw new Error('ALIPAY_INVOICE_MINUTES must be between 5 and 120')
  }
  const rawFeeBps = env.ALIPAY_FEE_BPS !== undefined && String(env.ALIPAY_FEE_BPS).trim() !== '' ? Number(env.ALIPAY_FEE_BPS) : 100
  if (!Number.isInteger(rawFeeBps) || rawFeeBps < 0 || rawFeeBps > 2000) {
    throw new Error('ALIPAY_FEE_BPS must be an integer between 0 and 2000')
  }
  const feeBps = rawFeeBps
  const feePercent = Number((feeBps / 100).toFixed(2))
  const subjectPrefix = String(env.ALIPAY_SUBJECT || '').trim().slice(0, 80)

  if (mode === 'disabled') {
    return { mode, enabled: false, isLive: false, invoiceMinutes, feeBps, feePercent, subjectPrefix }
  }
  if (mode === 'mock') {
    return { mode, enabled: true, isLive: false, invoiceMinutes, feeBps, feePercent, subjectPrefix, label: '支付宝扫码（本地模拟）' }
  }

  if (mode === 'f2f') {
    const gateway = String(env.ALIPAY_GATEWAY || 'https://openapi.alipay.com/gateway.do').trim()
    let parsed
    try { parsed = new URL(gateway) } catch { throw new Error('ALIPAY_GATEWAY must be a valid URL') }
    if (parsed.protocol !== 'https:' && parsed.hostname !== '127.0.0.1') {
      throw new Error('ALIPAY_GATEWAY must use HTTPS')
    }
    const appId = String(env.ALIPAY_APP_ID || '').trim()
    const rawPriv = String(env.ALIPAY_PRIVATE_KEY || '').trim()
    const rawPub = String(env.ALIPAY_PUBLIC_KEY || '').trim()
    if (!appId || !rawPriv || !rawPub) {
      throw new Error('ALIPAY_MODE=f2f requires ALIPAY_APP_ID, ALIPAY_PRIVATE_KEY, and ALIPAY_PUBLIC_KEY')
    }
    let privateKey, publicKey
    try { privateKey = parseAlipayPrivateKey(rawPriv) } catch { throw new Error('ALIPAY_PRIVATE_KEY is not a valid RSA private key') }
    try { publicKey = parseAlipayPublicKey(rawPub) } catch { throw new Error('ALIPAY_PUBLIC_KEY is not a valid RSA public key') }
    return {
      mode,
      enabled: true,
      isLive: true,
      invoiceMinutes,
      feeBps,
      feePercent,
      subjectPrefix,
      gateway,
      appId,
      privateKey,
      publicKey,
      label: '支付宝扫码直付',
    }
  }

  // mode === 'epay'
  const baseUrl = String(env.EPAY_BASE_URL || '').trim().replace(/\/+$/, '')
  const pid = String(env.EPAY_PID || '').trim()
  const key = String(env.EPAY_KEY || '').trim()
  const payType = String(env.EPAY_TYPE || 'alipay').trim() || 'alipay'
  const cid = String(env.EPAY_CID || '').trim()
  if (!baseUrl || !pid || !key) {
    throw new Error('ALIPAY_MODE=epay requires EPAY_BASE_URL, EPAY_PID, and EPAY_KEY')
  }
  let parsed
  try { parsed = new URL(baseUrl) } catch { throw new Error('EPAY_BASE_URL must be a valid URL') }
  if (parsed.protocol !== 'https:' && parsed.hostname !== '127.0.0.1') {
    throw new Error('EPAY_BASE_URL must use HTTPS')
  }
  return {
    mode,
    enabled: true,
    isLive: true,
    invoiceMinutes,
    feeBps,
    feePercent,
    subjectPrefix,
    baseUrl,
    pid,
    key,
    payType,
    cid,
    label: '支付宝扫码直付',
  }
}

export function createAlipayPayments(db, { config, origin, onPaid, event, audit, now = Date.now, fetchImpl = fetch } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS alipay_invoices (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL REFERENCES orders(id),
      out_trade_no TEXT NOT NULL UNIQUE,
      mode TEXT NOT NULL,
      order_amount INTEGER NOT NULL CHECK(order_amount > 0),
      fee_amount INTEGER NOT NULL DEFAULT 0,
      payable_amount INTEGER,
      qr_code TEXT NOT NULL,
      trade_no TEXT,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','paid','superseded','expired')),
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      paid_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS alipay_invoice_order ON alipay_invoices(order_id, created_at);
    CREATE INDEX IF NOT EXISTS alipay_invoice_poll ON alipay_invoices(mode, status, expires_at);
  `)
  const cols = new Set(db.prepare('PRAGMA table_info(alipay_invoices)').all().map(c => c.name))
  if (!cols.has('fee_amount')) db.exec('ALTER TABLE alipay_invoices ADD COLUMN fee_amount INTEGER NOT NULL DEFAULT 0')
  if (!cols.has('payable_amount')) db.exec('ALTER TABLE alipay_invoices ADD COLUMN payable_amount INTEGER')

  function expireStale() {
    db.prepare("UPDATE alipay_invoices SET status='expired' WHERE status='open' AND expires_at<=?").run(now())
  }

  function expectedPayable(row) {
    return row.payable_amount || row.order_amount
  }

  function dto(row) {
    if (!row) return null
    const payable = expectedPayable(row)
    const fee = row.fee_amount || 0
    return {
      id: row.id,
      outTradeNo: row.out_trade_no,
      mode: row.mode,
      amountYuan: (payable / 100).toFixed(2),
      amountCents: payable,
      baseAmountYuan: (row.order_amount / 100).toFixed(2),
      baseAmountCents: row.order_amount,
      feeAmountYuan: (fee / 100).toFixed(2),
      feeAmountCents: fee,
      feePercent: config.feePercent ?? 0,
      qrCode: row.qr_code,
      tradeNo: row.trade_no || null,
      status: row.status,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      paidAt: row.paid_at || null,
    }
  }

  function invoiceFor(orderId) {
    if (!config.enabled) return null
    expireStale()
    const row = db.prepare("SELECT * FROM alipay_invoices WHERE order_id=? AND mode=? ORDER BY created_at DESC LIMIT 1").get(orderId, config.mode)
    return dto(row)
  }

  function options() {
    if (!config.enabled) return null
    return {
      mode: config.mode,
      enabled: true,
      label: config.label || '支付宝扫码直付',
      invoiceMinutes: config.invoiceMinutes,
      feeBps: config.feeBps || 0,
      feePercent: config.feePercent || 0,
    }
  }

  function buildSubject(orderRow) {
    if (config.subjectPrefix) return `${config.subjectPrefix} #${orderRow.id.slice(-6)}`
    try {
      const snap = JSON.parse(orderRow.snapshot || '{}')
      return String(snap.name || '数字订阅服务').slice(0, 80)
    } catch {
      return `订单 ${orderRow.id}`
    }
  }

  async function requestF2fPrecreate({ outTradeNo, amountYuan, subject }) {
    const bizContent = JSON.stringify({
      out_trade_no: outTradeNo,
      total_amount: amountYuan,
      subject,
      timeout_express: `${config.invoiceMinutes}m`,
    })
    const params = {
      app_id: config.appId,
      method: 'alipay.trade.precreate',
      format: 'JSON',
      charset: 'utf-8',
      sign_type: 'RSA2',
      timestamp: formatAlipayTimestamp(now()),
      version: '1.0',
      notify_url: `${origin}/api/webhooks/alipay`,
      biz_content: bizContent,
    }
    params.sign = signAlipayParams(params, config.privateKey)
    const body = new URLSearchParams(params).toString()
    let res
    try {
      res = await fetchImpl(config.gateway, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
        body,
        signal: AbortSignal.timeout(12000),
      })
    } catch {
      fail(503, 'ALIPAY_UNAVAILABLE', '连接支付宝网关超时，请稍后重试')
    }
    const json = await res.json().catch(() => null)
    const node = json?.alipay_trade_precreate_response
    if (!node || node.code !== '10000' || !node.qr_code) {
      fail(502, 'ALIPAY_PRECREATE_FAILED', node?.sub_msg || node?.msg || '生成支付宝收款码失败，请检查当面付签约状态与密钥')
    }
    return String(node.qr_code)
  }

  function normalizeClientIp(raw) {
    const ip = String(raw || '').replace(/^::ffff:/i, '').trim()
    return /^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip) ? ip : '127.0.0.1'
  }

  async function requestEpayPrecreate({ outTradeNo, orderId, amountYuan, subject, clientIp }) {
    const params = {
      pid: config.pid,
      type: config.payType,
      ...(config.cid ? { cid: config.cid } : {}),
      out_trade_no: outTradeNo,
      notify_url: `${origin}/api/webhooks/epay`,
      return_url: `${origin}/orders/${orderId}`,
      name: subject,
      money: amountYuan,
      clientip: normalizeClientIp(clientIp),
      device: 'pc',
    }
    params.sign = signEpayParams(params, config.key)
    params.sign_type = 'MD5'
    let res
    try {
      res = await fetchImpl(`${config.baseUrl}/mapi.php`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
        body: new URLSearchParams(params).toString(),
        signal: AbortSignal.timeout(12000),
      })
    } catch {
      fail(503, 'EPAY_UNAVAILABLE', '连接支付通道超时，请稍后重试')
    }
    const json = await res.json().catch(() => null)
    const qr = json?.qrcode || json?.urlscheme || json?.payurl || json?.payurl2 || json?.img
    if (Number(json?.code) !== 1 || !qr) {
      fail(502, 'EPAY_PRECREATE_FAILED', json?.msg || '支付通道未返回有效收款二维码')
    }
    return String(qr)
  }

  async function createInvoice(orderId, { clientIp } = {}) {
    if (!config.enabled) fail(503, 'ALIPAY_DISABLED', '支付宝直付通道当前未启用')
    expireStale()
    const orderRow = db.prepare('SELECT * FROM orders WHERE id=?').get(orderId)
    if (!orderRow) fail(404, 'ORDER_NOT_FOUND', '订单不存在')
    if (orderRow.payment === 'paid') fail(409, 'ALREADY_PAID', '订单已完成付款')
    if (orderRow.status !== 'pending' || Date.parse(orderRow.expires_at) <= now()) {
      fail(409, 'ORDER_CLOSED', '订单已关闭或超时，请重新下单')
    }

    const { feeCents, payableCents } = computeAlipayAmounts(orderRow.amount, config.feeBps)
    const existing = db.prepare("SELECT * FROM alipay_invoices WHERE order_id=? AND mode=? AND status='open' AND expires_at>? ORDER BY created_at DESC LIMIT 1")
      .get(orderId, config.mode, now() + 30000)
    if (existing && existing.order_amount === orderRow.amount && expectedPayable(existing) === payableCents) {
      return dto(existing)
    }

    const outTradeNo = `AP${now()}${randomBytes(4).toString('hex').toUpperCase()}`
    const amountYuan = (payableCents / 100).toFixed(2)
    const subject = buildSubject(orderRow)

    let qrCode
    if (config.mode === 'mock') {
      qrCode = `https://qr.alipay.com/bax0mock${outTradeNo.toLowerCase()}`
    } else if (config.mode === 'f2f') {
      qrCode = await requestF2fPrecreate({ outTradeNo, amountYuan, subject })
    } else {
      qrCode = await requestEpayPrecreate({ outTradeNo, orderId, amountYuan, subject, clientIp })
    }

    const createdAt = now()
    const orderExp = Date.parse(orderRow.expires_at)
    const expiresAt = Math.min(orderExp, createdAt + config.invoiceMinutes * 60000)
    const id = randomUUID()

    transaction(db, () => {
      const fresh = db.prepare('SELECT status,payment FROM orders WHERE id=?').get(orderId)
      if (!fresh || fresh.payment === 'paid' || fresh.status !== 'pending') {
        fail(409, 'ORDER_STATE_CHANGED', '订单状态已更新，请刷新页面')
      }
      db.prepare("UPDATE alipay_invoices SET status='superseded' WHERE order_id=? AND status='open'").run(orderId)
      db.prepare('INSERT INTO alipay_invoices(id,order_id,out_trade_no,mode,order_amount,fee_amount,payable_amount,qr_code,status,created_at,expires_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .run(id, orderId, outTradeNo, config.mode, orderRow.amount, feeCents, payableCents, qrCode, 'open', createdAt, expiresAt)
    })

    return dto(db.prepare('SELECT * FROM alipay_invoices WHERE id=?').get(id))
  }

  function settleInvoice(inv, tradeNo) {
    return transaction(db, () => {
      const current = db.prepare('SELECT * FROM alipay_invoices WHERE id=?').get(inv.id)
      if (!current || current.status === 'paid') return false
      const orderRow = db.prepare('SELECT * FROM orders WHERE id=?').get(current.order_id)
      if (!orderRow || orderRow.payment === 'paid' || orderRow.status !== 'pending') {
        db.prepare("UPDATE alipay_invoices SET status='superseded' WHERE id=? AND status='open'").run(current.id)
        return false
      }
      const ref = String(tradeNo || current.out_trade_no).slice(0, 80)
      db.prepare("UPDATE alipay_invoices SET status='paid',trade_no=?,paid_at=? WHERE id=?").run(ref, now(), current.id)
      db.prepare("UPDATE alipay_invoices SET status='superseded' WHERE order_id=? AND id!=? AND status='open'").run(current.order_id, current.id)
      onPaid(current.order_id, { channel: `alipay:${current.mode}`, reference: ref })
      return true
    })
  }

  function simulate(orderId) {
    if (config.mode !== 'mock') fail(403, 'MOCK_DISABLED', '仅本地模拟模式支持模拟扫码入账')
    const inv = db.prepare("SELECT * FROM alipay_invoices WHERE order_id=? AND mode='mock' AND status='open' ORDER BY created_at DESC LIMIT 1").get(orderId)
    if (!inv) fail(409, 'NO_OPEN_INVOICE', '请先生成支付宝付款码')
    settleInvoice(inv, `20261124MOCK${inv.out_trade_no.slice(-8)}`)
    return invoiceFor(orderId)
  }

  function handleAlipayWebhook(params = {}) {
    if (config.mode !== 'f2f') fail(404, 'WEBHOOK_DISABLED', '未启用当面付回调')
    if (!verifyAlipayNotify(params, config.publicKey)) {
      fail(400, 'INVALID_SIGNATURE', '支付宝回调签名校验失败')
    }
    if (String(params.app_id || '') !== config.appId) {
      fail(400, 'APP_ID_MISMATCH', '应用 APPID 不匹配')
    }
    const status = String(params.trade_status || '')
    if (!['TRADE_SUCCESS', 'TRADE_FINISHED'].includes(status)) {
      return { ok: true, ignored: true }
    }
    const outTradeNo = String(params.out_trade_no || '').trim()
    const inv = db.prepare("SELECT * FROM alipay_invoices WHERE out_trade_no=? AND mode='f2f'").get(outTradeNo)
    if (!inv) return { ok: true, ignored: true }
    const paidCents = Math.round(Number(params.total_amount) * 100)
    if (!Number.isSafeInteger(paidCents) || paidCents !== expectedPayable(inv)) {
      fail(400, 'AMOUNT_MISMATCH', '实付金额与订单金额不一致')
    }
    settleInvoice(inv, params.trade_no)
    return { ok: true }
  }

  async function verifyEpayOrderRemote(inv) {
    const url = new URL(`${config.baseUrl}/api.php`)
    url.searchParams.set('act', 'order')
    url.searchParams.set('pid', config.pid)
    url.searchParams.set('key', config.key)
    url.searchParams.set('out_trade_no', inv.out_trade_no)
    let res
    try {
      res = await fetchImpl(url.toString(), { signal: AbortSignal.timeout(8000) })
    } catch {
      fail(503, 'EPAY_REQUERY_UNAVAILABLE', '易支付二次反查超时，暂不入账')
    }
    const json = await res.json().catch(() => null)
    if (!json || Number(json.code) !== 1 || Number(json.status) !== 1) {
      fail(400, 'EPAY_REQUERY_UNPAID', '易支付服务端核验订单尚未支付，已拦截回调')
    }
    const remoteCents = Math.round(Number(json.money) * 100)
    if (!Number.isSafeInteger(remoteCents) || remoteCents !== expectedPayable(inv)) {
      fail(400, 'EPAY_REQUERY_AMOUNT_MISMATCH', '易支付反查金额与订单金额不一致，已拦截')
    }
    return { tradeNo: json.trade_no || null }
  }

  async function handleEpayWebhook(params = {}) {
    if (config.mode !== 'epay') fail(404, 'WEBHOOK_DISABLED', '未启用易支付回调')
    if (!verifyEpayParams(params, config.key)) {
      fail(400, 'INVALID_SIGNATURE', '易支付回调签名校验失败')
    }
    if (String(params.pid || '') !== config.pid) {
      fail(400, 'PID_MISMATCH', '商户号 PID 不匹配')
    }
    if (String(params.trade_status || '') !== 'TRADE_SUCCESS') {
      return { ok: true, ignored: true }
    }
    const outTradeNo = String(params.out_trade_no || '').trim()
    const inv = db.prepare("SELECT * FROM alipay_invoices WHERE out_trade_no=? AND mode='epay'").get(outTradeNo)
    if (!inv) return { ok: true, ignored: true }
    if (inv.status === 'paid') return { ok: true }
    const paidCents = Math.round(Number(params.money) * 100)
    if (!Number.isSafeInteger(paidCents) || paidCents !== expectedPayable(inv)) {
      fail(400, 'AMOUNT_MISMATCH', '实付金额与订单金额不一致')
    }
    const remote = await verifyEpayOrderRemote(inv)
    settleInvoice(inv, remote.tradeNo || params.trade_no)
    return { ok: true }
  }

  async function querySingleOpenInvoice(inv) {
    if (config.mode === 'f2f') {
      const params = {
        app_id: config.appId,
        method: 'alipay.trade.query',
        format: 'JSON',
        charset: 'utf-8',
        sign_type: 'RSA2',
        timestamp: formatAlipayTimestamp(now()),
        version: '1.0',
        biz_content: JSON.stringify({ out_trade_no: inv.out_trade_no }),
      }
      params.sign = signAlipayParams(params, config.privateKey)
      const res = await fetchImpl(config.gateway, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
        body: new URLSearchParams(params).toString(),
        signal: AbortSignal.timeout(8000),
      })
      const json = await res.json().catch(() => null)
      const node = json?.alipay_trade_query_response
      if (node?.code === '10000' && ['TRADE_SUCCESS', 'TRADE_FINISHED'].includes(node.trade_status)) {
        const paidCents = Math.round(Number(node.total_amount) * 100)
        if (paidCents === expectedPayable(inv)) {
          settleInvoice(inv, node.trade_no)
        }
      }
    } else if (config.mode === 'epay') {
      const url = new URL(`${config.baseUrl}/api.php`)
      url.searchParams.set('act', 'order')
      url.searchParams.set('pid', config.pid)
      url.searchParams.set('key', config.key)
      url.searchParams.set('out_trade_no', inv.out_trade_no)
      const res = await fetchImpl(url.toString(), { signal: AbortSignal.timeout(8000) })
      const json = await res.json().catch(() => null)
      if (Number(json?.code) === 1 && Number(json?.status) === 1) {
        const paidCents = Math.round(Number(json.money) * 100)
        if (paidCents === expectedPayable(inv)) {
          settleInvoice(inv, json.trade_no)
        }
      }
    }
  }

  let ticking = false
  async function tick() {
    if (!config.isLive || ticking) return
    ticking = true
    try {
      expireStale()
      const openList = db.prepare("SELECT * FROM alipay_invoices WHERE mode=? AND status='open' ORDER BY created_at DESC LIMIT 15")
        .all(config.mode)
      for (const inv of openList) {
        await querySingleOpenInvoice(inv).catch(() => {})
      }
    } finally {
      ticking = false
    }
  }

  function adminSummary() {
    expireStale()
    const recent = db.prepare('SELECT id,order_id AS orderId,out_trade_no AS outTradeNo,mode,COALESCE(payable_amount,order_amount) AS amountCents,fee_amount AS feeCents,trade_no AS tradeNo,status,created_at AS createdAt,paid_at AS paidAt FROM alipay_invoices ORDER BY created_at DESC LIMIT 30').all()
    return {
      mode: config.mode,
      enabled: config.enabled,
      isLive: config.isLive,
      feePercent: config.feePercent || 0,
      webhookUrl: config.mode === 'epay' ? `${origin}/api/webhooks/epay` : `${origin}/api/webhooks/alipay`,
      invoices: recent,
    }
  }

  return {
    config,
    options,
    invoiceFor,
    createInvoice,
    simulate,
    handleAlipayWebhook,
    handleEpayWebhook,
    tick,
    adminSummary,
  }
}
