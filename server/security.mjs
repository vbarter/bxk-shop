import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { createClientIpResolver, trustedProxyIps } from './client-ip.mjs'
import { policyFor } from './security-policy.mjs'

export const TEST_SITE_KEY = '1x00000000000000000000AA'
export const TEST_SECRET_KEY = '1x0000000000000000000000000000000AA'
export const digest = value => createHash('sha256').update(value).digest('hex')
export const securityError = (status, code, message, retryAfter) => Object.assign(new Error(message), { status, code, retryAfter })
const error = (...args) => { throw securityError(...args) }
const cookieValue = (req, name) => new RegExp(`(?:^|;\\s*)${name}=([a-f0-9]{64})(?:;|$)`).exec(req.headers.cookie || '')?.[1]

export function securityConfig(env = process.env, testMode = true, origin = 'http://127.0.0.1:5190') {
  const mode = env.TURNSTILE_MODE || (testMode ? 'test' : 'live')
  if (!['test', 'live', 'disabled'].includes(mode)) throw new Error('TURNSTILE_MODE must be test, live, or disabled')
  if (mode === 'disabled') {
    const hostnames = (env.TURNSTILE_HOSTNAMES || new URL(origin).hostname).split(',').map(h => h.trim().toLowerCase()).filter(Boolean)
    return { mode, siteKey: '', secretKey: '', hostnames, secureCookies: new URL(origin).protocol === 'https:', trustedProxyIps: trustedProxyIps(env.APP_TRUSTED_PROXY_IPS) }
  }
  const siteKey = env.TURNSTILE_SITE_KEY || (mode === 'test' ? TEST_SITE_KEY : '')
  const secretKey = env.TURNSTILE_SECRET_KEY || (mode === 'test' ? TEST_SECRET_KEY : '')
  const testingKey = /^[123]x0{10,}/.test(siteKey) || /^[123]x0{10,}/.test(secretKey)
  if (!siteKey || !secretKey) throw new Error('Turnstile requires both TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY')
  if (mode === 'live' && testingKey) throw new Error('Live mode refuses Cloudflare testing keys')
  if (mode === 'test' && (siteKey !== TEST_SITE_KEY || secretKey !== TEST_SECRET_KEY)) throw new Error('Test mode only supports the documented success testing key pair')
  if (process.env.NODE_ENV === 'production' && mode !== 'live') throw new Error('Production refuses test CAPTCHA configuration')
  const hostnames = (env.TURNSTILE_HOSTNAMES || new URL(origin).hostname).split(',').map(h => h.trim().toLowerCase()).filter(Boolean)
  if (!hostnames.length || hostnames.some(h => h.includes('/') || h.includes('*') || h.includes(':'))) throw new Error('TURNSTILE_HOSTNAMES must contain exact hostnames')
  return { mode, siteKey, secretKey, hostnames, secureCookies: new URL(origin).protocol === 'https:', trustedProxyIps: trustedProxyIps(env.APP_TRUSTED_PROXY_IPS) }
}

export async function siteverify(token, config, context) {
  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(8000),
    body: JSON.stringify({ secret: config.secretKey, response: token, remoteip: context.ip, idempotency_key: context.verificationId }),
  })
  if (!response.ok) throw new Error('Siteverify unavailable')
  return response.json()
}

export function createSecurity(db, config, { verify = siteverify, now = () => Date.now(), verifyPassword, mfa } = {}) {
  const ip = createClientIpResolver(config.trustedProxyIps)
  const statement = (sql, ...args) => db.prepare(sql).run(...args)
  const bindingKey = randomBytes(32)
  const protectDigest = value => createHmac('sha256', bindingKey).update(value).digest('hex')
  statement('DELETE FROM security_challenges')
  let cleanupAt = 0

  function clean() {
    if (now() < cleanupAt) return
    cleanupAt = now() + 60000
    statement('DELETE FROM security_limits WHERE expires_at <= ?', now())
    statement('DELETE FROM security_challenges WHERE expires_at <= ?', now())
    statement('DELETE FROM security_tokens WHERE expires_at <= ?', now())
    statement('DELETE FROM security_events WHERE created_at < ?', now() - 7 * 86400000)
  }

  function log(kind, req, action, user) {
    statement('INSERT INTO security_events(kind,action,actor,ip_hash,created_at) VALUES (?,?,?,?,?)', kind, action, user?.id || 'anonymous', digest(ip(req)), now())
  }

  function hit(key, limit, windowMs = 60000) {
    clean()
    const keyHash = digest(key)
    const existing = db.prepare('SELECT * FROM security_limits WHERE key=?').get(keyHash)
    if (existing && existing.expires_at > now()) {
      if (existing.count >= limit) error(429, 'RATE_LIMITED', '操作过于频繁，请稍后再试', Math.max(1, Math.ceil((existing.expires_at - now()) / 1000)))
      statement('UPDATE security_limits SET count=count+1 WHERE key=?', keyHash)
    } else {
      statement('INSERT INTO security_limits VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET count=1,expires_at=excluded.expires_at', keyHash, 1, now() + windowMs)
    }
  }

  function rateRequest(req, user) {
    hit(`all:${ip(req)}`, 240)
    if (req.method !== 'GET') hit(`writes:${ip(req)}`, 100)
    if (user) hit(`user:${user.id}`, 180)
  }

  function identity(req, user, res) {
    const sid = cookieValue(req, 'xb_session')
    if (user && !user.guest && sid) return 'session:' + digest(sid)
    const gid = cookieValue(req, 'xb_guest')
    if (user?.guest && gid) return 'guest:' + digest(gid)
    let client = cookieValue(req, 'xb_client')
    if (!client && res) {
      client = randomBytes(32).toString('hex')
      const header = `xb_client=${client}; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400${config.secureCookies ? '; Secure' : ''}`
      const current = res.getHeader('Set-Cookie')
      res.setHeader('Set-Cookie', [...(current ? (Array.isArray(current) ? current : [current]) : []), header])
    }
    return client ? 'client:' + digest(client) : null
  }

  function authorize(policy, user) {
    if (policy.role !== 'public' && !user) error(401, 'AUTH_REQUIRED', '请先登录')
    if (policy.role === 'admin' && user?.role !== 'admin') error(403, 'FORBIDDEN', '需要管理员权限')
  }

  function begin(req, res, user, input, demoAccounts) {
    const path = input.path
    const policy = typeof path === 'string' ? policyFor(path) : null
    if (!policy || (path === '/dev/session' && !demoAccounts)) error(404, 'UNKNOWN_ACTION', '此操作不可用')
    authorize(policy, user)
    if (!/^[a-f0-9]{64}$/.test(input.payloadHash || '') || typeof input.idempotencyKey !== 'string' || input.idempotencyKey.length > 100) {
      error(400, 'INVALID_CHALLENGE', '验证请求不完整')
    }
    hit(`challenge-ip:${ip(req)}`, 35)
    if (user) hit(`challenge-user:${user.id}`, 30)
    const binding = identity(req, user, res)
    const id = randomBytes(24).toString('hex')
    const expiresAt = now() + 300000
    statement(
      'INSERT INTO security_challenges(id,binding,path,action,payload_hash,idempotency_key,state,expires_at) VALUES (?,?,?,?,?,?,?,?)',
      id, binding, path, policy.action, protectDigest(input.payloadHash), input.idempotencyKey, 'pending', expiresAt
    )
    return {
      id,
      siteKey: config.siteKey,
      action: policy.action,
      cdata: id,
      label: policy.label,
      expiresAt,
      testMode: config.mode === 'test',
      requiresCaptcha: config.mode !== 'disabled' && policy.captcha,
      requiresPassword: !!(policy.stepUp && user?.password),
      requiresMfa: !!(policy.stepUp && user?.role === 'admin' && mfa?.enabled(user.id)),
      passwordLabel: user?.guest ? '订单查询密码' : '当前登录密码',
    }
  }

  async function protect(req, user, path, payload, proof, testMode) {
    const policy = policyFor(path)
    if (!policy) error(404, 'UNKNOWN_ACTION', '此操作不可用')
    if (path === '/dev/session' && !testMode) error(404, 'UNKNOWN_ACTION', '此操作不可用')
    authorize(policy, user)
    hit(`action-ip:${policy.action}:${ip(req)}`, policy.limit * 3, 600000)
    if (user) hit(`action-user:${policy.action}:${user.id}`, policy.limit, 600000)
    if (['login', 'register'].includes(policy.action)) {
      const mail = typeof payload.email === 'string' ? payload.email.trim().toLowerCase().slice(0, 254) : 'invalid'
      hit(`auth-account:${policy.action}:${mail}`, policy.limit, 600000)
    }
    const needsCaptcha = config.mode !== 'disabled' && policy.captcha
    if (!proof || typeof proof.id !== 'string' || !/^[a-f0-9]{48}$/.test(proof.id) || typeof proof.token !== 'string' || proof.token.length > 2048 || (needsCaptcha && !proof.token.trim())) {
      log('verification_missing', req, policy.action, user)
      error(403, 'VERIFICATION_REQUIRED', '请先完成安全验证')
    }
    const challenge = db.prepare('SELECT * FROM security_challenges WHERE id=?').get(proof.id)
    if (
      !challenge ||
      challenge.state !== 'pending' ||
      challenge.expires_at <= now() ||
      challenge.binding !== identity(req, user) ||
      challenge.path !== path ||
      challenge.payload_hash !== protectDigest(digest(JSON.stringify(payload))) ||
      challenge.idempotency_key !== (req.headers['idempotency-key'] || '')
    ) {
      log('verification_mismatch', req, policy.action, user)
      error(403, 'VERIFICATION_EXPIRED', '验证已过期、已使用或与当前操作不匹配，请重新验证')
    }
    const claim = statement("UPDATE security_challenges SET state='verifying' WHERE id=? AND state='pending'", challenge.id)
    if (claim.changes !== 1) error(403, 'VERIFICATION_REPLAY', '此验证已使用，请重新验证')
    if (needsCaptcha) {
      if (config.mode !== 'test') {
        const inserted = statement('INSERT OR IGNORE INTO security_tokens VALUES (?,?)', digest(proof.token), now() + 300000)
        if (inserted.changes !== 1) error(403, 'VERIFICATION_REPLAY', '此验证码已使用，请重新验证')
      }
      let result
      try {
        result = await verify(proof.token, config, { ip: ip(req), action: policy.action, cdata: challenge.id, verificationId: randomUUID() })
      } catch {
        log('provider_unavailable', req, policy.action, user)
        error(503, 'VERIFICATION_UNAVAILABLE', '安全验证服务暂时不可用，请稍后重试')
      }
      if (result?.success !== true) {
        log('verification_failed', req, policy.action, user)
        error(403, 'VERIFICATION_FAILED', '安全验证未通过，请重新验证')
      }
      if (config.mode === 'live') {
        const timestamp = Date.parse(result.challenge_ts)
        if (
          !config.hostnames.includes(String(result.hostname).toLowerCase()) ||
          result.action !== policy.action ||
          result.cdata !== challenge.id ||
          !Number.isFinite(timestamp) ||
          now() - timestamp > 300000 ||
          timestamp - now() > 30000 ||
          result.metadata?.result_with_testing_key === true
        ) {
          log('provider_mismatch', req, policy.action, user)
          error(403, 'VERIFICATION_FAILED', '安全验证信息不匹配，请重新验证')
        }
      }
    }
    if (challenge.expires_at <= now()) error(403, 'VERIFICATION_EXPIRED', '验证已过期，请重试')
    if (policy.stepUp) {
      if (user?.password) {
        if (typeof proof.password !== 'string' || proof.password.length > 128 || !(await verifyPassword(proof.password, user.password))) {
          log('reauth_failed', req, policy.action, user)
          error(403, 'REAUTH_FAILED', user.guest ? '订单查询密码不正确' : '当前登录密码不正确')
        }
      } else if (!testMode || !user?.id.startsWith('dev-')) {
        error(403, 'REAUTH_UNAVAILABLE', '当前账户尚未设置可验证的登录密码')
      }
      if (user?.role === 'admin' && mfa?.enabled(user.id)) mfa.verify(user.id, proof.otp)
    }
    statement("UPDATE security_challenges SET state='used' WHERE id=?", challenge.id)
    log('verified', req, policy.action, user)
  }

  return { begin, protect, rateRequest, hit, ip, log, config, policyFor }
}
