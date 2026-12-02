import { randomBytes, randomUUID, createHash } from 'node:crypto'

const hash = value => createHash('sha256').update(value).digest('hex')
const fail = (status, message) => { throw Object.assign(new Error(message), { status }) }
const value = (input, max) => (typeof input === 'string' && input.length <= max ? input.trim() : '')

// Guest access is a scoped capability for one order; it never grants an account session.
export function createGuestOrders(db, { secureCookies, passwordHash, verifyPassword, security, now = Date.now }) {
  const cookie = req => /(?:^|;\s*)xb_guest=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1]

  function grant(req, res, id) {
    const old = cookie(req)
    if (old) db.prepare('DELETE FROM guest_order_sessions WHERE token=?').run(hash(old))
    db.prepare('DELETE FROM guest_order_sessions WHERE expires_at<=?').run(now())
    const token = randomBytes(32).toString('hex')
    db.prepare('INSERT INTO guest_order_sessions VALUES (?,?,?)').run(hash(token), id, now() + 3600000)
    const header = `xb_guest=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=3600${secureCookies ? '; Secure' : ''}`
    const current = res.getHeader('Set-Cookie')
    res.setHeader('Set-Cookie', [...(current ? (Array.isArray(current) ? current : [current]) : []), header])
  }

  function authenticate(req, path) {
    const m = /^\/api\/orders\/(XB[0-9A-F]+)(?:\/(?:pay|cancel|support|supplement|payment\/(?:usdt|alipay)(?:\/mock)?|refunds(?:\/[^/]+\/cancel)?))?$/.exec(path || '')
    const token = cookie(req)
    if (!m || !token) return null
    const g = db.prepare(`
      SELECT g.*, u.email, u.name
      FROM guest_order_sessions s
      JOIN guest_orders original ON original.order_id = s.order_id
      JOIN orders source ON source.id = s.order_id
      JOIN guest_orders g ON g.order_id = ? AND g.contact = original.contact AND g.query_hash = original.query_hash
      JOIN orders target ON target.id = g.order_id
      JOIN users u ON u.id = g.user_id
      WHERE s.token = ? AND s.expires_at > ? AND s.order_id = g.order_id
    `).get(m[1], hash(token), now())
    return g ? { id: g.user_id, email: g.email, name: g.name, password: g.query_hash, role: 'customer', agent_status: 'none', guest: true } : null
  }

  function credentials(b) {
    const contact = value(b.contact, 254).toLowerCase()
    const password = b.queryPassword
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact) || typeof password !== 'string' || password.length < 8 || password.length > 128 || password.trim() !== password) {
      fail(400, '请填写有效邮箱和 8–128 位查询密码；请勿填写邮箱登录密码')
    }
    return { contact, password }
  }

  async function prepare(req, b, key) {
    const { contact, password } = credentials(b)
    if (!/^[A-Za-z0-9_-]{16,100}$/.test(key || '')) fail(400, '下单标识无效，请刷新后重试')
    security.hit('guest-create:' + security.ip(req), 8, 600000)
    const previous = db.prepare('SELECT * FROM guest_orders WHERE checkout_key=?').get(key)
    if (previous) {
      if (previous.contact !== contact || !(await verifyPassword(password, previous.query_hash))) fail(409, '下单内容已变化，请重新确认')
      return { previous }
    }
    const id = 'guest-' + randomUUID()
    const queryHash = await passwordHash(password)
    const concurrent = db.prepare('SELECT * FROM guest_orders WHERE checkout_key=?').get(key)
    if (concurrent) {
      if (concurrent.contact !== contact || !(await verifyPassword(password, concurrent.query_hash))) fail(409, '下单内容已变化，请重新确认')
      return { previous: concurrent }
    }
    return { user: { id, email: id + '@guest.invalid', name: '游客订单', role: 'customer', agent_status: 'none' }, contact, queryHash, key }
  }

  function record(info, id) {
    db.prepare('INSERT INTO guest_orders(order_id,user_id,contact,query_hash,checkout_key) VALUES (?,?,?,?,?)').run(id, info.user.id, info.contact, info.queryHash, info.key)
  }

  async function lookup(req, res, b) {
    const { contact, password } = credentials(b)
    const id = b.orderId === undefined ? '' : value(b.orderId, 80).toUpperCase()
    if (id && !/^XB[0-9A-F]+$/.test(id)) fail(400, '请核对订单编号（以 XB 开头）')
    security.hit('guest-query-ip:' + security.ip(req), 12, 600000)
    security.hit('guest-query-email:' + contact, 6, 600000)
    const rows = id
      ? db.prepare('SELECT * FROM guest_orders WHERE contact=? AND order_id=?').all(contact, id)
      : db.prepare('SELECT g.* FROM guest_orders g JOIN orders o ON o.id=g.order_id WHERE g.contact=? ORDER BY o.created_at DESC LIMIT 20').all(contact)
    const found = []
    for (const row of rows) {
      if (await verifyPassword(password, row.query_hash)) found.push(row.order_id)
    }
    if (!rows.length) await verifyPassword(password, null)
    if (!found.length) fail(401, '邮箱、查询密码或订单号不匹配')
    const selected = id || found[0]
    grant(req, res, selected)
    return { orderIds: found, selectedOrderId: selected }
  }

  return {
    prepare,
    record,
    grant,
    authenticate,
    lookup,
    clear(req, res) {
      const token = cookie(req)
      if (token) db.prepare('DELETE FROM guest_order_sessions WHERE token=?').run(hash(token))
      res.setHeader('Set-Cookie', `xb_guest=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secureCookies ? '; Secure' : ''}`)
      return { ok: true }
    },
  }
}
