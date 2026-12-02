import { transaction } from './database.mjs'
import { raiseAlert, resolveAlert } from './operational-alerts.mjs'

function parseYuanToCents(val, name) {
  if (val === undefined || val === null || String(val).trim() === '') return null
  const num = Number(val)
  if (!Number.isFinite(num) || num <= 0 || num > 10000000) {
    throw new Error(`${name} must be a positive number in CNY Yuan`)
  }
  return Math.round(num * 100)
}

function utcDay(ms) {
  return new Date(ms).toISOString().slice(0, 10)
}

export function createSupplierBudget(db, { mode = 'disabled', env = {}, now = Date.now } = {}) {
  const maxSingleCents = parseYuanToCents(env.ADMALL_MAX_SINGLE_COST_YUAN, 'ADMALL_MAX_SINGLE_COST_YUAN')
  const dailyBudgetCents = parseYuanToCents(env.ADMALL_DAILY_BUDGET_YUAN, 'ADMALL_DAILY_BUDGET_YUAN')
  const configured = maxSingleCents !== null && dailyBudgetCents !== null

  function usage(day) {
    const row = db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN (day_utc = ? AND state IN ('reserved','spent')) OR (day_utc < ? AND state = 'reserved') THEN amount_cents ELSE 0 END), 0) AS used,
        COALESCE(SUM(CASE WHEN state = 'reserved' THEN amount_cents ELSE 0 END), 0) AS reserved
      FROM supplier_budget_ledger
      WHERE mode = ?
    `).get(day, day, mode)
    return { usedCents: row.used, reservedCents: row.reserved }
  }

  function reserve(orderId, costCents) {
    const amount = Math.max(0, Math.round(Number(costCents) || 0))
    const currentMs = now()
    const day = utcDay(currentMs)

    if (maxSingleCents !== null && amount > maxSingleCents) {
      const msg = `单笔供货成本 ¥${(amount / 100).toFixed(2)} 超过单笔安全上限 ¥${(maxSingleCents / 100).toFixed(2)}`
      raiseAlert(db, 'admall:single_budget', 'ADMALL_SINGLE_BUDGET_EXCEEDED', `${orderId} (¥${(amount / 100).toFixed(2)})`, currentMs)
      return { ok: false, code: 'ADMALL_SINGLE_BUDGET_EXCEEDED', message: msg }
    }

    return transaction(db, () => {
      const existing = db.prepare('SELECT * FROM supplier_budget_ledger WHERE order_id=?').get(orderId)
      const priorActive = existing && ['reserved', 'spent'].includes(existing.state) ? existing.amount_cents : 0
      const { usedCents } = usage(day)
      const projected = usedCents - priorActive + amount

      if (dailyBudgetCents !== null && projected > dailyBudgetCents) {
        const msg = `今日累计供货支出将达 ¥${(projected / 100).toFixed(2)}，超过每日预算上限 ¥${(dailyBudgetCents / 100).toFixed(2)}`
        raiseAlert(db, 'admall:daily_budget', 'ADMALL_DAILY_BUDGET_EXCEEDED', `已用 ¥${(usedCents / 100).toFixed(2)}`, currentMs)
        return { ok: false, code: 'ADMALL_DAILY_BUDGET_EXCEEDED', message: msg }
      }

      db.prepare(`
        INSERT INTO supplier_budget_ledger(order_id,mode,day_utc,amount_cents,state,updated_at)
        VALUES (?,?,?,?,'reserved',?)
        ON CONFLICT(order_id) DO UPDATE SET mode=excluded.mode,day_utc=excluded.day_utc,amount_cents=excluded.amount_cents,state='reserved',updated_at=excluded.updated_at
      `).run(orderId, mode, existing?.day_utc || day, amount, currentMs)

      resolveAlert(db, 'admall:daily_budget', currentMs)
      resolveAlert(db, 'admall:single_budget', currentMs)
      return { ok: true }
    })
  }

  function commit(orderId, actualCostCents = null) {
    const currentMs = now()
    if (actualCostCents !== null && Number.isFinite(actualCostCents) && actualCostCents >= 0) {
      db.prepare("UPDATE supplier_budget_ledger SET state='spent',amount_cents=?,updated_at=? WHERE order_id=?")
        .run(Math.round(actualCostCents), currentMs, orderId)
    } else {
      db.prepare("UPDATE supplier_budget_ledger SET state='spent',updated_at=? WHERE order_id=?")
        .run(currentMs, orderId)
    }
  }

  function release(orderId) {
    db.prepare("UPDATE supplier_budget_ledger SET state='released',updated_at=? WHERE order_id=? AND state='reserved'")
      .run(now(), orderId)
  }

  function summary() {
    const day = utcDay(now())
    const { usedCents, reservedCents } = usage(day)
    return {
      configured,
      dayUtc: day,
      maxSingleCents,
      dailyBudgetCents,
      usedTodayCents: usedCents,
      reservedCents,
      remainingTodayCents: dailyBudgetCents !== null ? Math.max(0, dailyBudgetCents - usedCents) : null,
    }
  }

  return { configured, maxSingleCents, dailyBudgetCents, reserve, commit, release, summary }
}
