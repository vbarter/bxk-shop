import { raiseAlert, resolveAlert } from './operational-alerts.mjs'
import { backupHealth } from './backup-health.mjs'

const DAY_MS = 86400000
const yuan = cents => `¥${(Number(cents || 0) / 100).toFixed(2)}`

/**
 * Operational housekeeping + Telegram daily business report.
 * - Overdue ticket scan (SUPPORT_REPLY_OVERDUE after 24h without reply)
 * - Daily report at NOTIFY_DAILY_REPORT_HOUR (local time, NOTIFY_REPORT_TZ_OFFSET, default UTC+8)
 */
export function createOpsReports(db, { notifier, catalogSync = null, admallCfg = {}, env = {}, now = Date.now } = {}) {
  const tzOffset = Number(env.NOTIFY_REPORT_TZ_OFFSET ?? 8)
  if (!Number.isFinite(tzOffset) || tzOffset < -12 || tzOffset > 14) throw new Error('NOTIFY_REPORT_TZ_OFFSET must be between -12 and 14')
  const rawHour = String(env.NOTIFY_DAILY_REPORT_HOUR ?? '9').trim().toLowerCase()
  const reportHour = rawHour === 'off' || rawHour === '' ? null : Number(rawHour)
  if (reportHour !== null && (!Number.isInteger(reportHour) || reportHour < 0 || reportHour > 23)) {
    throw new Error('NOTIFY_DAILY_REPORT_HOUR must be an integer 0-23 or "off"')
  }
  const overdueMs = 24 * 3600000

  const setting = key => db.prepare('SELECT value FROM operational_settings WHERE key=?').get(key)?.value ?? null
  const setSetting = (key, value) =>
    db.prepare('INSERT INTO operational_settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value))

  function localParts(ms) {
    const d = new Date(ms + tzOffset * 3600000)
    return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), hour: d.getUTCHours() }
  }

  /** dayOffset 0 = today so far, -1 = yesterday (full day). */
  function dayWindow(dayOffset = -1) {
    const p = localParts(now())
    const start = Date.UTC(p.y, p.m, p.d + dayOffset) - tzOffset * 3600000
    const end = dayOffset === 0 ? now() + 1 : start + DAY_MS
    const label = new Date(start + tzOffset * 3600000).toISOString().slice(0, 10)
    return { start, end, label }
  }

  function buildReport({ dayOffset = -1 } = {}) {
    const { start, end, label } = dayWindow(dayOffset)
    const s = new Date(start).toISOString()
    const e = new Date(end).toISOString()

    const paid = db.prepare('SELECT COUNT(*) n, COALESCE(SUM(amount),0) total FROM payments WHERE created_at>=? AND created_at<?').get(s, e)
    const created = db.prepare('SELECT COUNT(*) n FROM orders WHERE created_at>=? AND created_at<?').get(s, e).n
    const supplierCost = db.prepare(
      "SELECT COALESCE(SUM(amount_cents),0) total FROM supplier_budget_ledger WHERE state='spent' AND mode=? AND updated_at>=? AND updated_at<?"
    ).get(admallCfg.mode || 'disabled', start, end).total
    const refunded = db.prepare(
      "SELECT COUNT(*) n, COALESCE(SUM(amount),0) total FROM refunds WHERE status='succeeded' AND updated_at>=? AND updated_at<?"
    ).get(s, e)
    const delivered = db.prepare(
      "SELECT COUNT(*) n FROM orders o JOIN payments p ON p.order_id=o.id WHERE o.fulfillment='delivered' AND p.created_at>=? AND p.created_at<?"
    ).get(s, e).n

    const openTickets = db.prepare("SELECT COUNT(*) n FROM tickets WHERE status='open'").get().n
    const pendingRefunds = db.prepare("SELECT COUNT(*) n FROM refunds WHERE status IN ('requested','approved')").get().n
    const stuckOrders = db.prepare("SELECT COUNT(*) n FROM orders WHERE payment='paid' AND fulfillment IN ('failed','needs_info','queued')").get().n
    const pendingReviews =
      db.prepare("SELECT COUNT(*) n FROM users WHERE agent_status='pending'").get().n +
      db.prepare("SELECT COUNT(*) n FROM shops WHERE status='pending'").get().n
    const openAlerts = db.prepare('SELECT COUNT(*) n FROM operational_alerts WHERE resolved_at IS NULL').get().n
    const balance = db.prepare("SELECT value FROM admall_sync_state WHERE key='last_balance'").get()?.value ?? null
    const backup = backupHealth(db, now())

    const gross = paid.total - supplierCost - refunded.total
    const stats = {
      day: label,
      createdCount: created,
      paidCount: paid.n,
      revenueCents: paid.total,
      supplierCostCents: supplierCost,
      refundCount: refunded.n,
      refundCents: refunded.total,
      grossCents: gross,
      deliveredCount: delivered,
      openTickets,
      pendingRefunds,
      stuckOrders,
      pendingReviews,
      openAlerts,
      balance,
      backupAgeHours: backup.ageHours,
    }

    const todo = [
      openTickets ? `待回复工单 ${openTickets}` : '',
      pendingRefunds ? `待处理退款 ${pendingRefunds}` : '',
      stuckOrders ? `待跟进订单 ${stuckOrders}` : '',
      pendingReviews ? `待审核代理/分店 ${pendingReviews}` : '',
      openAlerts ? `未解除告警 ${openAlerts}` : '',
    ].filter(Boolean)

    const title = `${dayOffset === 0 ? '今日实时快报' : '经营日报'} ${label}`
    const lines = [
      `付款订单：${paid.n} 笔（新建 ${created}，已交付 ${delivered}）`,
      `收款金额：${yuan(paid.total)}`,
      `供货成本：${yuan(supplierCost)}`,
      refunded.n ? `已退款：${refunded.n} 笔 ${yuan(refunded.total)}` : '已退款：0',
      `估算毛利：${yuan(gross)}${paid.total > 0 ? `（${((gross / paid.total) * 100).toFixed(1)}%）` : ''}`,
      `供货余额：${balance ?? '未同步'}`,
      `数据备份：${backup.ageHours == null ? '从未备份 ⚠️' : `${backup.ageHours} 小时前${backup.healthy ? '' : ' ⚠️'}`}`,
      todo.length ? `待办：${todo.join('，')}` : '待办：无 ✅',
    ]
    return { title, lines, stats }
  }

  async function sendReport({ dayOffset = -1 } = {}) {
    if (catalogSync && admallCfg.enabled) await catalogSync.refreshBalance().catch(() => {})
    const report = buildReport({ dayOffset })
    return { report, sent: await notifier.send('system', report.title, report.lines, { path: '/admin' }) }
  }

  function scanOverdueTickets() {
    const cutoff = new Date(now() - overdueMs).toISOString()
    const overdue = db.prepare("SELECT order_id FROM tickets WHERE status='open' AND (reply IS NULL OR trim(reply)='') AND created_at<=?").all(cutoff)
    const overdueKeys = new Set()
    for (const t of overdue) {
      const key = 'ticket_overdue:' + t.order_id
      overdueKeys.add(key)
      raiseAlert(db, key, 'SUPPORT_REPLY_OVERDUE', t.order_id, now())
    }
    for (const a of db.prepare("SELECT key FROM operational_alerts WHERE resolved_at IS NULL AND key LIKE 'ticket_overdue:%'").all()) {
      if (!overdueKeys.has(a.key)) resolveAlert(db, a.key, now())
    }
    return overdue.length
  }

  async function tick() {
    try { scanOverdueTickets() } catch {}
    if (reportHour === null || !notifier.enabled) return
    const p = localParts(now())
    if (p.hour < reportHour) return
    const today = `${p.y}-${String(p.m + 1).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`
    if (setting('daily_report_last') === today) return
    setSetting('daily_report_last', today) // mark first so a slow/failed send never spams
    await sendReport({ dayOffset: -1 }).catch(() => {})
  }

  return { buildReport, sendReport, scanOverdueTickets, tick, reportHour, tzOffset }
}
