const labels = {
  ADMALL_LOW_BALANCE: '供货账户钱包余额低于预警线，请及时充值',
  ADMALL_AUTH_FAILED: '供货网关鉴权或 IP 白名单校验未通过',
  ADMALL_PRICE_INVERTED: '上游经销供货价上涨超过本站售价，已自动暂停受影响规格',
  ADMALL_ORDER_UNCERTAIN: '供货建单网络超时结果未确认，系统正在查单核实',
  ADMALL_ORDER_FAILED: '供货渠道拒单或余额不足，等待运营处理',
  ADMALL_SINGLE_BUDGET_EXCEEDED: '订单供货成本超过单笔安全上限，已拦截自动派单',
  ADMALL_DAILY_BUDGET_EXCEEDED: '今日累计供货支出已达每日预算上限，暂停新单扣款',
  EPAY_RISK_HOLD: '易支付触发大额/高频风控拦截，已暂停自动派单，请核实支付宝实际到账',
  SUPPORT_REPLY_OVERDUE: '售后工单超过 24 小时尚未首次回复',
  BACKUP_STALE: '每日加密备份缺失或超过 30 小时未执行',
  BACKUP_FAILED: '每日加密备份执行失败',
}

export const operationalAlertLabel = code => labels[code] || `运行异常待核对（${code}）`

// Per-database hook so multiple API instances (e.g. tests) never share listeners.
const alertHooks = new WeakMap()

export function setAlertHook(db, fn) {
  if (typeof fn === 'function') alertHooks.set(db, fn)
  else alertHooks.delete(db)
}

export function raiseAlert(db, key, code, target = '', now = Date.now()) {
  const safeCode = /^[A-Z0-9_]{1,80}$/.test(code) ? code : 'OPERATION_UNCERTAIN'
  const prior = db.prepare('SELECT resolved_at FROM operational_alerts WHERE key=?').get(key)
  const isNew = !prior || prior.resolved_at != null
  db.prepare(`
    INSERT INTO operational_alerts(key,severity,code,target,first_at,last_at)
    VALUES (?,'warning',?,?,?,?)
    ON CONFLICT(key) DO UPDATE SET code=excluded.code,target=excluded.target,last_at=excluded.last_at,resolved_at=NULL
  `).run(key, safeCode, String(target).slice(0, 100), now, now)
  if (isNew) {
    const hook = alertHooks.get(db)
    if (hook) {
      try { hook({ key, code: safeCode, label: operationalAlertLabel(safeCode), target: String(target).slice(0, 100) }) } catch {}
    }
  }
}

export function resolveAlert(db, key, now = Date.now()) {
  db.prepare('UPDATE operational_alerts SET resolved_at=? WHERE key=? AND resolved_at IS NULL').run(now, key)
}
