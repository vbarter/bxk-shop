import { createHmac, createHash, randomBytes, createCipheriv, createDecipheriv, timingSafeEqual } from 'node:crypto'
import { transaction } from './database.mjs'

const fail = (code, message) => { throw Object.assign(new Error(message), { status: 403, code }) }
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

function base32(bytes) {
  let bits = 0, value = 0, out = ''
  for (const b of bytes) {
    value = (value << 8) | b
    bits += 8
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits) out += alphabet[(value << (5 - bits)) & 31]
  return out
}

function unbase32(text) {
  let bits = 0, value = 0, out = []
  for (const c of text) {
    const n = alphabet.indexOf(c)
    if (n < 0) throw Error('Invalid TOTP key')
    value = (value << 5) | n
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

export function totp(secret, counter, digits = 6) {
  const bytes = Buffer.alloc(8)
  bytes.writeBigUInt64BE(BigInt(counter))
  const h = createHmac('sha1', unbase32(secret)).update(bytes).digest()
  const offset = h[19] & 15
  return String((h.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits).padStart(digits, '0')
}

const hash = value => createHash('sha256').update(value).digest('hex')

export function createMfa(db, { env = {}, now = Date.now } = {}) {
  const key = Buffer.from(env.APP_MFA_KEY_B64 || '', 'base64')
  const configured = key.length === 32
  if (env.APP_MFA_KEY_B64 && !configured) throw Error('APP_MFA_KEY_B64 must decode to 32 bytes')
  const row = id => db.prepare('SELECT * FROM user_mfa WHERE user_id=?').get(id)

  function seal(secret, id) {
    if (!configured) fail('MFA_NOT_CONFIGURED', '管理员双重验证尚未配置服务端加密密钥')
    const iv = randomBytes(12)
    const c = createCipheriv('aes-256-gcm', key, iv)
    c.setAAD(Buffer.from('mfa:' + id))
    const ciphertext = Buffer.concat([c.update(secret, 'utf8'), c.final()])
    return [iv, c.getAuthTag(), ciphertext].map(b => b.toString('base64')).join('.')
  }

  function unseal(value, id) {
    try {
      if (!configured) throw Error()
      const [iv, tag, b] = value.split('.').map(s => Buffer.from(s, 'base64'))
      const c = createDecipheriv('aes-256-gcm', key, iv)
      c.setAAD(Buffer.from('mfa:' + id))
      c.setAuthTag(tag)
      return Buffer.concat([c.update(b), c.final()]).toString()
    } catch {
      fail('MFA_KEY_UNAVAILABLE', '无法核对双重验证，请联系管理员通过恢复流程处理')
    }
  }

  function counterFor(secret, code, last = -1) {
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return null
    const current = Math.floor(now() / 30000)
    for (const c of [current, current - 1, current + 1]) {
      if (c > last && c >= 0 && timingSafeEqual(Buffer.from(totp(secret, c)), Buffer.from(code))) return c
    }
    return null
  }

  return {
    configured,
    enabled: id => !!row(id)?.enabled,
    status(id) {
      const r = row(id)
      return { configured, enabled: !!r?.enabled, recoveryRemaining: JSON.parse(r?.recovery_hashes || '[]').length }
    },
    health() {
      let valid = configured
      for (const r of db.prepare("SELECT m.* FROM user_mfa m JOIN users u ON u.id=m.user_id WHERE m.enabled=1 AND u.role='admin'").all()) {
        try { unseal(r.secret_cipher, r.user_id) } catch { valid = false }
      }
      return {
        configured,
        keyValid: valid,
        adminCount: db.prepare("SELECT COUNT(*) n FROM user_mfa m JOIN users u ON u.id=m.user_id WHERE m.enabled=1 AND u.role='admin'").get().n,
      }
    },
    start(user) {
      if (user.role !== 'admin') fail('FORBIDDEN', '当前仅为管理员提供双重验证')
      if (row(user.id)?.enabled) fail('MFA_ALREADY_ENABLED', '双重验证已启用，不能覆盖原凭据')
      const secret = base32(randomBytes(20))
      db.prepare(`INSERT INTO user_mfa(user_id,pending_cipher,pending_expires) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET pending_cipher=excluded.pending_cipher,pending_expires=excluded.pending_expires`)
        .run(user.id, seal(secret, user.id), now() + 600000)
      return {
        secret,
        uri: 'otpauth://totp/' + encodeURIComponent('巴小卡AI小店:' + user.email) + '?secret=' + secret + '&issuer=' + encodeURIComponent('巴小卡AI小店') + '&algorithm=SHA1&digits=6&period=30',
        expiresAt: now() + 600000,
      }
    },
    enable(user, code) {
      return transaction(db, () => {
        const r = row(user.id)
        if (r?.enabled || !r?.pending_cipher || r.pending_expires <= now()) fail('MFA_ENROLLMENT_EXPIRED', '请重新开始双重验证设置')
        const c = counterFor(unseal(r.pending_cipher, user.id), code)
        if (c === null) fail('MFA_INVALID', '安全验证码不正确或已过期')
        const recoveryCodes = Array.from({ length: 8 }, () => randomBytes(16).toString('hex'))
        db.prepare('UPDATE user_mfa SET enabled=1,secret_cipher=pending_cipher,pending_cipher=NULL,pending_expires=NULL,last_counter=?,recovery_hashes=? WHERE user_id=?')
          .run(c, JSON.stringify(recoveryCodes.map(hash)), user.id)
        db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id)
        return { enabled: true, recoveryCodes }
      })
    },
    verify(id, code) {
      return transaction(db, () => {
        const r = row(id)
        if (!r?.enabled) return true
        const secret = unseal(r.secret_cipher, id)
        const c = counterFor(secret, code, r.last_counter)
        if (c !== null) {
          db.prepare('UPDATE user_mfa SET last_counter=? WHERE user_id=?').run(c, id)
          return true
        }
        if (typeof code === 'string' && /^[a-f0-9]{32}$/.test(code)) {
          const codes = JSON.parse(r.recovery_hashes)
          const i = codes.indexOf(hash(code))
          if (i >= 0) {
            codes.splice(i, 1)
            db.prepare('UPDATE user_mfa SET recovery_hashes=? WHERE user_id=?').run(JSON.stringify(codes), id)
            return true
          }
        }
        fail(code ? 'MFA_INVALID' : 'MFA_REQUIRED', code ? '安全验证码不正确、已过期或已使用' : '请输入管理员安全验证码或一次性恢复码')
      })
    },
  }
}
