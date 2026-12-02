import { randomUUID } from 'node:crypto'
import { transaction } from './database.mjs'
import { earningBalance, openRefund, refundedAmount, refundSummary } from './refund-state.mjs'

const fail = (status, message) => { throw Object.assign(new Error(message), { status }) }
const str = (value, label, max = 1000) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max) fail(400, `请正确填写${label}`)
  return value.trim()
}
const fields = (b, allowed) => {
  if (!b || typeof b !== 'object' || Object.keys(b).some(k => !allowed.includes(k))) fail(400, '提交了不支持的字段')
}
const positive = value => Number.isSafeInteger(value) && value > 0
const stamp = () => new Date().toISOString()

export function createRefunds(db, { audit, event, testMode, fulfillment, now = Date.now, manualReceiptEnabled = false }) {
  const get = id => db.prepare('SELECT * FROM refunds WHERE id=?').get(id)

  function payment(order) {
    const p = db.prepare('SELECT * FROM payments WHERE order_id=?').get(order.id)
    if (order.payment !== 'paid' || !p || p.amount !== order.amount) fail(409, '付款记录尚未核实，暂不能申请或执行退款')
    return p
  }

  function reviewBlock(order) {
    const supBlock = fulfillment?.refundBlockReason(order.id)
    if (supBlock) return supBlock
    if (!db.prepare('SELECT 1 FROM supplier_orders WHERE order_id=?').get(order.id) && ['processing', 'needs_info'].includes(order.fulfillment)) {
      return '人工任务仍在处理中，请先记录交付结果或标记异常。'
    }
    const pendingWd = db.prepare(`
      SELECT w.id
      FROM shop_withdrawal_items wi
      JOIN shop_withdrawals w ON w.id = wi.withdrawal_id
      WHERE wi.order_id = ? AND w.status = 'pending'
    `).get(order.id)
    if (pendingWd) {
      return `本订单代理差价正处于待打款提现单（${pendingWd.id}）中，请先前往「分店管理」驳回该提现单后再核准退款冲减。`
    }
    return null
  }

  function dto(row, admin = false) {
    const execution =
      db.prepare('SELECT reference,channel,created_at FROM refund_executions WHERE refund_id=?').get(row.id) ||
      db.prepare("SELECT tx_hash AS reference,'manual-usdt' AS channel,strftime('%Y-%m-%dT%H:%M:%fZ',updated_at/1000,'unixepoch') AS created_at FROM manual_refund_records WHERE refund_id=? AND status='verified'").get(row.id)
    const result = {
      id: row.id,
      orderId: row.order_id,
      requestedAmount: row.requested_amount,
      reason: row.reason,
      status: row.status,
      amount: row.amount,
      reviewNote: row.review_note,
      deliveryAction: row.delivery_action,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      execution: execution ? { reference: execution.reference, mode: execution.channel, at: execution.created_at } : null,
    }
    if (admin) {
      const order = db.prepare('SELECT * FROM orders WHERE id=?').get(row.order_id)
      const balance = earningBalance(db, order.id)
      const block = reviewBlock(order)
      result.order = { id: order.id, amount: order.amount, payment: order.payment, fulfillment: order.fulfillment, snapshot: JSON.parse(order.snapshot) }
      result.customer = db.prepare('SELECT name,email FROM users WHERE id=?').get(order.user_id)
      result.remaining = order.amount - refundedAmount(db, order.id)
      result.agentDeduction = row.agent_deduction
      result.agentAvailable = balance?.available ?? 0
      result.canReview = row.status === 'requested' && !block
      result.canExecute = row.status === 'approved' && !block
      result.blockReason = block
      result.manualPayout = db.prepare('SELECT network,address,amount_micro AS amountMicro,tx_hash AS txHash,status,note FROM manual_refund_records WHERE refund_id=?').get(row.id) || null
      result.paymentChannel = db.prepare('SELECT channel FROM payments WHERE order_id=?').get(order.id)?.channel || null
      result.originalPayerAddress = result.paymentChannel?.startsWith('usdt:')
        ? (db.prepare("SELECT from_address FROM chain_transfers WHERE order_id=? AND network=? AND status IN ('matched','resolved') ORDER BY observed_at LIMIT 1").get(order.id, result.paymentChannel.slice(5))?.from_address || null)
        : null
      result.manualReceiptEnabled = manualReceiptEnabled
    }
    return result
  }

  function forOrder(id) {
    return db.prepare('SELECT * FROM refunds WHERE order_id=? ORDER BY created_at,id').all(id).map(r => dto(r))
  }

  function request(user, order, b, key) {
    fields(b, ['amount', 'reason'])
    const reason = str(b.reason, '退款原因')
    const idempotency = str(key, '请求标识', 100)
    if (!positive(b.amount)) fail(400, '退款申请金额须为正整数人民币分')
    const content = JSON.stringify({ amount: b.amount, reason })
    return transaction(db, () => {
      const old = db.prepare('SELECT * FROM refunds WHERE user_id=? AND idempotency_key=?').get(user.id, idempotency)
      if (old) {
        if (old.order_id !== order.id || old.request !== content) fail(409, '退款申请内容已变化，请重新提交')
        return dto(old)
      }
      payment(order)
      if (openRefund(db)(order.id)) fail(409, '本订单已有处理中退款，请先查看原申请')
      if (b.amount > order.amount - refundedAmount(db, order.id)) fail(409, '申请金额超过本订单尚未退还的金额')
      const id = randomUUID()
      const time = stamp()
      db.prepare('INSERT INTO refunds(id,order_id,user_id,idempotency_key,request,requested_amount,reason,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(id, order.id, user.id, idempotency, content, b.amount, reason, time, time)
      event(order.id, '退款申请已提交', '等待运营人工审核；审核期间暂停新的派单交付。')
      audit(user, 'refund.request', id)
      return dto(get(id))
    })
  }

  function cancel(user, order, id, b) {
    fields(b, [])
    return transaction(db, () => {
      const row = get(id)
      if (!row || row.order_id !== order.id || row.user_id !== user.id) fail(404, '退款申请不存在')
      if (row.status === 'canceled') return dto(row)
      if (row.status !== 'requested') fail(409, '审核后的退款不能自行撤回，请联系订单售后')
      db.prepare("UPDATE refunds SET status='canceled',updated_at=? WHERE id=?").run(stamp(), id)
      event(order.id, '退款申请已撤回', '原订单可继续按流程交付。')
      audit(user, 'refund.cancel', id)
      return dto(get(id))
    })
  }

  function review(user, id, b) {
    fields(b, ['decision', 'amount', 'note', 'deliveryAction', 'agentDeduction'])
    if (!['approved', 'rejected'].includes(b.decision)) fail(400, '请选择通过或拒绝退款')
    const note = str(b.note, '审核说明', 500)
    const content = JSON.stringify({ decision: b.decision, amount: b.amount, note, deliveryAction: b.deliveryAction, agentDeduction: b.agentDeduction })
    return transaction(db, () => {
      const row = get(id)
      if (!row) fail(404, '退款申请不存在')
      if (row.status !== 'requested') {
        if (row.review_json === content) return dto(row, true)
        fail(409, '退款已处理，不能覆盖原审核')
      }
      const order = db.prepare('SELECT * FROM orders WHERE id=?').get(row.order_id)
      payment(order)
      let amount = null, delivery = null, adjustment = 0
      if (b.decision === 'approved') {
        const block = reviewBlock(order)
        if (block) fail(409, block)
        const remaining = order.amount - refundedAmount(db, order.id)
        const balance = earningBalance(db, order.id)
        if (!positive(b.amount) || b.amount > row.requested_amount || b.amount > remaining) fail(400, '核准金额不能超过申请金额或尚未退款金额')
        if (!['stop', 'continue'].includes(b.deliveryAction)) fail(400, '请明确退款后的交付处理方式')
        if (b.amount === remaining && b.deliveryAction !== 'stop') fail(400, '全额退款须停止继续交付')
        if (!Number.isSafeInteger(b.agentDeduction) || b.agentDeduction < 0 || b.agentDeduction > (balance?.available ?? 0)) {
          fail(400, '代理收益冲减须为有效人民币分，不能超过当前可冲减金额')
        }
        if (b.amount === remaining && b.agentDeduction !== (balance?.available ?? 0)) {
          fail(400, '全额退款须冲减本单尚未冲减的代理收益')
        }
        amount = b.amount
        delivery = b.deliveryAction
        adjustment = b.agentDeduction
      }
      db.prepare('UPDATE refunds SET status=?,amount=?,review_note=?,review_json=?,reviewer=?,delivery_action=?,agent_deduction=?,updated_at=? WHERE id=?')
        .run(b.decision, amount, note, content, user.id, delivery, adjustment, stamp(), id)
      event(order.id, b.decision === 'approved' ? '退款审核通过，等待执行' : '退款申请未通过', note)
      audit(user, 'refund.' + b.decision, id, JSON.stringify({ amount, adjustment, delivery }))
      return dto(get(id), true)
    })
  }

  function execute(user, id, b) {
    fields(b, ['reference', 'confirm'])
    if (!testMode) fail(409, '真实环境请使用链上退款凭证核验')
    if (b.confirm !== true) fail(400, '请明确确认模拟退款')
    const reference = str(b.reference, '模拟退款凭据', 100)
    return transaction(db, () => {
      const row = get(id)
      if (!row) fail(404, '退款申请不存在')
      const previous = db.prepare('SELECT reference FROM refund_executions WHERE refund_id=?').get(id)
      if (previous) {
        if (previous.reference !== reference) fail(409, '本申请已执行，不能替换退款凭据')
        return dto(row, true)
      }
      if (row.status !== 'approved') fail(409, '请先核准退款申请')
      const order = db.prepare('SELECT * FROM orders WHERE id=?').get(row.order_id)
      const p = payment(order)
      const block = reviewBlock(order)
      if (p.channel !== 'simulator' && !db.prepare("SELECT 1 FROM payment_invoices WHERE order_id=? AND mode='mock'").get(order.id)) {
        fail(409, '模拟退款仅能处理模拟付款订单')
      }
      if (block) fail(409, block)
      if (row.amount > order.amount - refundedAmount(db, order.id)) fail(409, '剩余可退款金额已变化')
      if (db.prepare('SELECT refund_id FROM refund_executions WHERE reference=?').get(reference)) fail(409, '此退款凭据已用于另一笔退款')
      const balance = earningBalance(db, order.id)
      if (row.agent_deduction > (balance?.available ?? 0)) fail(409, '代理收益已变化，请核对原账目')
      const time = stamp()
      db.prepare("INSERT INTO refund_executions VALUES (?,?,?,'simulator',?,?,?)").run(id, p.id, row.amount, reference, user.id, time)
      db.prepare("UPDATE refunds SET status='succeeded',updated_at=? WHERE id=?").run(time, id)
      if (balance && row.agent_deduction > 0) {
        db.prepare('INSERT INTO shop_refund_adjustments VALUES (?,?,?,?,?,?,?,?)')
          .run(id, balance.shopId, order.id, row.agent_deduction, balance.basis, '模拟退款对应的代理收益冲减', user.id, time)
      }
      event(order.id, '模拟退款已完成', `已记录退款 ¥${(row.amount / 100).toFixed(2)}（测试环境模拟）。`)
      audit(user, 'refund.execute_simulator', id, JSON.stringify({ amount: row.amount, reference }))
      return dto(get(id), true)
    })
  }

  function list(query = {}) {
    const { status = 'all', q = '', page: rawPage = '1', pageSize: rawSize = '20' } = query
    if (
      Object.keys(query).some(k => !['status', 'q', 'page', 'pageSize'].includes(k)) ||
      !['all', 'requested', 'approved', 'rejected', 'canceled', 'succeeded'].includes(status) ||
      typeof q !== 'string' ||
      q.length > 100 ||
      !/^\d{1,7}$/.test(rawPage) ||
      Number(rawPage) < 1 ||
      !['10', '20', '50'].includes(rawSize)
    ) fail(400, '退款筛选条件无效')

    const where = [], args = []
    if (status !== 'all') { where.push('status=?'); args.push(status) }
    if (q.trim()) { where.push('(instr(lower(id),lower(?))>0 OR instr(lower(order_id),lower(?))>0)'); args.push(q.trim(), q.trim()) }
    const filter = where.length ? ' WHERE ' + where.join(' AND ') : ''
    const total = db.prepare('SELECT COUNT(*) n FROM refunds' + filter).get(...args).n
    const pageSize = Number(rawSize)
    const page = Math.min(Number(rawPage), Math.max(1, Math.ceil(total / pageSize)))
    return {
      items: db.prepare('SELECT * FROM refunds' + filter + ' ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?').all(...args, pageSize, (page - 1) * pageSize).map(r => dto(r, true)),
      total,
      page,
      pageSize,
    }
  }

  function finance() {
    const paid = db.prepare('SELECT COALESCE(SUM(amount),0) amount,COUNT(*) count FROM payments').get()
    const refunded = db.prepare('SELECT COALESCE(SUM(amount),0) amount,COUNT(*) count FROM refund_executions').get()
    const manual = db.prepare("SELECT COALESCE(SUM(r.amount),0) amount,COUNT(*) count FROM manual_refund_records m JOIN refunds r ON r.id=m.refund_id WHERE m.status='verified'").get()
    const pending = db.prepare("SELECT COUNT(*) n FROM refunds WHERE status IN ('requested','approved')").get().n
    const real = db.prepare("SELECT COUNT(*) n FROM payments WHERE channel!='simulator'").get().n
    return {
      received: paid.amount,
      paymentCount: paid.count,
      refunded: refunded.amount + manual.amount,
      refundCount: refunded.count + manual.count,
      netReceived: paid.amount - refunded.amount - manual.amount,
      pending,
      mode: real ? 'mixed' : 'simulator',
    }
  }

  function finishManual(user, id) {
    const row = get(id)
    const record = db.prepare("SELECT * FROM manual_refund_records WHERE refund_id=? AND status='verified'").get(id)
    if (!row || row.status !== 'approved' || !record) fail(409, '实际退款凭证尚未完成链上核验')
    const balance = earningBalance(db, row.order_id)
    if (row.agent_deduction > (balance?.available ?? 0)) fail(409, '代理收益已变化，请先核对')
    db.prepare("UPDATE refunds SET status='succeeded',updated_at=? WHERE id=?").run(stamp(), id)
    if (balance && row.agent_deduction > 0) {
      db.prepare('INSERT INTO shop_refund_adjustments VALUES (?,?,?,?,?,?,?,?)')
        .run(id, balance.shopId, row.order_id, row.agent_deduction, balance.basis, '人工链上退款对应的代理收益冲减', user.id, stamp())
    }
    event(row.order_id, '退款已完成链上核验', '已核实原退款计划对应的链上转账，凭证已留档。')
  }

  function recover(user, shopId, id, b) {
    fields(b, ['reference', 'confirm'])
    if (b.confirm !== true) fail(409, '请确认已收到代理返还的冲减款项')
    const reference = str(b.reference, '追回转账凭据', 100)
    return transaction(db, () => {
      const adjustment = db.prepare("SELECT * FROM shop_refund_adjustments WHERE refund_id=? AND shop_id=? AND basis='payout'").get(id, shopId)
      if (!adjustment) fail(404, '待追回记录不存在')
      const old = db.prepare('SELECT reference FROM shop_refund_recoveries WHERE refund_id=?').get(id)
      if (old) {
        if (old.reference !== reference) fail(409, '已存在其他追回凭据')
        return { ok: true }
      }
      if (db.prepare('SELECT refund_id FROM shop_refund_recoveries WHERE reference=?').get(reference)) fail(409, '此凭据已用于另一笔追回')
      db.prepare('INSERT INTO shop_refund_recoveries VALUES (?,?,?,?)').run(id, reference, user.id, stamp())
      audit(user, 'refund.agent_recovery', id, reference)
      return { ok: true }
    })
  }

  function inspect(id) {
    const row = get(id)
    if (!row) fail(404, '退款申请不存在')
    return dto(row, true)
  }

  return { forOrder, summary: order => refundSummary(db, order), request, cancel, review, execute, finishManual, list, finance, recover, inspect }
}
