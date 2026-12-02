import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, copyFileSync, readFileSync, rmSync, statSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { decryptBackup } from '../server/backup-crypto.mjs'
import { openDatabase } from '../server/database.mjs'
import { createMfa } from '../server/mfa.mjs'

const source = process.argv[2]
if (!source) {
  console.error('Usage: node scripts/verify-backup.mjs <backup.sqlite|backup.xbb>')
  process.exit(1)
}

const temporary = mkdtempSync(join(tmpdir(), 'xbuding-restore-'))
const copy = join(temporary, 'restored.sqlite')

try {
  if (source.endsWith('.xbb')) {
    if (!process.env.BACKUP_KEY_FILE) throw new Error('BACKUP_KEY_FILE is required to verify an encrypted .xbb backup')
    const key = Buffer.from(readFileSync(process.env.BACKUP_KEY_FILE, 'utf8').trim(), 'base64')
    try {
      await decryptBackup(resolve(source), copy, key)
    } finally {
      key.fill(0)
    }
  } else {
    copyFileSync(resolve(source), copy)
  }

  let db = new DatabaseSync(copy, { readOnly: true })
  let beforeVersion = 0
  try {
    if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') {
      throw new Error('Backup integrity check failed')
    }
    beforeVersion = db.prepare('SELECT MAX(version) version FROM migrations').get().version
  } finally {
    db.close()
  }

  db = openDatabase(copy)
  try {
    if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') {
      throw new Error('Migrated backup integrity check failed')
    }
    let recovery = process.env
    if (process.env.BACKUP_RECOVERY_ENV_FILE) {
      const envPath = process.env.BACKUP_RECOVERY_ENV_FILE
      if (statSync(envPath).mode & 0o077) throw new Error('BACKUP_RECOVERY_ENV_FILE must have 0600/0400 owner-only permissions')
      recovery = parseEnv(readFileSync(envPath, 'utf8'))
    }
    const mfa = createMfa(db, { env: recovery }).health()
    if (mfa.adminCount > 0 && (!mfa.configured || !mfa.keyValid)) {
      throw new Error('Original APP_MFA_KEY_B64 is missing or cannot decrypt restored admin MFA records')
    }
    console.log(JSON.stringify({
      verified: true,
      sourceVersion: beforeVersion,
      targetVersion: db.prepare('SELECT MAX(version) version FROM migrations').get().version,
      orders: db.prepare('SELECT COUNT(*) count FROM orders').get().count,
      products: db.prepare('SELECT COUNT(*) count FROM products').get().count,
      adminMfaCount: mfa.adminCount,
      adminMfaRecovered: mfa.adminCount > 0 ? mfa.configured && mfa.keyValid : null,
    }))
  } finally {
    db.close()
  }
} finally {
  rmSync(temporary, { recursive: true, force: true })
}
