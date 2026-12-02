import { mkdirSync, readFileSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { openDatabase } from '../server/database.mjs'
import { encryptBackup } from '../server/backup-crypto.mjs'
import { recordBackupSuccess } from '../server/backup-health.mjs'

const dbPath = resolve(process.env.DATABASE_PATH || '.local/data/xbuding.sqlite')
const backupDir = resolve(process.env.BACKUP_DIR || '.local/backups')
mkdirSync(backupDir, { recursive: true })

const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const rawSnapshot = resolve(backupDir, `xbuding-${stamp}.sqlite`)
let finalOutput = rawSnapshot

const db = openDatabase(dbPath)
try {
  db.exec(`VACUUM INTO '${rawSnapshot.replaceAll("'", "''")}'`)
  if (process.env.BACKUP_KEY_FILE) {
    const key = Buffer.from(readFileSync(process.env.BACKUP_KEY_FILE, 'utf8').trim(), 'base64')
    try {
      const encDest = `${rawSnapshot}.xbb`
      await encryptBackup(rawSnapshot, encDest, key)
      unlinkSync(rawSnapshot)
      finalOutput = encDest
    } finally {
      key.fill(0)
    }
  }
  recordBackupSuccess(db, finalOutput, Date.now())
  console.log('Backup completed:', finalOutput)
} finally {
  db.close()
}
