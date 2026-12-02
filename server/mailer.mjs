import tls from 'node:tls'
import net from 'node:net'
import { randomUUID } from 'node:crypto'

function encodeMimeHeader(text = '') {
  return `=?UTF-8?B?${Buffer.from(String(text), 'utf8').toString('base64')}?=`
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function extractEmailAddress(fromStr = '') {
  const m = /<([^<>@\s]+@[^<>@\s]+)>/.exec(fromStr)
  return m ? m[1].trim() : String(fromStr).trim()
}

function wrapBase64(buf) {
  return buf.toString('base64').replace(/.{1,76}/g, '$&\r\n').trimEnd()
}

export function mailerConfig(env = {}) {
  const mode = String(env.EMAIL_MODE || 'disabled').trim().toLowerCase()
  if (!['disabled', 'resend', 'smtp'].includes(mode)) {
    throw new Error('EMAIL_MODE supports disabled, resend, or smtp')
  }
  if (mode === 'disabled') {
    return { mode, enabled: false }
  }
  const from = String(env.EMAIL_FROM || '').trim()
  if (!from || !extractEmailAddress(from).includes('@')) {
    throw new Error(`EMAIL_MODE=${mode} requires a valid EMAIL_FROM (e.g. "BXK AI Shop <noreply@bxkaishop.com>")`)
  }

  if (mode === 'resend') {
    const apiKey = String(env.EMAIL_RESEND_API_KEY || '').trim()
    const baseUrl = String(env.EMAIL_RESEND_BASE_URL || 'https://api.resend.com').trim().replace(/\/+$/, '')
    if (!apiKey) throw new Error('EMAIL_MODE=resend requires EMAIL_RESEND_API_KEY')
    return { mode, enabled: true, from, apiKey, baseUrl }
  }

  // mode === 'smtp'
  const host = String(env.SMTP_HOST || '').trim()
  const port = Number(env.SMTP_PORT || 465)
  const secure = String(env.SMTP_SECURE || (port === 465 ? 'true' : 'false')).trim() === 'true'
  const user = String(env.SMTP_USER || '').trim()
  const pass = String(env.SMTP_PASS || '').trim()
  if (!host || !user || !pass || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('EMAIL_MODE=smtp requires SMTP_HOST, SMTP_PORT, SMTP_USER, and SMTP_PASS')
  }
  return { mode, enabled: true, from, host, port, secure, user, pass }
}

export async function sendSmtpMail(cfg, { to, subject, text, html }) {
  const boundary = `xbd_${randomUUID().replace(/-/g, '')}`
  const fromAddr = extractEmailAddress(cfg.from)
  const fromHeader = cfg.from.includes('<')
    ? `${encodeMimeHeader(cfg.from.slice(0, cfg.from.indexOf('<')).trim())} <${fromAddr}>`
    : fromAddr

  const mime = [
    `From: ${fromHeader}`,
    `To: <${to}>`,
    `Subject: ${encodeMimeHeader(subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${randomUUID()}@${fromAddr.split('@')[1] || 'xbuding.local'}>`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(Buffer.from(text, 'utf8')),
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(Buffer.from(html, 'utf8')),
    '',
    `--${boundary}--`,
    '',
  ].join('\r\n')

  const dotStuffed = mime.replace(/^\./gm, '..')

  return new Promise((resolve, reject) => {
    const socket = cfg.secure
      ? tls.connect({ host: cfg.host, port: cfg.port, servername: cfg.host, timeout: 12000 })
      : net.connect({ host: cfg.host, port: cfg.port, timeout: 12000 })

    let buf = ''
    let settled = false
    let waiter = null

    const done = (err, val) => {
      if (settled) return
      settled = true
      try { socket.destroy() } catch {}
      if (err) reject(err)
      else resolve(val)
    }

    socket.setTimeout(12000, () => done(new Error('SMTP connection timeout')))
    socket.on('error', err => done(err))

    socket.on('data', chunk => {
      buf += chunk.toString('utf8')
      const lines = buf.split('\r\n')
      // Wait for complete multi-line SMTP response (code followed by space on last line)
      for (let i = 0; i < lines.length - 1; i++) {
        const line = lines[i]
        if (/^\d{3} /.test(line)) {
          const full = lines.slice(0, i + 1).join('\n')
          buf = lines.slice(i + 1).join('\r\n')
          const cb = waiter
          waiter = null
          if (cb) cb(Number(line.slice(0, 3)), full)
          break
        }
      }
    })

    const nextReply = () => new Promise((res, rej) => {
      waiter = (code, raw) => {
        if (code >= 400) rej(new Error(`SMTP ${code}: ${raw}`))
        else res({ code, raw })
      }
    })

    const sendCmd = async (cmd, expectedPrefix = [2, 3]) => {
      const p = nextReply()
      socket.write(cmd + '\r\n')
      const r = await p
      if (!expectedPrefix.includes(Math.floor(r.code / 100))) {
        throw new Error(`Unexpected SMTP reply ${r.code}: ${r.raw}`)
      }
      return r
    }

    ;(async () => {
      await nextReply() // 220 greeting
      await sendCmd(`EHLO xbuding.local`)
      await sendCmd('AUTH LOGIN')
      await sendCmd(Buffer.from(cfg.user, 'utf8').toString('base64'))
      await sendCmd(Buffer.from(cfg.pass, 'utf8').toString('base64'))
      await sendCmd(`MAIL FROM:<${fromAddr}>`)
      await sendCmd(`RCPT TO:<${to}>`)
      await sendCmd('DATA')
      await sendCmd(`${dotStuffed}\r\n.`)
      try { await sendCmd('QUIT') } catch {}
      done(null, { ok: true })
    })().catch(err => done(err))
  })
}

export function buildDeliveryEmailPayload(orderRow, origin = 'https://www.bxkaishop.com') {
  const snap = JSON.parse(orderRow.snapshot || '{}')
  const rawCode = String(orderRow.delivery_note || '').replace(/[；;]\s*自动发货\s+auto\s*$/i, '').trim()
  const pid = snap.productId || ''
  const prodName = snap.name || '数字订阅商品'
  const pkgName = snap.packageName || ''
  const amountYuan = (Number(orderRow.amount || 0) / 100).toFixed(2)
  const orderUrl = `${origin.replace(/\/+$/, '')}/orders/${orderRow.id}`

  const embeddedUrls = (rawCode.match(/https?:\/\/[^\s。，)<"'；;]+/gi) || [])
    .filter(u => !/chatgpt\.com\/api\/auth\/session|2fa\.(live|fun)/i.test(u))
  const isSessionCdk = ['p-2963', 'p-2961', 'p-2964', 'p-2965'].includes(pid) || /^ZC-[A-Z0-9-]+$/i.test(rawCode)
  const isFinishedAccount = /成品|账号/.test(prodName) && !/充值/.test(prodName)

  const portalUrl = embeddedUrls[0] || (isSessionCdk ? 'https://admallfb.xyz/zh' : isFinishedAccount ? 'https://2fa.live/' : '')
  const sessionUrl = isSessionCdk ? 'https://chatgpt.com/api/auth/session' : ''

  const subject = `【XBuding】发货通知：兑换码已发放（#${orderRow.id.slice(-6)}）`

  const stepsText = isSessionCdk
    ? [
        '1. 复制上方专属兑换码（CDK）。',
        `2. 电脑浏览器保持目标 ChatGPT 个人空间登录，打开 ${sessionUrl} 全选复制整段 JSON（Ctrl+A / Cmd+A）。`,
        `3. 打开自助兑换中心 ${portalUrl} ，验证兑换码后粘贴 1 份完整 Session JSON（切勿重复粘贴两次），点击预检提交约 1 分钟自动生效。`,
      ]
    : isFinishedAccount
      ? [
          '1. 复制上方账号、密码与 2FA 密钥字符串。',
          `2. 登录官网输入账号密码后，打开 ${portalUrl} 粘贴密钥生成 6 位动态码完成首登（固定纯净 IP 满 7 天后再改密码）。`,
        ]
      : [
          '1. 复制上方发放的兑换码 / 交付凭证。',
          ...(portalUrl ? [`2. 打开自助兑换入口 ${portalUrl} 按提示提交激活。`] : []),
          `3. 完整图文步骤与售后工单可随时访问订单页：${orderUrl}`,
        ]

  const text = [
    `您好，您在 XBuding 购买的「${prodName}${pkgName && pkgName !== prodName ? ` · ${pkgName}` : ''}」已自动发货！`,
    '',
    `订单编号：${orderRow.id}`,
    `实付金额：¥${amountYuan}`,
    `专属兑换码（CDK）/ 交付凭证：`,
    rawCode,
    '',
    '=== 自助兑换步骤 ===',
    ...stepsText,
    '',
    `订单详情与售后查询：${orderUrl}`,
  ].join('\n')

  const html = `<!doctype html>
<html lang="zh-CN">
<body style="margin:0;padding:24px 12px;background:#f7f8fa;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif;color:#0f172a;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden;">
    <div style="padding:18px 22px;background:#13684f;color:#ffffff;">
      <div style="font-size:12px;opacity:0.88;letter-spacing:0.06em;">XBUDING · 自动发货通知</div>
      <h1 style="margin:4px 0 0;font-size:18px;font-weight:700;">您的兑换码已发放</h1>
    </div>
    <div style="padding:20px 22px;">
      <p style="margin:0 0 14px;font-size:14px;color:#334155;line-height:1.6;">
        感谢购买 <strong>${escapeHtml(prodName)}</strong>${pkgName && pkgName !== prodName ? `（${escapeHtml(pkgName)}）` : ''}，订单已完成自动发卡：
      </p>
      <div style="padding:14px 16px;background:#f8f9fb;border:1px solid #dfe3ea;border-radius:10px;margin-bottom:16px;">
        <div style="font-size:12px;font-weight:700;color:#059669;margin-bottom:6px;">专属兑换码（CDK）/ 交付凭证</div>
        <div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:16px;font-weight:700;color:#0f172a;word-break:break-all;">${escapeHtml(rawCode)}</div>
      </div>
      <div style="padding:14px 16px;background:#f8f9fb;border:1px solid #eceef2;border-radius:10px;margin-bottom:16px;">
        <div style="font-size:13px;font-weight:700;color:#0f172a;margin-bottom:8px;">自助兑换激活步骤</div>
        <div style="font-size:13px;color:#334155;line-height:1.7;">
          ${stepsText.map(s => `<div style="margin-bottom:6px;">${escapeHtml(s)}</div>`).join('')}
        </div>
        <div style="margin-top:12px;">
          ${portalUrl ? `<a href="${escapeHtml(portalUrl)}" style="display:inline-block;padding:8px 14px;background:#16654e;color:#ffffff;text-decoration:none;border-radius:7px;font-size:13px;font-weight:600;margin-right:8px;">前往自助兑换中心</a>` : ''}
          ${sessionUrl ? `<a href="${escapeHtml(sessionUrl)}" style="display:inline-block;padding:8px 14px;background:#f1f3f6;color:#0f172a;text-decoration:none;border-radius:7px;font-size:13px;font-weight:600;border:1px solid #dfe3ea;">获取 ChatGPT Session</a>` : ''}
        </div>
      </div>
      <div style="font-size:12.5px;color:#64748b;line-height:1.6;border-top:1px solid #eceef2;padding-top:12px;">
        <div>订单编号：${escapeHtml(orderRow.id)} · 实付 ¥${escapeHtml(amountYuan)}</div>
        <div style="margin-top:4px;">订单详情与售后支持：<a href="${escapeHtml(orderUrl)}" style="color:#13684f;">${escapeHtml(orderUrl)}</a></div>
      </div>
    </div>
  </div>
</body>
</html>`

  return { subject, text, html }
}

export function createMailer(db, { config, origin = 'https://www.bxkaishop.com', fetchImpl = fetch, smtpSend = sendSmtpMail, now = Date.now } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS email_notifications (
      order_id TEXT PRIMARY KEY,
      recipient TEXT NOT NULL,
      mode TEXT NOT NULL,
      status TEXT NOT NULL,
      error TEXT,
      sent_at INTEGER NOT NULL
    );
  `)

  async function sendRaw({ to, subject, text, html }) {
    if (!config?.enabled) return { ok: false, skipped: true, reason: 'disabled' }
    if (config.mode === 'resend') {
      const res = await fetchImpl(`${config.baseUrl}/emails`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ from: config.from, to: [to], subject, text, html }),
        signal: AbortSignal.timeout(12000),
      })
      if (!res.ok) {
        const raw = await res.text().catch(() => '')
        throw new Error(`Resend HTTP ${res.status}: ${raw.slice(0, 200)}`)
      }
      return { ok: true }
    }
    return smtpSend(config, { to, subject, text, html })
  }

  async function sendOrderDelivered(orderId) {
    if (!config?.enabled) return { ok: false, skipped: true }
    const existing = db.prepare("SELECT status FROM email_notifications WHERE order_id=? AND status='sent'").get(orderId)
    if (existing) return { ok: true, duplicate: true }

    const orderRow = db.prepare('SELECT * FROM orders WHERE id=?').get(orderId)
    if (!orderRow || orderRow.fulfillment !== 'delivered' || !orderRow.delivery_note) {
      return { ok: false, skipped: true }
    }
    const snap = JSON.parse(orderRow.snapshot || '{}')
    if (snap.kind === 'agent_activation') return { ok: false, skipped: true }

    const to = String(orderRow.contact || '').trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return { ok: false, skipped: true }

    const payload = buildDeliveryEmailPayload(orderRow, origin)
    try {
      await sendRaw({ to, ...payload })
      db.prepare(`
        INSERT INTO email_notifications(order_id,recipient,mode,status,error,sent_at)
        VALUES (?,?,?,'sent',NULL,?)
        ON CONFLICT(order_id) DO UPDATE SET status='sent',error=NULL,sent_at=excluded.sent_at
      `).run(orderId, to, config.mode, now())
      return { ok: true }
    } catch (err) {
      db.prepare(`
        INSERT INTO email_notifications(order_id,recipient,mode,status,error,sent_at)
        VALUES (?,?,?,'failed',?,?)
        ON CONFLICT(order_id) DO UPDATE SET status='failed',error=excluded.error,sent_at=excluded.sent_at
      `).run(orderId, to, config.mode, String(err?.message || err).slice(0, 300), now())
      return { ok: false, error: err?.message || String(err) }
    }
  }

  function status() {
    return {
      enabled: Boolean(config?.enabled),
      mode: config?.mode || 'disabled',
      from: config?.from || null,
    }
  }

  return { config, sendRaw, sendOrderDelivered, status }
}
