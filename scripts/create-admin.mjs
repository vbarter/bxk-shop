import { randomBytes, randomUUID, scrypt } from 'node:crypto'
import { promisify } from 'node:util'
import { resolve } from 'node:path'
import { openDatabase } from '../server/database.mjs'

const derive = promisify(scrypt)
const emailArg = (process.argv[2] || '').trim().toLowerCase()
const nameArg = (process.argv[3] || 'Admin').trim()

if (!emailArg || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailArg)) {
  console.error('Usage: echo "STRONG_PASSWORD" | node scripts/create-admin.mjs admin@example.com [DisplayName]')
  process.exit(1)
}

const chunks = []
for await (const c of process.stdin) chunks.push(c)
const password = Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '')
if (password.length < 12) {
  console.error('Error: Admin password from stdin must be at least 12 characters.')
  process.exit(1)
}

const salt = randomBytes(16).toString('hex')
const hash = `${salt}:${Buffer.from(await derive(password, salt, 64)).toString('hex')}`

const db = openDatabase(resolve(process.env.DATABASE_PATH || '.local/data/xbuding.sqlite'))
try {
  if (db.prepare('SELECT id FROM users WHERE email=?').get(emailArg)) {
    console.error('Error: Account already exists; refusing to overwrite.')
    process.exit(1)
  }
  db.prepare('INSERT INTO users(id,email,name,password,role,agent_status,created_at) VALUES (?,?,?,?,?,?,?)')
    .run(randomUUID(), emailArg, nameArg, hash, 'admin', 'none', new Date().toISOString())
  console.log(`Admin account created for ${emailArg}`)
} finally {
  db.close()
}
