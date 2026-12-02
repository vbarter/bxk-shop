// Display guidance only: never mutates payment, fulfillment, or upstream state.
export function orderProgress(order) {
  const value = (key, label, hint, tone = 'info') => ({ key, label, hint, tone })
  if (order.status === 'cancelled') return value('closed', '已取消', '订单已取消，可返回商城重新选择套餐。', 'default')
  if (order.status === 'closed') return value('closed', '已关闭', '订单已超时关闭，请重新下单。', 'default')
  if (order.payment !== 'paid') return value('payment', '待支付', '请在订单有效期内完成付款。', 'default')

  if (order.refundSummary?.refunded >= order.amount && order.refundSummary.refunded > 0) {
    const verified = order.refunds?.some(r => r.status === 'succeeded' && r.execution?.mode === 'manual-usdt')
    return value('closed', verified ? '已全额退款' : '已模拟全额退款', verified ? '原退款转账已通过链上核验，凭证已留档。' : '模拟退款已记录，本站停止继续交付。', 'default')
  }
  if (order.refundSummary?.pending) {
    return value('attention', order.refundSummary.pending === 'approved' ? '退款待执行' : '退款审核中', '审核期间暂停新的派单交付，已有渠道任务继续同步原结果。', 'warning')
  }
  if (order.deliveryHold) return value('closed', '交付已停止', '已按退款核准结果停止继续交付。', 'default')

  if (order.fulfillment === 'delivered') {
    return value('complete', '已完成', '充值交付已完成，请查看下方交付说明或对应账号权益。', 'success')
  }

  const sup = order.supplier
  if (sup) {
    if (sup.state === 'received') return value('complete', '已完成', '供货端已完成交付，如需协助可在订单内申请售后。', 'success')
    if (sup.state === 'shipped') return value('processing', '渠道已发货', '供货端已回传处理状态，正在同步最终确认。', 'info')
    if (sup.state === 'paid_unshipped') return value('processing', '渠道充值中', '已自动提交至供货渠道处理，结果将自动更新至本页。', 'info')
    if (sup.state === 'unknown_create') return value('processing', '核对派单状态', '系统正在与供货网关核对订单受理情况，请勿重复下单。', 'warning')
    if (sup.state === 'refunded') return value('attention', '渠道已退回', '供货渠道未能完成本单并已退回，请提交售后或申请退款。', 'warning')
    if (sup.state === 'refunding') return value('attention', '渠道处理退回中', '供货渠道正在处理退单核对，请稍候查看。', 'warning')
    if (sup.state === 'blocked' || sup.state === 'failed') {
      return value('attention', '派单排队核对中', '付款已记录，运营与系统正在跟进派单状态，请保留原订单勿重复购买。', 'warning')
    }
    if (sup.state === 'pending') return value('processing', '等待自动派单', '付款已确认，正在向供货渠道派发任务。', 'info')
  }

  if (order.fulfillment === 'failed') return value('attention', '交付异常', '交付遇到问题，请通过订单售后联系运营核对。', 'error')
  if (order.fulfillment === 'needs_info') return value('attention', '待补充资料', '请按处理说明在订单内补充必要信息。', 'warning')
  return value('processing', order.fulfillment === 'queued' ? '待处理' : '处理中', '正在核对订单与充值资料，处理结果会保留在本订单。', 'info')
}
