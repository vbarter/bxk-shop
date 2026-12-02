import { createHmac } from 'node:crypto'

// Operator notifications (Telegram bot and/or signed generic JSON webhook).
// Never include buyer_info, passwords, full emails or wallet secrets in messages.

const KIND_ICONS = {
  'order.paid': '💰',
  'alert': '⚠️',
  'ticket.new': '💬',
  'refund.requested': '↩️',
  'review.pending': '📝',
  'system': 'ℹ️',
  'test': '✅',
}

export function maskEmail(value = '') {
  const s = String(value || '')
  const at = s.indexOf('@')
  if (at < 1) return s ? s.slice(0, 1) + '***' : ''
  return `${s.slice(0, 1)}***${s.slice(at)}`
}

export function notifierConfig(env = {}) {
  const telegramToken = (env.NOTIFY_TELEGRAM_BOT_TOKEN || '').trim()
  const telegramChatId = (env.NOTIFY_TELEGRAM_CHAT_ID || '').trim()
  const webhookUrl = (env.NOTIFY_WEBHOOK_URL || '').trim()
  const webhookSecret = (env.NOTIFY_WEBHOOK_SECRET || '').trim()

  if (telegramToken && !/^\d{5,}:[A-Za-z0-9_-]{20,}$/.test(telegramToken)) {
    throw new Error('NOTIFY_TELEGRAM_BOT_TOKEN format is invalid')
  }
  if ((telegramToken && !telegramChatId) || (!telegramToken && telegramChatId)) {
    throw new Error('NOTIFY_TELEGRAM_BOT_TOKEN and NOTIFY_TELEGRAM_CHAT_ID must be set together')
  }
  if (webhookUrl) {
    let u
    try { u = new URL(webhookUrl) } catch { throw new Error('NOTIFY_WEBHOOK_URL is not a valid URL') }
    if (u.protocol !== 'https:') throw new Error('NOTIFY_WEBHOOK_URL must use https://')
  }

  return {
    telegram: telegramToken ? { token: telegramToken, chatId: telegramChatId } : null,
    webhook: webhookUrl ? { url: webhookUrl, secret: webhookSecret } : null,
    enabled: !!(telegramToken || webhookUrl),
  }
}

export function createNotifier(env = {}, { fetchImpl = fetch, now = Date.now, siteName = '巴小卡AI小店', origin = '' } = {}) {
  const cfg = notifierConfig(env)
  const lastSent = new Map()
  let lastError = null
  let lastSuccessAt = null

  async function post(url, body, headers = {}) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 8000)
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body,
        signal: ctrl.signal,
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
    } finally {
      clearTimeout(timer)
    }
  }

  async function deliver(payload) {
    const tasks = []
    if (cfg.telegram) {
      const icon = KIND_ICONS[payload.kind] || '•'
      const text = [`${icon} [${siteName}] ${payload.title}`, ...payload.lines, payload.link || '']
        .filter(Boolean)
        .join('\n')
        .slice(0, 3800)
      tasks.push(post(
        `https://api.telegram.org/bot${cfg.telegram.token}/sendMessage`,
        JSON.stringify({ chat_id: cfg.telegram.chatId, text, disable_web_page_preview: true })
      ))
    }
    if (cfg.webhook) {
      const body = JSON.stringify({ site: siteName, ...payload })
      const headers = {}
      if (cfg.webhook.secret) {
        const ts = String(Math.floor(now() / 1000))
        headers['X-XBuding-Timestamp'] = ts
        headers['X-XBuding-Signature'] = createHmac('sha256', cfg.webhook.secret).update(`${ts}.${body}`).digest('hex')
      }
      tasks.push(post(cfg.webhook.url, body, headers))
    }
    const results = await Promise.allSettled(tasks)
    const failed = results.find(r => r.status === 'rejected')
    if (failed) {
      // Never log the bot token or webhook URL.
      lastError = String(failed.reason?.name === 'AbortError' ? 'timeout' : failed.reason?.message || 'send failed').slice(0, 120)
      throw new Error(lastError)
    }
    lastError = null
    lastSuccessAt = now()
  }

  /**
   * Fire-and-forget. `dedupeKey` suppresses repeats of the same key within `throttleMs`.
   */
  function send(kind, title, lines = [], { dedupeKey = null, throttleMs = 10 * 60 * 1000, path = '' } = {}) {
    if (!cfg.enabled) return Promise.resolve(false)
    if (dedupeKey) {
      const prev = lastSent.get(dedupeKey)
      if (prev && now() - prev < throttleMs) return Promise.resolve(false)
      lastSent.set(dedupeKey, now())
      if (lastSent.size > 2000) lastSent.delete(lastSent.keys().next().value)
    }
    const payload = {
      kind,
      title: String(title).slice(0, 200),
      lines: lines.filter(Boolean).map(l => String(l).slice(0, 300)),
      link: origin && path ? origin + path : '',
      at: new Date(now()).toISOString(),
    }
    return deliver(payload)
      .then(() => true)
      .catch(err => {
        console.error('Operator notification failed:', err.message)
        return false
      })
  }

  return {
    enabled: cfg.enabled,
    channels: [cfg.telegram ? 'telegram' : null, cfg.webhook ? 'webhook' : null].filter(Boolean),
    status: () => ({ enabled: cfg.enabled, channels: [cfg.telegram ? 'telegram' : null, cfg.webhook ? 'webhook' : null].filter(Boolean), lastError, lastSuccessAt }),
    send,
    sendNow: (kind, title, lines = [], opts = {}) => {
      if (!cfg.enabled) return Promise.reject(Object.assign(new Error('尚未配置运营通知渠道（Telegram 或 Webhook）'), { status: 409 }))
      return deliver({
        kind,
        title: String(title).slice(0, 200),
        lines: lines.filter(Boolean).map(l => String(l).slice(0, 300)),
        link: origin && opts.path ? origin + opts.path : '',
        at: new Date(now()).toISOString(),
      }).catch(err => {
        throw Object.assign(new Error(`通知发送失败：${err.message}`), { status: 502 })
      })
    },
  }
}
