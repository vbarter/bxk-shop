import { raiseAlert, resolveAlert } from './operational-alerts.mjs'

const MAX_BACKUP_AGE_MS = 30 * 3600 * 1000
const MAX_FUTURE_SKEW_MS = 60 * 1000

export function recordBackupSuccess(db, filePath = '', now = Date.now()) {
  const up = db.prepare('INSERT INTO operational_settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
  up.run('last_backup_at', String(now))
  if (filePath) up.run('last_backup_file', String(filePath).slice(0, 300))
  resolveAlert(db, 'system:backup_stale', now)
  resolveAlert(db, 'system:backup_failed', now)
}

export function backupHealth(db, now = Date.now()) {
  const raw = db.prepare("SELECT value FROM operational_settings WHERE key='last_backup_at'").get()?.value
  const ts = raw ? Number(raw) : NaN
  const healthy = Number.isSafeInteger(ts) && ts > 0 && ts <= now + MAX_FUTURE_SKEW_MS && now - ts <= MAX_BACKUP_AGE_MS
  return {
    healthy,
    lastBackupAt: Number.isSafeInteger(ts) && ts > 0 ? ts : null,
    ageHours: Number.isSafeInteger(ts) && ts > 0 ? Math.round(((now - ts) / 3600000) * 10) / 10 : null,
  }
}

export function monitorBackupHealth(db, now = Date.now()) {
  const status = backupHealth(db, now)
  if (!status.healthy) {
    raiseAlert(db, 'system:backup_stale', 'BACKUP_STALE', status.lastBackupAt ? `距上次成功 ${status.ageHours}h` : '无备份记录', now)
  } else {
    resolveAlert(db, 'system:backup_stale', now)
  }
  return status
}
