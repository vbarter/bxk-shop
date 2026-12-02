import { transaction } from './database.mjs'
import { isRefundAddress } from './refund-receipts.mjs'

const fail = (status, message) => { throw Object.assign(new Error(message), { status }) }
const fields = (b, allowed) => { if (!b || Object.keys(b).some(k => !allowed.includes(k))) fail(400, '提交了不支持的字段') }
const text = (s, max) => (typeof s === 'string' && s.trim().length >= 4 && s.length <= max ? s.trim() : null)

export function createManualRefunds(db, { refunds, verifyReceipt, enabled = false, audit, now = Date.now } = {}) {
  function context(id) {
    const refund = db.prepare('SELECT * FROM refunds WHERE id=?').get(id)
    if (!refund) fail(404, '退款申请不存在')
    const order = db.prepare('SELECT * FROM orders WHERE id=?').get(refund.order_id)
    const payment = db.prepare('SELECT * FROM payments WHERE order_id=?').get(refund.order_id)
    if (!payment?.channel.startsWith('usdt:')) fail(409, '人工链上退款仅用于已核实的 USDT 原付款')
    const incoming = db.prepare("SELECT * FROM chain_transfers WHERE order_id=? AND network=? AND mode='live' AND status IN ('matched','resolved') ORDER BY observed_at LIMIT 1")
      .get(refund.order_id, payment.channel.slice(5))
    if (!incoming || !incoming.exact) fail(409, '原链上付款尚未核清，不能建立退款计划')
    return { refund, order, payment, incoming }
  }

  function inspect(id) {
    return db.prepare('SELECT refund_id AS refundId,network,address,amount_micro AS amountMicro,note,address_confirmation AS addressConfirmation,tx_hash AS txHash,status,created_at AS createdAt,updated_at AS updatedAt FROM manual_refund_records WHERE refund_id=?').get(id) || null
  }

  function plan(user, id, b) {
    fields(b, ['address', 'note', 'addressConfirmation'])
    const address = text(b.address, 100), note = text(b.note, 500), confirmation = text(b.addressConfirmation, 500)
    if (!address || !note || !confirmation) fail(400, '请填写收款地址、处理说明及客户确认地址的核验记录')
    return transaction(db, () => {
      const { refund, order, payment, incoming } = context(id)
      const previous = inspect(id)
      if (previous) {
        if (previous.address !== address || previous.note !== note || previous.addressConfirmation !== confirmation) fail(409, '退款计划已锁定，不能替换地址或说明')
        return previous
      }
      if (refund.status !== 'approved') fail(409, '请先审核通过退款申请')
      const blocked = refunds.inspect(id).blockReason
      if (blocked) fail(409, blocked)
      if (!isRefundAddress(incoming.network, address)) fail(400, '收款地址与原付款网络不匹配')
      if (address.toLowerCase() === incoming.to_address.toLowerCase()) fail(400, '退款地址不能填写本站原收款地址')
      const prior = db.prepare("SELECT COALESCE(SUM(m.amount_micro),0) micro,COALESCE(SUM(r.amount),0) cents FROM manual_refund_records m JOIN refunds r ON r.id=m.refund_id WHERE r.order_id=? AND m.status='verified'").get(order.id)
      const remaining = order.amount - prior.cents
      const micro = refund.amount === remaining ? incoming.amount_micro - prior.micro : Number((BigInt(incoming.amount_micro) * BigInt(refund.amount)) / BigInt(order.amount))
      if (!Number.isSafeInteger(micro) || micro <= 0 || micro > incoming.amount_micro - prior.micro) fail(409, '链上退款金额无法与原付款对应')
      db.prepare('INSERT INTO manual_refund_records(refund_id,payment_id,network,address,amount_micro,note,address_confirmation,actor,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(id, payment.id, incoming.network, address, micro, note, confirmation, user.id, now(), now())
      audit(user, 'refund.manual_plan', id)
      return inspect(id)
    })
  }

  async function verify(user, id, b) {
    fields(b, ['txHash'])
    if (!enabled) fail(409, '真实退款核验尚未开放；本操作不会发送资金')
    const row = inspect(id)
    if (!row) fail(409, '请先建立并核对退款计划')
    const hash = typeof b.txHash === 'string' ? b.txHash.toLowerCase() : ''
    if (!(row.network === 'trc20' ? /^[0-9a-f]{64}$/ : /^0x[0-9a-f]{64}$/).test(hash)) fail(400, '交易哈希格式不正确')
    if (row.txHash && row.txHash !== hash) fail(409, '原退款交易已锁定，不能换另一笔交易覆盖')
    if (row.status === 'verified') return refunds.inspect(id)
    const blocked = refunds.inspect(id).blockReason
    if (blocked) fail(409, blocked)
    db.prepare("UPDATE manual_refund_records SET status='pending',tx_hash=?,updated_at=? WHERE refund_id=? AND (tx_hash IS NULL OR tx_hash=?)")
      .run(hash, now(), id, hash)
    const proof = await verifyReceipt({ ...row, txHash: hash })
    if (!proof?.verified || typeof proof.reference !== 'string') fail(409, '尚未核实匹配的已确认退款转账，请继续查询原交易')
    return transaction(db, () => {
      const fresh = inspect(id)
      if (fresh.status === 'verified') return refunds.inspect(id)
      const { refund } = context(id)
      if (refund.status !== 'approved' || fresh.txHash !== hash) fail(409, '退款状态已变化，请核对原记录')
      const current = refunds.inspect(id)
      if (current.blockReason) fail(409, current.blockReason)
      if (db.prepare('SELECT refund_id FROM manual_refund_records WHERE proof_reference=? AND refund_id!=?').get(proof.reference, id)) fail(409, '同一笔链上转账不能用于两次退款')
      db.prepare("UPDATE manual_refund_records SET status='verified',proof_reference=?,receipt_json=?,updated_at=? WHERE refund_id=?")
        .run(proof.reference, JSON.stringify({ block: proof.block, confirmedAt: now() }), now(), id)
      refunds.finishManual(user, id)
      audit(user, 'refund.manual_verified', id, proof.reference)
      return refunds.inspect(id)
    })
  }

  return { plan, verify, inspect, enabled }
}
