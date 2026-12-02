export const openRefund = db => id => db.prepare("SELECT * FROM refunds WHERE order_id=? AND status IN ('requested','approved')").get(id)

export function refundedAmount(db, id) {
  return db.prepare(`
    SELECT COALESCE(SUM(amount), 0) n FROM (
      SELECT e.amount FROM refund_executions e JOIN refunds r ON r.id = e.refund_id WHERE r.order_id = ?
      UNION ALL
      SELECT r.amount FROM manual_refund_records m JOIN refunds r ON r.id = m.refund_id WHERE r.order_id = ? AND m.status = 'verified'
    )
  `).get(id, id).n
}

export function deliveryHold(db, id) {
  if (openRefund(db)(id)) return '本订单正在核对退款，暂不能发起新的交付操作。'
  if (db.prepare("SELECT id FROM refunds WHERE order_id=? AND status='succeeded' AND delivery_action='stop'").get(id)) {
    return '本订单已按退款核准结果停止继续交付。'
  }
  return null
}

export function earningBalance(db, id) {
  const sale = db.prepare('SELECT * FROM shop_orders WHERE order_id=?').get(id)
  if (!sale) return null
  const entries = db.prepare('SELECT kind,amount FROM shop_ledger WHERE order_id=?').all(id)
  const basis = entries.some(e => e.kind === 'payout') ? 'payout' : entries.some(e => e.kind === 'settlement') ? 'settlement' : 'accrual'
  const base = entries.find(e => e.kind === basis)?.amount ?? (sale.retail - sale.supply)
  const deductions = db.prepare('SELECT COALESCE(SUM(amount),0) n FROM shop_refund_adjustments WHERE order_id=? AND basis=?').get(id, basis).n
  return { shopId: sale.shop_id, basis, base, available: Math.max(0, base - deductions), deductions }
}

export function refundSummary(db, order) {
  const refunded = refundedAmount(db, order.id)
  const pending = openRefund(db)(order.id)
  const reserved = pending ? (pending.status === 'approved' ? pending.amount : pending.requested_amount) : 0
  const paid = order.payment === 'paid' ? order.amount : 0
  return {
    refunded,
    reserved,
    remaining: Math.max(0, paid - refunded),
    available: Math.max(0, paid - refunded - reserved),
    pending: pending?.status || null,
    deliveryHold: deliveryHold(db, order.id),
    canRequest: paid > refunded && !pending,
  }
}
