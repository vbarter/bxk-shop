import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { open, appendFile, stat, unlink } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'

const magic = Buffer.from('XBB1')

export async function encryptBackup(source, destination, key) {
  if (key.length !== 32) throw Error('Backup encryption requires 32 bytes')
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const header = Buffer.concat([magic, iv])
  const f = await open(destination, 'wx', 0o600)
  await f.write(header)
  await f.close()
  try {
    await pipeline(createReadStream(source), cipher, createWriteStream(destination, { flags: 'a', mode: 0o600 }))
    await appendFile(destination, cipher.getAuthTag())
  } catch (e) {
    await unlink(destination).catch(() => {})
    throw e
  }
}

export async function decryptBackup(source, destination, key) {
  const size = (await stat(source)).size
  if (size < 32 || key.length !== 32) throw Error('Invalid encrypted backup')
  const f = await open(source, 'r')
  const header = Buffer.alloc(16)
  const tag = Buffer.alloc(16)
  try {
    await f.read(header, 0, 16, 0)
    await f.read(tag, 0, 16, size - 16)
  } finally {
    await f.close()
  }
  if (!header.subarray(0, 4).equals(magic)) throw Error('Unrecognized backup format')
  const d = createDecipheriv('aes-256-gcm', key, header.subarray(4))
  d.setAuthTag(tag)
  const out = await open(destination, 'wx', 0o600)
  try {
    await pipeline(createReadStream(source, { start: 16, end: size - 17 }), d, out.createWriteStream())
  } catch (e) {
    await out.close().catch(() => {})
    await unlink(destination).catch(() => {})
    throw e
  }
}
