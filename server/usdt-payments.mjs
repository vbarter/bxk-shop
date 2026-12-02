import { randomInt, randomUUID } from 'node:crypto'
import { transaction } from './database.mjs'
import { raiseAlert, resolveAlert } from './operational-alerts.mjs'

const fail = (status, code, message) => { throw Object.assign(new Error(message), { status, code }) }
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
const HOUR = 3600000
const MATCH_WINDOW = 48 * HOUR
const GRACE = 10 * 60000
const WATCHER_MAX_AGE = 5 * 60000
const CHAIN_IDS = { bep20: 56, polygon: 137, xlayer: 196, arb: 42161, arbusdc: 42161 }
const quantity = value => (/^0x[0-9a-f]+$/i.test(value || '') ? Number.parseInt(value, 16) : NaN)

export const NETWORKS = {
  trc20: { label: 'TRC20 · TRON', asset: 'USDT', kind: 'tron', contract: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', decimals: 6, endpoint: 'https://api.trongrid.io', confirmations: 0 },
  bep20: { label: 'BEP20 · BSC', asset: 'USDT', kind: 'evm', contract: '0x55d398326f99059fF775485246999027B3197955', decimals: 18, endpoint: 'https://bsc-rpc.publicnode.com', confirmations: 15, maxRange: 1000 },
  polygon: { label: 'Polygon', asset: 'USDT', kind: 'evm', contract: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F', decimals: 6, endpoint: 'https://polygon-bor-rpc.publicnode.com', confirmations: 64, maxRange: 1000 },
  xlayer: { label: 'X Layer · USDT0', asset: 'USDT', kind: 'evm', contract: '0x779Ded0c9e1022225f8E0630b35a9b54bE713736', decimals: 6, endpoint: 'https://rpc.xlayer.tech', confirmations: 12, maxRange: 100 },
  arb: { label: 'Arbitrum · USDT', asset: 'USDT', kind: 'evm', contract: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', decimals: 6, endpoint: 'https://arbitrum-one-rpc.publicnode.com', confirmations: 12, maxRange: 1000 },
  arbusdc: { label: 'Arbitrum · USDC', asset: 'USDC', kind: 'evm', contract: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', decimals: 6, endpoint: 'https://arbitrum-one-rpc.publicnode.com', confirmations: 12, maxRange: 1000 },
}
const tronAddress = v => /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(v)
const evmAddress = v => /^0x[0-9a-fA-F]{40}$/.test(v)

export function paymentNetworkKeys(env = {}, setting = 'USDT_NETWORKS') {
  if (env[setting] === undefined) return Object.keys(NETWORKS)
  const keys = env[setting].split(',').map(value => value.trim()).filter(Boolean)
  if (!keys.length || keys.some(key => !Object.hasOwn(NETWORKS, key))) throw new Error(`${setting} must list supported payment network keys`)
  return [...new Set(keys)]
}

export function formatUsdt(micro) {
  const whole = Math.floor(micro / 1e6), frac = String(micro % 1e6).padStart(6, '0').slice(0, 4)
  return `${whole}.${frac}`
}

export function usdtConfig(env = {}) {
  const selectedNetworks = paymentNetworkKeys(env)
  const mode = env.USDT_MODE || 'disabled'
  if (!['disabled', 'mock', 'live'].includes(mode)) throw new Error('USDT_MODE supports disabled, mock or live')
  if (mode === 'disabled') return { mode, networks: {}, rateBp: 0, enabled: false }
  const rateMode = env.USDT_RATE_MODE || (mode === 'live' ? 'live' : 'fixed')
  if (!['live', 'fixed'].includes(rateMode)) throw new Error('USDT_RATE_MODE supports live or fixed')
  const rate = env.USDT_CNY_RATE || ''
  if (rate && (!/^\d{1,3}(\.\d{1,4})?$/.test(rate) || Number(rate) < 1 || Number(rate) > 100)) throw new Error('USDT_CNY_RATE must be the CNY price of 1 USDT')
  if (rateMode === 'fixed' && !rate) throw new Error('USDT_CNY_RATE is required when USDT_RATE_MODE=fixed')
  const rateBp = rate ? Math.round(Number(rate) * 10000) : 0
  const markup = Number(env.USDT_RATE_MARKUP_PERCENT || 0)
  if (!Number.isFinite(markup) || markup < -5 || markup > 10) throw new Error('USDT_RATE_MARKUP_PERCENT must be between -5 and 10')
  const bounds = [Number(env.USDT_RATE_MIN || 5), Number(env.USDT_RATE_MAX || 9)]
  if (!bounds.every(Number.isFinite) || bounds[0] < 1 || bounds[1] > 100 || bounds[0] >= bounds[1]) throw new Error('USDT_RATE_MIN / USDT_RATE_MAX are invalid')
  const invoiceMinutes = Number(env.USDT_INVOICE_MINUTES || 30)
  if (!Number.isInteger(invoiceMinutes) || invoiceMinutes < 10 || invoiceMinutes > 180) throw new Error('USDT_INVOICE_MINUTES must be 10–180')
  const networks = {}
  for (const [key, base] of mode === 'live' ? Object.entries(NETWORKS) : []) {
    if (!selectedNetworks.includes(key)) continue
    const upper = key.toUpperCase()
    const address = (env[`USDT_${upper}_ADDRESS`] || '').trim().replace(/^XKO(?=[0-9a-fA-F]{40}$)/i, '0x')
    if (!address) continue
    const net = { ...base, key, address }
    if (env[`USDT_${upper}_CONTRACT`]) net.contract = env[`USDT_${upper}_CONTRACT`].trim()
    if (env[`USDT_${upper}_ENDPOINT`]) net.endpoint = env[`USDT_${upper}_ENDPOINT`].trim()
    if (env[`USDT_${upper}_CONFIRMATIONS`]) net.confirmations = Number(env[`USDT_${upper}_CONFIRMATIONS`])
    const valid = net.kind === 'tron' ? tronAddress : evmAddress
    if (!valid(address)) throw new Error(`USDT_${upper}_ADDRESS is not a valid ${net.kind === 'tron' ? 'TRON' : 'EVM'} address`)
    if (!valid(net.contract)) throw new Error(`USDT_${upper}_CONTRACT must be configured with the verified USDT contract`)
    if (!/^https:\/\/[^\s/]+/.test(net.endpoint)) throw new Error(`USDT_${upper}_ENDPOINT must use HTTPS`)
    if (!Number.isInteger(net.confirmations) || net.confirmations < 0 || net.confirmations > 500) throw new Error(`USDT_${upper}_CONFIRMATIONS is invalid`)
    if (net.kind === 'evm') { net.address = net.address.toLowerCase(); net.contract = net.contract.toLowerCase() }
    networks[key] = net
  }
  if (mode === 'mock') {
    const mockAddresses = {
      trc20: 'DEMO-TRC20-ADDRESS-DO-NOT-PAY',
      bep20: 'demo-bep20-address-do-not-pay',
      polygon: 'demo-polygon-address-do-not-pay',
      xlayer: 'demo-xlayer-address-do-not-pay',
      arb: 'demo-arb-address-do-not-pay',
      arbusdc: 'demo-arbusdc-address-do-not-pay',
    }
    for (const [key, base] of Object.entries(NETWORKS)) {
      if (!selectedNetworks.includes(key)) continue
      networks[key] = { ...base, key, address: mockAddresses[key] }
    }
  }
  if (mode === 'live' && !Object.keys(networks).length) throw new Error('USDT live mode requires at least one USDT_<NETWORK>_ADDRESS')
  return { mode, networks, rateMode, rateBp, markupBp: Math.round(markup * 100), rateBounds: bounds, invoiceMinutes, tronApiKey: env.TRONGRID_API_KEY || '', enabled: true }
}

export function quoteMicro(cents, rateBp) {
  const raw = (BigInt(cents) * 100000000n + BigInt(rateBp) - 1n) / BigInt(rateBp)
  return Number(((raw + 9999n) / 10000n) * 10000n)
}

export const RATE_SOURCES = {
  async okx(get, now) {
    const [fx, idx] = await Promise.all([get('https://www.okx.com/api/v5/market/exchange-rate'), get('https://www.okx.com/api/v5/market/index-tickers?instId=USDT-USD')])
    const index = idx?.data?.[0]
    const peg = Number(index?.idxPx)
    if (fx?.code !== '0' || idx?.code !== '0' || !freshRateTimestamp(Number(index?.ts), now) || peg < 0.95 || peg > 1.05) return NaN
    return Number(fx?.data?.[0]?.usdCny) * peg
  },
  async coingecko(get, now) {
    const quote = (await get('https://api.coingecko.com/api/v3/simple/price?ids=tether&vs_currencies=cny&include_last_updated_at=true'))?.tether
    return freshRateTimestamp(Number(quote?.last_updated_at) * 1000, now) ? Number(quote.cny) : NaN
  },
}
const RATE_REFRESH = 60000, RATE_STALE = 5 * 60000, RATE_RETRY = 15000
const freshRateTimestamp = (timestamp, now) => Number.isFinite(timestamp) && timestamp <= now() + 30000 && now() - timestamp <= RATE_STALE

export function createUsdtPayments(db, { config, onPaid, onReview, event, audit, now = Date.now, fetchImpl = fetch, rateSources = RATE_SOURCES } = {}) {
  const mode = config.mode
  db.exec('CREATE TABLE IF NOT EXISTS fx_rates (pair TEXT PRIMARY KEY, market_bp INTEGER NOT NULL, sources TEXT NOT NULL, fetched_at INTEGER NOT NULL)')
  const apply = marketBp => Math.round((marketBp * 10000) / (10000 + (config.markupBp || 0)))

  function currentRate() {
    if (config.rateMode !== 'live') return { rateBp: config.rateBp, marketBp: config.rateBp, source: 'fixed', fetchedAt: null, stale: false }
    const row = db.prepare("SELECT * FROM fx_rates WHERE pair='USDT_CNY'").get()
    if (row && now() - row.fetched_at <= RATE_STALE) return { rateBp: apply(row.market_bp), marketBp: row.market_bp, source: JSON.parse(row.sources).map(s => s.name).join('+'), fetchedAt: row.fetched_at, stale: false }
    if (config.rateBp) return { rateBp: config.rateBp, marketBp: config.rateBp, source: 'fallback', fetchedAt: null, stale: true }
    return null
  }

  let refreshing = null, lastRateAttempt = -Infinity
  async function refreshRate(force = false) {
    if (config.rateMode !== 'live') return currentRate()
    const row = db.prepare("SELECT fetched_at FROM fx_rates WHERE pair='USDT_CNY'").get()
    if (!force && row && now() - row.fetched_at < RATE_REFRESH) return currentRate()
    if (refreshing) return refreshing
    if (!force && now() - lastRateAttempt < RATE_RETRY) return currentRate()
    lastRateAttempt = now()
    refreshing ||= (async () => {
      const get = async url => { const r = await fetchImpl(url, { headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(5000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json() }
      const quotes = []
      await Promise.all(Object.entries(rateSources).map(async ([name, source]) => {
        try { const value = await source(get, now); if (Number.isFinite(value) && value >= config.rateBounds[0] && value <= config.rateBounds[1]) quotes.push({ name, value: Math.round(value * 10000) / 10000 }) } catch {}
      }))
      if (!quotes.length) return currentRate()
      quotes.sort((a, b) => a.value - b.value)
      const mid = quotes.length % 2 ? quotes[(quotes.length - 1) / 2].value : (quotes[quotes.length / 2 - 1].value + quotes[quotes.length / 2].value) / 2
      db.prepare("INSERT INTO fx_rates VALUES ('USDT_CNY',?,?,?) ON CONFLICT(pair) DO UPDATE SET market_bp=excluded.market_bp,sources=excluded.sources,fetched_at=excluded.fetched_at")
        .run(Math.round(mid * 10000), JSON.stringify(quotes), now())
      return currentRate()
    })().finally(() => { refreshing = null })
    return refreshing
  }

  const orderRow = id => db.prepare('SELECT * FROM orders WHERE id=?').get(id)
  const publicRow = r => (r ? { id: r.id, network: r.network, label: config.networks[r.network]?.label || r.network, asset: config.networks[r.network]?.asset || 'USDT', address: r.address, amount: formatUsdt(r.amount_micro), amountMicro: r.amount_micro, rate: r.rate_bp / 10000, status: r.status, expiresAt: r.expires_at, paidAt: r.paid_at, mode: r.mode, confirmations: config.networks[r.network]?.confirmations ?? null } : null)

  function options() {
    const r = currentRate()
    return { mode, enabled: config.enabled, rate: r ? r.rateBp / 10000 : null, rateSource: r?.source || null, rateUpdatedAt: r?.fetchedAt || null, rateMode: config.rateMode, markupPercent: (config.markupBp || 0) / 100, networks: Object.values(config.networks || {}).map(n => ({ key: n.key, label: n.label, asset: n.asset || 'USDT', confirmations: n.confirmations })) }
  }

  function invoiceFor(orderId) {
    return publicRow(db.prepare("SELECT * FROM payment_invoices WHERE order_id=? AND mode=? ORDER BY CASE status WHEN 'paid' THEN 0 WHEN 'open' THEN 1 ELSE 2 END, created_at DESC LIMIT 1").get(orderId, mode))
  }

  const cursorOf = net => db.prepare('SELECT * FROM chain_cursors WHERE mode=? AND network=?').get(mode, net.key)

  function createInvoice(orderId, network) {
    if (!config.enabled) fail(403, 'PAYMENT_DISABLED', '付款尚未开放')
    const net = config.networks[network]
    if (!net) fail(400, 'NETWORK_UNAVAILABLE', '请选择可用的 USDT 网络')
    return transaction(db, () => {
      const o = orderRow(orderId)
      if (!o || o.status !== 'pending' || o.payment !== 'pending') fail(409, 'ORDER_NOT_PAYABLE', '订单当前不能付款，请刷新状态')
      if (Date.parse(o.expires_at) <= now()) fail(409, 'ORDER_EXPIRED', '订单已到期，请重新下单')
      const existing = db.prepare("SELECT * FROM payment_invoices WHERE order_id=? AND mode=? AND network=? AND status='open' AND expires_at>?").get(orderId, mode, network, now())
      if (existing) return publicRow(existing)
      if (mode === 'live') {
        const cursor = cursorOf(net)
        if (!cursor || Number(cursor.cursor) <= 0 || cursor.failures || now() - cursor.updated_at > WATCHER_MAX_AGE) {
          fail(503, 'CHAIN_NOT_READY', '该付款网络暂不可用，请稍后再试')
        }
      }
      if (db.prepare('SELECT COUNT(*) n FROM payment_invoices WHERE order_id=?').get(orderId).n >= 6) fail(409, 'TOO_MANY_INVOICES', '付款信息切换次数过多，请联系客服')
      db.prepare("UPDATE payment_invoices SET status='superseded' WHERE order_id=? AND status='open'").run(orderId)
      const rate = currentRate()
      if (!rate) fail(503, 'RATE_UNAVAILABLE', '实时汇率暂时不可用，请稍后重试')
      let snap = {}
      try { snap = JSON.parse(o.snapshot || '{}') } catch {}
      const base = Number.isSafeInteger(snap?.fixedUsdtMicro) && snap.fixedUsdtMicro > 0
        ? snap.fixedUsdtMicro
        : quoteMicro(o.amount, rate.rateBp)
      const busy = db.prepare("SELECT 1 FROM payment_invoices WHERE mode=? AND network=? AND amount_micro=? AND (status='open' OR created_at>?)")
      let amount = 0
      for (let i = 0; i < 40 && !amount; i++) {
        const candidate = base + randomInt(1, 1000) * 100
        if (!busy.get(mode, network, candidate, now() - MATCH_WINDOW)) amount = candidate
      }
      if (!amount) fail(503, 'PAYMENT_BUSY', '付款通道繁忙，请稍后重试或选择其他网络')
      const id = randomUUID(), expires = now() + config.invoiceMinutes * 60000
      db.prepare('INSERT INTO payment_invoices(id,order_id,mode,network,address,amount_micro,rate_bp,order_amount,created_at,expires_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(id, orderId, mode, network, net.address, amount, rate.rateBp, o.amount, now(), expires)
      const orderExpiry = new Date(expires + GRACE).toISOString()
      if (orderExpiry > o.expires_at) db.prepare('UPDATE orders SET expires_at=? WHERE id=?').run(orderExpiry, orderId)
      const tokenSymbol = net.asset || 'USDT'
      event(orderId, `已生成 ${tokenSymbol} 付款信息`, `${net.label} · ${formatUsdt(amount)} ${tokenSymbol}。请按精确金额转账，确认到账后自动派单。`)
      return publicRow(db.prepare('SELECT * FROM payment_invoices WHERE id=?').get(id))
    })
  }

  function findSuggestedInvoice(network, target, micro, refTime = now()) {
    const candidates = db.prepare(`
      SELECT i.*
      FROM payment_invoices i
      JOIN orders o ON o.id = i.order_id
      WHERE i.mode = ? AND i.network = ? AND i.address = ? AND o.payment != 'paid' AND i.created_at > ?
      ORDER BY CASE i.status WHEN 'open' THEN 0 ELSE 1 END, i.created_at DESC
      LIMIT 30
    `).all(mode, network, target, refTime - MATCH_WINDOW)
    if (!candidates.length) return null
    const tail = micro % 10000
    if (tail !== 0) {
      const fingerprintMatch = candidates.find(
        c => (c.amount_micro % 10000) === tail && Math.abs(c.amount_micro - micro) <= 2_000_000
      )
      if (fingerprintMatch) return fingerprintMatch
    }
    let best = null
    let bestDiff = Infinity
    for (const c of candidates) {
      const diff = Math.abs(c.amount_micro - micro)
      if (diff <= 1_500_000 && diff < bestDiff) {
        best = c
        bestDiff = diff
      }
    }
    return best
  }

  function notifyReview(payload) {
    if (!onReview) return
    queueMicrotask(() => {
      Promise.resolve(onReview(payload)).catch(() => {})
    })
  }

  function ingest({ network, txHash, index, from, to, value, decimals, blockAt }) {
    const net = config.networks[network]
    if (!net) return null
    const key = `${network}:${txHash}:${index}`
    let micro, exact
    const raw = BigInt(value)
    if (decimals >= 6) { const div = 10n ** BigInt(decimals - 6); micro = raw / div; exact = raw % div === 0n } else { micro = raw * 10n ** BigInt(6 - decimals); exact = true }
    if (micro <= 0n || micro > BigInt(Number.MAX_SAFE_INTEGER)) return null
    micro = Number(micro)
    const target = net.kind === 'evm' ? String(to).toLowerCase() : String(to)
    if (target !== net.address) return null
    return transaction(db, () => {
      if (db.prepare('SELECT key FROM chain_transfers WHERE key=?').get(key)) return 'known'
      const insert = (status, invoice, orderId, note = null) =>
        db.prepare('INSERT INTO chain_transfers(key,mode,network,tx_hash,from_address,to_address,amount_micro,exact,observed_at,status,invoice_id,order_id,note) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
          .run(key, mode, network, txHash, String(from).slice(0, 80), target, micro, exact ? 1 : 0, now(), status, invoice?.id || null, orderId || null, note)
      const paidAt = mode === 'mock' ? now() : blockAt
      const invoice = exact && Number.isSafeInteger(paidAt) && paidAt > 0 && paidAt <= now()
        ? db.prepare("SELECT * FROM payment_invoices WHERE mode=? AND network=? AND amount_micro=? AND address=? AND created_at>? AND created_at<=? ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, created_at DESC LIMIT 1")
            .get(mode, network, micro, target, now() - MATCH_WINDOW, paidAt)
        : null
      if (!invoice) {
        const suggested = findSuggestedInvoice(network, target, micro, Number.isSafeInteger(paidAt) && paidAt > 0 ? paidAt : now())
        const diffStr = suggested ? ((micro - suggested.amount_micro) / 1e6).toFixed(4) : ''
        const autoNote = suggested
          ? `疑似订单 ${suggested.order_id}（应付 ${formatUsdt(suggested.amount_micro)}，实到 ${formatUsdt(micro)}，差额 ${diffStr}）`
          : null
        insert('unmatched', suggested || null, null, autoNote)
        notifyReview({
          status: 'unmatched',
          network,
          label: net.label,
          asset: net.asset || 'USDT',
          amount: formatUsdt(micro),
          txHash,
          suggestedOrderId: suggested?.order_id || null,
          expectedAmount: suggested ? formatUsdt(suggested.amount_micro) : null,
        })
        return 'unmatched'
      }
      const o = orderRow(invoice.order_id)
      if (paidAt < invoice.expires_at && invoice.status !== 'paid' && o.status === 'pending' && o.payment === 'pending' && Date.parse(o.expires_at) > now()) {
        db.exec('SAVEPOINT usdt_credit')
        try {
          db.prepare("UPDATE payment_invoices SET status='paid',tx_key=?,paid_at=? WHERE id=?").run(key, now(), invoice.id)
          db.prepare("UPDATE payment_invoices SET status='superseded' WHERE order_id=? AND status='open'").run(o.id)
          insert('matched', invoice, o.id)
          onPaid(o.id, { channel: 'usdt:' + network, reference: txHash })
          db.exec('RELEASE usdt_credit')
          return 'matched'
        } catch {
          db.exec('ROLLBACK TO usdt_credit'); db.exec('RELEASE usdt_credit')
          insert('late', invoice, o.id, '自动入账未完成，等待人工核对')
          event(o.id, '收到转账，等待人工核对', '款项已登记，运营核对后处理，请勿重复付款。')
          notifyReview({ status: 'late', network, label: net.label, asset: net.asset || 'USDT', amount: formatUsdt(micro), txHash, suggestedOrderId: o.id })
          return 'late'
        }
      }
      if (o.payment === 'paid') {
        insert('duplicate', invoice, o.id, '订单已付款后再次收到转账')
        event(o.id, '检测到重复转账', '本订单已付款，新的转账等待人工核对退回。')
        notifyReview({ status: 'duplicate', network, label: net.label, asset: net.asset || 'USDT', amount: formatUsdt(micro), txHash, suggestedOrderId: o.id })
        return 'duplicate'
      }
      insert('late', invoice, o.id, '付款信息或订单已到期，等待人工核对')
      event(o.id, '转账已登记，等待人工核对', '付款信息或订单已到期，请保留交易凭证。')
      notifyReview({ status: 'late', network, label: net.label, asset: net.asset || 'USDT', amount: formatUsdt(micro), txHash, suggestedOrderId: o.id })
      return 'late'
    })
  }

  function simulate(orderId) {
    if (mode !== 'mock') fail(403, 'PAYMENT_MOCK_ONLY', '仅本地模拟环境可模拟到账')
    const inv = db.prepare("SELECT * FROM payment_invoices WHERE order_id=? AND mode='mock' AND status='open' ORDER BY created_at DESC LIMIT 1").get(orderId)
    if (!inv) fail(409, 'INVOICE_REQUIRED', '请先选择付款网络生成付款单')
    const net = config.networks[inv.network]
    const value = BigInt(inv.amount_micro) * 10n ** BigInt(Math.max(0, net.decimals - 6))
    const result = ingest({ network: inv.network, txHash: 'mock-' + randomUUID(), index: 0, from: 'mock-sender', to: net.address, value: value.toString(), decimals: net.decimals })
    if (result !== 'matched') fail(409, 'MOCK_NOT_MATCHED', '模拟到账未能自动入账，请查看订单记录')
    return result
  }

  function resolve(user, key, b) {
    if (!['bind', 'ignore'].includes(b.action)) fail(400, 'INVALID_REQUEST', '处理方式无效')
    const note = typeof b.note === 'string' ? b.note.trim().slice(0, 500) : ''
    if (!note) fail(400, 'NOTE_REQUIRED', '请填写核对说明')
    return transaction(db, () => {
      const t = db.prepare('SELECT * FROM chain_transfers WHERE key=? AND mode=?').get(key, mode)
      if (!t || !['unmatched', 'late', 'duplicate'].includes(t.status)) fail(409, 'TRANSFER_NOT_PENDING', '该转账已处理或不存在')
      if (b.action === 'ignore') {
        db.prepare("UPDATE chain_transfers SET status='ignored',note=?,resolved_by=?,resolved_at=? WHERE key=?").run(note, user.id, now(), key)
        audit(user, 'payment.transfer_ignore', key, note)
        return { ok: true }
      }
      if (t.status === 'duplicate') fail(409, 'DUPLICATE_TRANSFER', '重复转账只能标记为线下退回处理')
      const orderId = typeof b.orderId === 'string' ? b.orderId.trim() : ''
      const o = orderRow(orderId)
      if (!o) fail(404, 'ORDER_NOT_FOUND', '订单不存在')
      if (o.payment === 'paid') fail(409, 'ORDER_ALREADY_PAID', '订单已付款，不能重复入账')
      const locked = db.prepare('SELECT rate_bp FROM payment_invoices WHERE order_id=? ORDER BY created_at DESC LIMIT 1').get(o.id)?.rate_bp || currentRate()?.rateBp
      if (!locked) fail(503, 'RATE_UNAVAILABLE', '汇率暂不可用，无法核对金额')
      let snap = {}
      try { snap = JSON.parse(o.snapshot || '{}') } catch {}
      const requiredMicro = Number.isSafeInteger(snap?.fixedUsdtMicro) && snap.fixedUsdtMicro > 0
        ? snap.fixedUsdtMicro
        : quoteMicro(o.amount, locked)
      const adminFeeToleranceMicro = Math.max(1_500_000, Math.round(requiredMicro * 0.05))
      if (t.amount_micro + adminFeeToleranceMicro < requiredMicro) {
        fail(409, 'AMOUNT_TOO_LOW', `转账金额（${formatUsdt(t.amount_micro)}）显著低于订单应付金额（${formatUsdt(requiredMicro)}）`)
      }
      if (o.status !== 'pending') {
        db.prepare("UPDATE orders SET status='pending',payment='pending' WHERE id=?").run(o.id)
        event(o.id, '人工核对后恢复订单', '已核对链上转账，订单恢复并入账。')
      }
      db.prepare("UPDATE chain_transfers SET status='resolved',order_id=?,note=?,resolved_by=?,resolved_at=? WHERE key=?").run(o.id, note, user.id, now(), key)
      db.prepare("UPDATE payment_invoices SET status='paid',tx_key=?,paid_at=? WHERE order_id=? AND network=? AND status='open'").run(key, now(), o.id, t.network)
      db.prepare("UPDATE payment_invoices SET status='superseded' WHERE order_id=? AND status='open'").run(o.id)
      onPaid(o.id, { channel: 'usdt:' + t.network, reference: t.tx_hash, manual: true })
      audit(user, 'payment.transfer_bind', key, o.id + ' ' + note)
      return { ok: true }
    })
  }

  function adminList() {
    const invoices = db.prepare('SELECT i.*,o.status AS order_status,o.payment AS order_payment FROM payment_invoices i JOIN orders o ON o.id=i.order_id WHERE i.mode=? ORDER BY i.created_at DESC LIMIT 100').all(mode)
      .map(r => ({ ...publicRow(r), orderId: r.order_id, orderAmount: r.order_amount, createdAt: r.created_at, orderStatus: r.order_status, orderPayment: r.order_payment }))
    const transfers = db.prepare('SELECT * FROM chain_transfers WHERE mode=? ORDER BY observed_at DESC LIMIT 100').all(mode)
      .map(t => {
        let suggestedOrderId = t.order_id || null
        if (!suggestedOrderId && t.status === 'unmatched') {
          const fromInv = t.invoice_id ? db.prepare('SELECT order_id FROM payment_invoices WHERE id=?').get(t.invoice_id)?.order_id : null
          suggestedOrderId = fromInv || findSuggestedInvoice(t.network, t.to_address, t.amount_micro, t.observed_at)?.order_id || null
        }
        return {
          key: t.key,
          network: t.network,
          asset: config.networks[t.network]?.asset || 'USDT',
          txHash: t.tx_hash,
          from: t.from_address,
          amount: formatUsdt(t.amount_micro),
          exact: !!t.exact,
          status: t.status,
          orderId: t.order_id,
          suggestedOrderId,
          note: t.note,
          observedAt: t.observed_at,
        }
      })
    const cursors = db.prepare('SELECT network,cursor,failures,last_error,updated_at FROM chain_cursors WHERE mode=?').all(mode)
    const fx = db.prepare("SELECT * FROM fx_rates WHERE pair='USDT_CNY'").get()
    return { ...options(), marketRate: fx ? fx.market_bp / 10000 : null, rateQuotes: fx ? JSON.parse(fx.sources) : [], rateStale: !!currentRate()?.stale, invoices, transfers, cursors, pending: transfers.filter(t => ['unmatched', 'late', 'duplicate'].includes(t.status)).length }
  }

  async function json(url, init = {}) {
    const response = await fetchImpl(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(15000) })
    if (!response.ok) throw Object.assign(new Error('chain endpoint HTTP ' + response.status), { code: response.status === 429 ? 'CHAIN_RATE_LIMITED' : 'CHAIN_HTTP_ERROR' })
    const text = await response.text()
    if (text.length > 2_000_000) throw Object.assign(new Error('chain response too large'), { code: 'CHAIN_RESPONSE_INVALID' })
    try { return JSON.parse(text) } catch { throw Object.assign(new Error('chain response invalid'), { code: 'CHAIN_RESPONSE_INVALID' }) }
  }
  async function rpc(net, method, params) {
    const result = await json(net.endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
    if (result?.error || !('result' in (result || {}))) throw Object.assign(new Error('rpc error'), { code: 'CHAIN_RPC_ERROR' })
    return result.result
  }
  const saveCursor = (net, cursor) => db.prepare('INSERT INTO chain_cursors(mode,network,cursor,failures,next_at,last_error,updated_at) VALUES (?,?,?,0,0,NULL,?) ON CONFLICT(mode,network) DO UPDATE SET cursor=excluded.cursor,failures=0,last_error=NULL,updated_at=excluded.updated_at').run(mode, net.key, String(cursor), now())
  const relevant = net => !!db.prepare("SELECT 1 FROM payment_invoices WHERE mode=? AND network=? AND (status='open' OR expires_at>?) LIMIT 1").get(mode, net.key, now() - 24 * HOUR)

  async function scanEvm(net, active) {
    const chain = quantity(await rpc(net, 'eth_chainId', []))
    if (chain !== CHAIN_IDS[net.key]) throw Object.assign(new Error('unexpected chain'), { code: 'CHAIN_ID_MISMATCH' })
    const head = quantity(await rpc(net, 'eth_blockNumber', []))
    if (!Number.isSafeInteger(head) || head <= 0) throw Object.assign(new Error('bad head'), { code: 'CHAIN_RESPONSE_INVALID' })
    const safe = head - net.confirmations
    const stored = cursorOf(net)
    if (!active) { saveCursor(net, Math.max(Number(stored?.cursor || 0), safe)); return }
    if (!stored || Number(stored.cursor) <= 0) throw Object.assign(new Error('missing invoice checkpoint'), { code: 'CHAIN_CURSOR_MISSING' })
    let from = Number(stored.cursor) + 1
    if (from > safe) { saveCursor(net, from - 1); return }
    const topicTo = '0x' + net.address.slice(2).padStart(64, '0')
    for (let chunk = 0; chunk < (net.maxRange < 1000 ? 10 : 5) && from <= safe; chunk++) {
      const to = Math.min(from + (net.maxRange || 1000) - 1, safe)
      const logs = await rpc(net, 'eth_getLogs', [{ fromBlock: '0x' + from.toString(16), toBlock: '0x' + to.toString(16), address: net.contract, topics: [TRANSFER_TOPIC, null, topicTo] }])
      if (!Array.isArray(logs)) throw Object.assign(new Error('bad logs'), { code: 'CHAIN_RESPONSE_INVALID' })
      const blocks = new Map()
      for (const log of logs) {
        if (log.removed || String(log.address).toLowerCase() !== net.contract || log.topics?.[0] !== TRANSFER_TOPIC || log.topics?.[2]?.toLowerCase() !== topicTo || !/^0x[0-9a-fA-F]{64}$/.test(log.topics?.[1] || '') || !/^0x[0-9a-fA-F]{64}$/.test(log.transactionHash || '') || !/^0x[0-9a-fA-F]{64}$/.test(log.data || '')) continue
        const height = quantity(log.blockNumber), index = quantity(log.logIndex)
        if (!Number.isSafeInteger(height) || height < from || height > to || !Number.isSafeInteger(index)) throw Object.assign(new Error('bad log coordinates'), { code: 'CHAIN_RESPONSE_INVALID' })
        if (!blocks.has(height)) blocks.set(height, await rpc(net, 'eth_getBlockByNumber', [log.blockNumber, false]))
        const block = blocks.get(height), blockAt = quantity(block?.timestamp) * 1000
        if (!/^0x[0-9a-fA-F]{64}$/.test(log.blockHash || '') || block?.hash !== log.blockHash || !Number.isSafeInteger(blockAt) || blockAt > now()) throw Object.assign(new Error('log block could not be confirmed'), { code: 'CHAIN_BLOCK_UNCONFIRMED' })
        ingest({ network: net.key, txHash: log.transactionHash.toLowerCase(), index, from: '0x' + log.topics[1].slice(26), to: net.address, value: BigInt(log.data).toString(), decimals: net.decimals, blockAt })
      }
      saveCursor(net, to)
      from = to + 1
    }
  }

  async function scanTron(net, active) {
    const stored = cursorOf(net)
    if (active && (!stored || Number(stored.cursor) <= 0)) throw Object.assign(new Error('missing invoice checkpoint'), { code: 'CHAIN_CURSOR_MISSING' })
    let cursor = Number(stored?.cursor || now() - 60000), fingerprint = ''
    const headers = net.endpoint.includes('trongrid.io') && config.tronApiKey ? { 'TRON-PRO-API-KEY': config.tronApiKey } : {}
    for (let page = 0; page < 5; page++) {
      const url = new URL(`/v1/accounts/${net.address}/transactions/trc20`, net.endpoint)
      for (const [k, v] of Object.entries({ only_to: 'true', only_confirmed: 'true', limit: '200', contract_address: net.contract, min_timestamp: String(Math.max(0, cursor - 60000)), order_by: 'block_timestamp,asc', ...(fingerprint ? { fingerprint } : {}) })) url.searchParams.set(k, v)
      const result = await json(url, { headers })
      if (!result || result.success === false || !Array.isArray(result.data)) throw Object.assign(new Error('bad tron list'), { code: 'CHAIN_RESPONSE_INVALID' })
      if (!active) { saveCursor(net, Math.max(cursor, now() - 60000)); return }
      let latest = cursor
      for (const t of result.data) {
        if (t.type !== 'Transfer' || t.token_info?.address !== net.contract || !/^[0-9a-fA-F]{64}$/.test(t.transaction_id || '') || !/^\d+$/.test(String(t.value))) continue
        if (!Number.isSafeInteger(t.block_timestamp) || t.block_timestamp <= 0 || t.block_timestamp > now() || Number(t.token_info.decimals ?? net.decimals) !== net.decimals) throw Object.assign(new Error('invalid TRON transfer evidence'), { code: 'CHAIN_RESPONSE_INVALID' })
        ingest({ network: net.key, txHash: t.transaction_id.toLowerCase(), index: 0, from: t.from, to: t.to, value: String(t.value), decimals: net.decimals, blockAt: t.block_timestamp })
        if (Number.isSafeInteger(t.block_timestamp)) latest = Math.max(latest, t.block_timestamp)
      }
      cursor = result.data.length ? latest : Math.max(cursor, now() - 3 * 60000)
      saveCursor(net, cursor)
      fingerprint = result.meta?.fingerprint || ''
      if (!fingerprint || result.data.length < 200) break
    }
  }

  let running = false
  async function tick() {
    if (mode === 'disabled' || running) return
    running = true
    try {
      db.prepare("UPDATE payment_invoices SET status='expired' WHERE status='open' AND expires_at<=?").run(now())
      await refreshRate().catch(() => {})
      if (mode !== 'live') return
      for (const net of Object.values(config.networks)) {
        const c = cursorOf(net)
        if (c && c.next_at > now()) continue
        try {
          await (net.kind === 'tron' ? scanTron : scanEvm)(net, relevant(net))
          resolveAlert(db, 'chain:' + mode + ':' + net.key, now())
        } catch (error) {
          const code = /^[A-Z_]{1,40}$/.test(error.code || '') ? error.code : 'CHAIN_UNAVAILABLE'
          const failures = (c?.failures || 0) + 1
          if (failures >= 3) {
            raiseAlert(db, 'chain:' + mode + ':' + net.key, code, net.key, now())
          }
          db.prepare('INSERT INTO chain_cursors(mode,network,cursor,failures,next_at,last_error,updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(mode,network) DO UPDATE SET failures=excluded.failures,next_at=excluded.next_at,last_error=excluded.last_error,updated_at=excluded.updated_at')
            .run(mode, net.key, c?.cursor || '0', failures, now() + Math.min(300000, 5000 * 2 ** Math.min(failures, 6)), code, now())
        }
      }
    } finally { running = false }
  }

  return { options, invoiceFor, createInvoice, ingest, simulate, resolve, adminList, tick, refreshRate, currentRate, config }
}
