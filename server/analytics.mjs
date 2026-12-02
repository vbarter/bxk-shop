import crypto from 'node:crypto'
import { transaction } from './database.mjs'

export const VALID_ANALYTICS_EVENT_TYPES = new Set([
  'pageview',
  'product_view',
  'order_create',
  'payment_action',
  'order_paid',
  'code_copy',
  'agent_action',
  'search',
  'support_click',
])

export const EVENT_TYPE_LABELS = {
  pageview: '页面访问',
  product_view: '浏览商品规格',
  order_create: '发起下单',
  payment_action: '支付渠道点击',
  order_paid: '付款成交',
  code_copy: '复制卡密/地址',
  agent_action: '代理与分店',
  search: '站内搜索',
  support_click: '客服与教程',
}

const CONVERSION_EVENT_TYPES = new Set([
  'order_create',
  'payment_action',
  'order_paid',
])

const INTENT_EVENT_TYPES = new Set([
  'product_view',
  'code_copy',
  'search',
  'support_click',
  'agent_action',
  'order_create',
  'payment_action',
  'order_paid',
])

export const CATEGORY_META_MAP = {
  chatgpt: { label: 'ChatGPT 充号', color: '#10b981' },
  claude: { label: 'Claude 订阅', color: '#f59e0b' },
  gemini: { label: 'Gemini 订阅', color: '#0ea5e9' },
  grok: { label: 'Grok / X 会员', color: '#6366f1' },
  agent: { label: '代理与分店', color: '#8b5cf6' },
  orders: { label: '查单与收银台', color: '#06b6d4' },
  help: { label: '教程与客服', color: '#ec4899' },
  home: { label: '商城首页', color: '#14b8a6' },
}

export const COUNTRY_NAME_MAP = {
  CN: '中国大陆',
  HK: '中国香港',
  TW: '中国台湾',
  MO: '中国澳门',
  US: '美国',
  JP: '日本',
  SG: '新加坡',
  KR: '韩国',
  GB: '英国',
  UK: '英国',
  DE: '德国',
  NL: '荷兰',
  FR: '法国',
  CA: '加拿大',
  AU: '澳大利亚',
  MY: '马来西亚',
  TH: '泰国',
  VN: '越南',
  PH: '菲律宾',
  ID: '印度尼西亚',
  IN: '印度',
  RU: '俄罗斯',
  CH: '瑞士',
  SE: '瑞典',
  AE: '阿联酋',
}

const BOT_UA_RE =
  /bot|spider|crawler|slurp|curl|wget|python-requests|httpx|aiohttp|headless|lighthouse|pingdom|uptimerobot|censys|zgrab|go-http-client|bytespider|semrush|ahrefs|mj12bot/i

export function shanghaiDateKey(date = new Date()) {
  const shifted = new Date(date.getTime() + 8 * 3600 * 1000)
  return shifted.toISOString().slice(0, 10)
}

export function shanghaiHourKey(date = new Date()) {
  const shifted = new Date(date.getTime() + 8 * 3600 * 1000)
  return shifted.getUTCHours()
}

export function parseUserAgent(uaRaw) {
  const ua = String(uaRaw || '').trim()
  if (!ua) {
    return { isBot: true, deviceType: 'desktop', osName: 'Unknown', browserName: 'Unknown' }
  }
  const isBot = BOT_UA_RE.test(ua)

  let deviceType = 'desktop'
  if (/ipad|tablet|playbook|silk|(android(?!.*mobile))/i.test(ua)) {
    deviceType = 'tablet'
  } else if (/mobile|iphone|ipod|android.*mobile|iemobile|opera mini|harmonyos/i.test(ua)) {
    deviceType = 'mobile'
  }

  let osName = 'Other'
  if (/iphone|ipad|ipod/i.test(ua)) osName = 'iOS'
  else if (/android/i.test(ua)) osName = 'Android'
  else if (/harmonyos/i.test(ua)) osName = 'HarmonyOS'
  else if (/mac os x|macintosh/i.test(ua)) osName = 'macOS'
  else if (/windows nt/i.test(ua)) osName = 'Windows'
  else if (/cros/i.test(ua)) osName = 'ChromeOS'
  else if (/linux|ubuntu|debian|fedora/i.test(ua)) osName = 'Linux'

  let browserName = 'Other'
  if (/micromessenger/i.test(ua)) browserName = 'WeChat'
  else if (/alipayclient/i.test(ua)) browserName = 'Alipay'
  else if (/telegram/i.test(ua)) browserName = 'Telegram'
  else if (/twitter|x-client/i.test(ua)) browserName = 'X App'
  else if (/edg\/|edga\/|edgios\//i.test(ua)) browserName = 'Edge'
  else if (/opr\/|opera/i.test(ua)) browserName = 'Opera'
  else if (/brave/i.test(ua)) browserName = 'Brave'
  else if (/firefox|fxios/i.test(ua)) browserName = 'Firefox'
  else if (/chrome|crios|chromium/i.test(ua)) browserName = 'Chrome'
  else if (/safari/i.test(ua)) browserName = 'Safari'

  return { isBot, deviceType, osName, browserName }
}

export function inferCountryFromTimezone(tz, acceptLang) {
  const cleanTz = String(tz || '').trim()
  if (cleanTz) {
    if (/^Asia\/(Shanghai|Chongqing|Harbin|Urumqi)$/i.test(cleanTz)) return 'CN'
    if (/^Asia\/Hong_Kong$/i.test(cleanTz)) return 'HK'
    if (/^Asia\/Taipei$/i.test(cleanTz)) return 'TW'
    if (/^Asia\/Macau$/i.test(cleanTz)) return 'MO'
    if (/^Asia\/Tokyo$/i.test(cleanTz)) return 'JP'
    if (/^Asia\/Seoul$/i.test(cleanTz)) return 'KR'
    if (/^Asia\/Singapore$/i.test(cleanTz)) return 'SG'
    if (/^Asia\/Kuala_Lumpur$/i.test(cleanTz)) return 'MY'
    if (/^Asia\/Bangkok$/i.test(cleanTz)) return 'TH'
    if (/^Asia\/Ho_Chi_Minh$/i.test(cleanTz)) return 'VN'
    if (/^Asia\/Manila$/i.test(cleanTz)) return 'PH'
    if (/^America\/(Toronto|Vancouver|Montreal)$/i.test(cleanTz)) return 'CA'
    if (/^America\//i.test(cleanTz)) return 'US'
    if (/^Europe\/London$/i.test(cleanTz)) return 'GB'
    if (/^Europe\/Berlin$/i.test(cleanTz)) return 'DE'
    if (/^Europe\/Amsterdam$/i.test(cleanTz)) return 'NL'
    if (/^Europe\/Paris$/i.test(cleanTz)) return 'FR'
    if (/^Australia\//i.test(cleanTz)) return 'AU'
  }
  const lang = String(acceptLang || '').toLowerCase()
  if (lang.startsWith('zh-hk')) return 'HK'
  if (lang.startsWith('zh-tw')) return 'TW'
  if (lang.startsWith('zh')) return 'CN'
  if (lang.startsWith('ja')) return 'JP'
  if (lang.startsWith('ko')) return 'KR'
  return ''
}

export function cleanClientIp(rawIp) {
  let ip = String(rawIp || '').split(',')[0].trim()
  if (!ip) return ''
  if (ip.startsWith('::ffff:')) ip = ip.slice(7)
  if (ip === '::1' || ip === '127.0.0.1') return '127.0.0.1'
  if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(ip)) ip = ip.split(':')[0]
  return ip.slice(0, 45)
}

export function inferBrandCategoryFromText(text) {
  const s = String(text || '').toLowerCase()
  if (s.includes('claude') || s.includes('anthropic')) return 'claude'
  if (s.includes('gemini') || s.includes('google')) return 'gemini'
  if (s.includes('grok') || s.includes('supergrok') || /\bx\b/.test(s)) return 'grok'
  if (s.includes('chatgpt') || s.includes('openai') || s.includes('gpt') || s.includes('plus') || s.includes('pro')) {
    return 'chatgpt'
  }
  return ''
}

export function normalizeReferrerDomain(referrer, selfHostname = 'www.bxkaishop.com') {
  const clean = String(referrer || '').trim()
  if (!clean) return '直接访问'
  try {
    const parsed = new URL(clean)
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
    const cleanSelf = String(selfHostname || 'www.bxkaishop.com').toLowerCase().replace(/^www\./, '')
    if (!host || host === cleanSelf || host === 'localhost' || host === '127.0.0.1') {
      return '站内流转'
    }
    if (host === 't.co' || host === 'x.com' || host.endsWith('.x.com') || host.includes('twitter.com')) {
      return 'X (Twitter)'
    }
    if (host === 't.me' || host.includes('telegram.org') || host.includes('tdesktop')) {
      return 'Telegram'
    }
    if (host.includes('google.')) return 'Google 搜索'
    if (host.includes('bing.com')) return 'Bing 搜索'
    if (host.includes('baidu.com')) return '百度搜索'
    if (host.includes('duckduckgo.com')) return 'DuckDuckGo'
    if (host === 'linux.do') return 'LINUX DO'
    if (host.includes('nodeseek.com')) return 'NodeSeek'
    if (host.includes('hostloc.com')) return 'HostLoc'
    if (host.includes('v2ex.com')) return 'V2EX'
    if (host.includes('github.com')) return 'GitHub'
    if (host.includes('16688.com.cn')) return '1688 合作店铺'
    if (cleanSelf && host.endsWith('.' + cleanSelf)) return `本站 (${host})`
    return host.slice(0, 60)
  } catch {
    return '直接访问'
  }
}

function parseMetaObject(raw) {
  if (typeof raw !== 'string' || !raw) return {}
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
  } catch {
    /* ignore */
  }
  return {}
}

function toShareItems(map, limit = 8) {
  const entries = Array.from(map.entries())
    .map(([key, v]) => ({ key, ...v }))
    .filter(x => x.count > 0)
    .sort((a, b) => b.count - a.count)
  const total = entries.reduce((acc, x) => acc + x.count, 0) || 1
  return entries.slice(0, limit).map(item => ({
    key: item.key,
    label: item.label,
    count: item.count,
    pct: Math.round((item.count / total) * 1000) / 10,
    color: item.color,
  }))
}

export function parseCookiePair(cookieHeader) {
  const raw = String(cookieHeader || '')
  const vid = /(?:^|;\s*)xb_vid=([A-Za-z0-9_-]{3,48})(?:;|$)/.exec(raw)?.[1] || ''
  const sid = /(?:^|;\s*)xb_sid=([A-Za-z0-9_-]{3,48})(?:;|$)/.exec(raw)?.[1] || ''
  return { vid, sid }
}

export function createAnalytics(db, options = {}) {
  const getProducts = typeof options.products === 'function' ? options.products : () => []
  const clock = typeof options.now === 'function' ? options.now : () => Date.now()
  const selfHostname = options.selfHostname || 'www.bxkaishop.com'
  let insertCounterSincePrune = 0

  function findProductById(prodId) {
    if (!prodId) return null
    return getProducts().find(p => p.id === prodId) || null
  }

  function derivePageLabel(pagePath) {
    const p = String(pagePath || '/').trim()
    const cleanPath = p.split('?')[0].split('#')[0] || '/'
    if (cleanPath === '/') return '首页 · AI 订阅商城'
    const prodMatch = /^\/(?:s\/[^/]+\/)?products\/([^/?#]+)/.exec(cleanPath)
    if (prodMatch) {
      const prod = findProductById(prodMatch[1])
      return prod ? `商品详情 · ${prod.name.slice(0, 36)}` : `商品详情 · ${prodMatch[1]}`
    }
    if (cleanPath === '/agent') return '代理中心 · 供货价目表'
    if (cleanPath === '/agent/shop') return '代理分店工作台'
    if (cleanPath.startsWith('/s/')) return `认证分店 · ${cleanPath.slice(3).split('/')[0]}`
    if (cleanPath === '/orders') return '订单查询页'
    if (cleanPath.startsWith('/orders/')) return `订单收银台 · ${cleanPath.slice(8, 22)}`
    if (cleanPath === '/help') return '充值教程与说明'
    if (cleanPath === '/login') return '账户登录 / 注册'
    if (cleanPath === '/account') return '个人安全中心'
    if (cleanPath === '/terms') return '服务条款'
    if (cleanPath === '/privacy') return '隐私政策'
    return cleanPath.slice(0, 80)
  }

  function deriveCategory(pagePath, explicitCategory, eventName, targetSlug) {
    const exp = String(explicitCategory || '').trim().toLowerCase()
    if (exp && CATEGORY_META_MAP[exp]) return exp

    const cleanPath = String(pagePath || '/').split('?')[0].toLowerCase()
    const prodMatch = /^\/(?:s\/[^/]+\/)?products\/([^/?#]+)/.exec(String(pagePath || ''))
    if (prodMatch) {
      const prod = findProductById(prodMatch[1])
      const brandCat = inferBrandCategoryFromText(prod?.name || eventName || targetSlug)
      if (brandCat) return brandCat
    }
    const textBrand = inferBrandCategoryFromText(`${eventName || ''} ${targetSlug || ''}`)
    if (textBrand) return textBrand

    if (cleanPath.startsWith('/agent') || cleanPath.startsWith('/s/')) return 'agent'
    if (cleanPath.startsWith('/orders')) return 'orders'
    if (cleanPath.startsWith('/help') || cleanPath === '/terms' || cleanPath === '/privacy') return 'help'
    return 'home'
  }

  function extractClientMeta(req, clientOpts = {}) {
    const now = clientOpts.now || new Date(clock())
    const headers = req?.headers || {}
    const ua = String(headers['user-agent'] || '')
    const parsedUa = parseUserAgent(ua)

    const rawIp =
      headers['cf-connecting-ip'] ||
      headers['x-real-ip'] ||
      headers['x-forwarded-for'] ||
      req?.socket?.remoteAddress ||
      ''
    const ipMasked = cleanClientIp(rawIp)

    const headerCountry = String(
      headers['cf-ipcountry'] ||
      headers['x-vercel-ip-country'] ||
      headers['x-country-code'] ||
      ''
    ).trim().toUpperCase()
    const validHeaderCountry =
      headerCountry && headerCountry !== 'XX' && headerCountry !== 'T1' && headerCountry.length === 2
        ? headerCountry
        : ''
    const country = validHeaderCountry || inferCountryFromTimezone(clientOpts.timezone, headers['accept-language'])

    const dateKey = shanghaiDateKey(now)
    const hashSeed = `${ipMasked || '0.0.0.0'}|${ua.slice(0, 160)}`
    const fallbackVid = `v_${crypto.createHash('sha256').update(hashSeed).digest('hex').slice(0, 10)}`
    const fallbackSid = `s_${crypto.createHash('sha256').update(`${dateKey}|${shanghaiHourKey(now)}|${hashSeed}`).digest('hex').slice(0, 10)}`

    const cookies = parseCookiePair(headers.cookie)
    const cleanVid = String(cookies.vid || clientOpts.visitorId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)
    const cleanSid = String(cookies.sid || clientOpts.sessionId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)

    return {
      visitorId: cleanVid || fallbackVid,
      sessionId: cleanSid || fallbackSid,
      ipMasked,
      country,
      deviceType: parsedUa.deviceType,
      osName: parsedUa.osName,
      browserName: parsedUa.browserName,
      isBot: parsedUa.isBot,
    }
  }

  function getPublicStats(now = new Date(clock())) {
    const todayKey = shanghaiDateKey(now)
    const totals = db.prepare('SELECT COALESCE(SUM(pv_count),0) AS pv, COALESCE(SUM(uv_count),0) AS uv FROM daily_visits').get()
    const today = db.prepare('SELECT pv_count, uv_count FROM daily_visits WHERE date_key=?').get(todayKey)
    return {
      totalVisits: Number(totals?.pv || 0),
      totalVisitors: Number(totals?.uv || 0),
      todayVisits: Number(today?.pv_count || 0),
      todayVisitors: Number(today?.uv_count || 0),
    }
  }

  function recordEvent(input) {
    const now = input.now instanceof Date ? input.now : new Date(clock())
    const nowIso = now.toISOString()
    const dateKey = shanghaiDateKey(now)
    const hourKey = shanghaiHourKey(now)

    const eventType = VALID_ANALYTICS_EVENT_TYPES.has(input.eventType) ? input.eventType : 'pageview'
    const visitorId = String(input.visitorId || '').trim().slice(0, 48) || `v_anon_${hourKey}`
    const sessionId = String(input.sessionId || '').trim().slice(0, 48) || `s_${visitorId}`
    const pagePath = (String(input.pagePath || '/').trim() || '/').slice(0, 240)
    if (pagePath.startsWith('/admin')) {
      return getPublicStats(now)
    }
    const targetSlug = String(input.targetSlug || '').trim().slice(0, 120)
    const eventName = (String(input.eventName || '').trim() || derivePageLabel(pagePath)).slice(0, 160)
    const category = deriveCategory(pagePath, input.category, eventName, targetSlug)
    const referrer = String(input.referrer || '').trim().slice(0, 300)
    const utmSource = String(input.utmSource || '').trim().slice(0, 80)
    const referrerDomain = utmSource ? `UTM: ${utmSource}` : normalizeReferrerDomain(referrer, selfHostname)
    const ipMasked = String(input.ipMasked || '').trim().slice(0, 45)
    const country = String(input.country || '').trim().toUpperCase().slice(0, 8)
    const deviceType = input.deviceType === 'mobile' || input.deviceType === 'tablet' ? input.deviceType : 'desktop'
    const osName = String(input.osName || 'Other').trim().slice(0, 32)
    const browserName = String(input.browserName || 'Other').trim().slice(0, 32)
    const screenSize = String(input.screenSize || '').trim().slice(0, 24)
    const metaJson = input.meta && typeof input.meta === 'object' ? JSON.stringify(input.meta).slice(0, 600) : '{}'

    transaction(db, () => {
      db.prepare(`
        INSERT INTO analytics_events (
          visitor_id, session_id, event_type, event_name, page_path, target_slug,
          category, referrer, referrer_domain, utm_source, ip_masked, country,
          device_type, os_name, browser_name, screen_size, meta_json,
          date_key, hour_key, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        visitorId,
        sessionId,
        eventType,
        eventName,
        pagePath,
        targetSlug,
        category,
        referrer,
        referrerDomain,
        utmSource,
        ipMasked,
        country,
        deviceType,
        osName,
        browserName,
        screenSize,
        metaJson,
        dateKey,
        hourKey,
        nowIso
      )

      const insUv = db.prepare(`
        INSERT OR IGNORE INTO daily_unique_visitors (date_key, visitor_id, first_seen_at)
        VALUES (?, ?, ?)
      `).run(dateKey, visitorId, nowIso)
      const isNewUv = Number(insUv.changes || 0) > 0

      if (eventType === 'pageview') {
        db.prepare(`
          INSERT INTO daily_visits (date_key, pv_count, uv_count) VALUES (?, 1, 1)
          ON CONFLICT(date_key) DO UPDATE SET
            pv_count = pv_count + 1,
            uv_count = CASE
              WHEN ? = 1 THEN uv_count + 1
              WHEN uv_count = 0 THEN 1
              ELSE uv_count
            END
        `).run(dateKey, isNewUv ? 1 : 0)
      } else if (isNewUv) {
        db.prepare(`
          INSERT INTO daily_visits (date_key, pv_count, uv_count) VALUES (?, 1, 1)
          ON CONFLICT(date_key) DO UPDATE SET uv_count = uv_count + 1
        `).run(dateKey)
      }

      insertCounterSincePrune += 1
      if (insertCounterSincePrune >= 500) {
        insertCounterSincePrune = 0
        db.prepare(`
          DELETE FROM analytics_events
          WHERE id NOT IN (SELECT id FROM analytics_events ORDER BY id DESC LIMIT 50000)
        `).run()
      }
    })

    return getPublicStats(now)
  }

  function recordServerOrderEvent(req, eventType, orderRow, extraMeta = {}) {
    try {
      if (!orderRow) return
      const snap = typeof orderRow.snapshot === 'string' ? JSON.parse(orderRow.snapshot || '{}') : (orderRow.snapshot || {})
      const client = req ? extractClientMeta(req) : null
      if (client?.isBot && req?.headers?.['user-agent']) return

      const fallbackVid = `u_${crypto.createHash('sha256').update(String(orderRow.user_id || orderRow.id)).digest('hex').slice(0, 10)}`
      const prodName = snap.name || 'AI 订阅商品'
      const packName = snap.packageName ? ` · ${snap.packageName}` : ''
      const amountYuan = ((Number(orderRow.amount || 0)) / 100).toFixed(2)
      const labelPrefix = eventType === 'order_paid' ? '付款成功' : '发起订单'

      recordEvent({
        visitorId: client?.visitorId || fallbackVid,
        sessionId: client?.sessionId || `s_${fallbackVid}`,
        eventType,
        eventName: `${labelPrefix} · ${prodName}${packName} (¥${amountYuan})`,
        pagePath: `/orders/${orderRow.id}`,
        targetSlug: snap.skuKey || snap.packageId || snap.productId || orderRow.id,
        category: snap.kind === 'agent_activation' ? 'agent' : inferBrandCategoryFromText(prodName) || 'orders',
        referrer: String(req?.headers?.referer || ''),
        ipMasked: client?.ipMasked || '',
        country: client?.country || '',
        deviceType: client?.deviceType || 'desktop',
        osName: client ? client.osName : 'Unknown',
        browserName: client ? client.browserName : 'Unknown',
        meta: {
          orderId: orderRow.id,
          amountCents: Number(orderRow.amount || 0),
          ...extraMeta,
        },
      })
    } catch {
      /* Analytics must never block order/payment flow */
    }
  }

  function backfillHistoricalOrdersOnce() {
    try {
      const done = db.prepare("SELECT value FROM operational_settings WHERE key='analytics_backfilled_v1'").get()?.value
      if (done === 'true') return

      const orders = db.prepare('SELECT id, user_id, snapshot, amount, payment, created_at FROM orders ORDER BY created_at ASC LIMIT 2000').all()
      transaction(db, () => {
        for (const row of orders) {
          const dt = new Date(row.created_at)
          if (Number.isNaN(dt.getTime())) continue
          let snap = {}
          try { snap = JSON.parse(row.snapshot || '{}') } catch {}
          const vid = `u_${crypto.createHash('sha256').update(String(row.user_id || row.id)).digest('hex').slice(0, 10)}`
          const prodName = snap.name || 'AI 订阅商品'
          const packName = snap.packageName ? ` · ${snap.packageName}` : ''
          const amountYuan = ((Number(row.amount || 0)) / 100).toFixed(2)
          const cat = snap.kind === 'agent_activation' ? 'agent' : (inferBrandCategoryFromText(prodName) || 'orders')
          const dateKey = shanghaiDateKey(dt)
          const hourKey = shanghaiHourKey(dt)

          db.prepare(`
            INSERT INTO analytics_events (
              visitor_id, session_id, event_type, event_name, page_path, target_slug,
              category, referrer, referrer_domain, utm_source, ip_masked, country,
              device_type, os_name, browser_name, screen_size, meta_json,
              date_key, hour_key, created_at
            ) VALUES (?, ?, 'order_create', ?, ?, ?, ?, '', '历史订单归档', '', '', '', 'desktop', 'Unknown', 'Unknown', '', ?, ?, ?, ?)
          `).run(
            vid,
            `s_${vid}`,
            `发起订单 · ${prodName}${packName} (¥${amountYuan})`,
            `/orders/${row.id}`,
            snap.skuKey || snap.packageId || snap.productId || row.id,
            cat,
            JSON.stringify({ orderId: row.id, amountCents: Number(row.amount || 0), backfilled: true }),
            dateKey,
            hourKey,
            dt.toISOString()
          )

          const insUv = db.prepare('INSERT OR IGNORE INTO daily_unique_visitors (date_key, visitor_id, first_seen_at) VALUES (?, ?, ?)').run(dateKey, vid, dt.toISOString())
          const isNew = Number(insUv.changes || 0) > 0
          db.prepare(`
            INSERT INTO daily_visits (date_key, pv_count, uv_count) VALUES (?, 2, 1)
            ON CONFLICT(date_key) DO UPDATE SET
              pv_count = pv_count + 2,
              uv_count = uv_count + ?
          `).run(dateKey, isNew ? 1 : 0)

          if (row.payment === 'paid') {
            const payRow = db.prepare('SELECT channel, created_at FROM payments WHERE order_id=? LIMIT 1').get(row.id)
            const payDt = payRow?.created_at ? new Date(payRow.created_at) : dt
            const validPayDt = Number.isNaN(payDt.getTime()) ? dt : payDt
            db.prepare(`
              INSERT INTO analytics_events (
                visitor_id, session_id, event_type, event_name, page_path, target_slug,
                category, referrer, referrer_domain, utm_source, ip_masked, country,
                device_type, os_name, browser_name, screen_size, meta_json,
                date_key, hour_key, created_at
              ) VALUES (?, ?, 'order_paid', ?, ?, ?, ?, '', '历史订单归档', '', '', '', 'desktop', 'Unknown', 'Unknown', '', ?, ?, ?, ?)
            `).run(
              vid,
              `s_${vid}`,
              `付款成功 · ${prodName}${packName} (¥${amountYuan})`,
              `/orders/${row.id}`,
              snap.skuKey || snap.packageId || snap.productId || row.id,
              cat,
              JSON.stringify({ orderId: row.id, channel: payRow?.channel || '', amountCents: Number(row.amount || 0), backfilled: true }),
              shanghaiDateKey(validPayDt),
              shanghaiHourKey(validPayDt),
              validPayDt.toISOString()
            )
          }
        }
        db.prepare("INSERT INTO operational_settings(key,value) VALUES ('analytics_backfilled_v1','true') ON CONFLICT(key) DO UPDATE SET value='true'").run()
      })
    } catch {
      /* ignore backfill errors */
    }
  }

  function mapEventRow(row) {
    return {
      id: Number(row.id),
      visitorId: String(row.visitor_id || ''),
      sessionId: String(row.session_id || ''),
      eventType: VALID_ANALYTICS_EVENT_TYPES.has(row.event_type) ? row.event_type : 'pageview',
      eventName: String(row.event_name || ''),
      pagePath: String(row.page_path || '/'),
      targetSlug: String(row.target_slug || ''),
      category: String(row.category || 'home'),
      referrer: String(row.referrer || ''),
      referrerDomain: String(row.referrer_domain || '直接访问'),
      utmSource: String(row.utm_source || ''),
      ipMasked: String(row.ip_masked || ''),
      country: String(row.country || ''),
      deviceType: row.device_type === 'mobile' || row.device_type === 'tablet' ? row.device_type : 'desktop',
      osName: String(row.os_name || 'Other'),
      browserName: String(row.browser_name || 'Other'),
      screenSize: String(row.screen_size || ''),
      meta: parseMetaObject(row.meta_json),
      createdAt: String(row.created_at || ''),
    }
  }

  function queryOverview(queryOpts = {}) {
    const now = queryOpts.now instanceof Date ? queryOpts.now : new Date(clock())
    const range = ['24h', '7d', '14d', '30d'].includes(queryOpts.range) ? queryOpts.range : '7d'
    const daysCount = range === '24h' ? 1 : range === '14d' ? 14 : range === '30d' ? 30 : 7
    const todayKey = shanghaiDateKey(now)
    const yesterdayKey = shanghaiDateKey(new Date(now.getTime() - 24 * 3600 * 1000))
    const cutoffIso = new Date(now.getTime() - (range === '24h' ? 24 : daysCount * 24) * 3600 * 1000).toISOString()
    const startDateKey = shanghaiDateKey(new Date(now.getTime() - (daysCount - 1) * 24 * 3600 * 1000))

    // 1. Live online visitors (last 5 minutes)
    const fiveMinAgoIso = new Date(now.getTime() - 5 * 60 * 1000).toISOString()
    const liveRow = db.prepare(`
      SELECT COUNT(DISTINCT visitor_id) AS cnt
      FROM analytics_events
      WHERE created_at >= ? AND visitor_id != '' AND os_name != 'Unknown'
    `).get(fiveMinAgoIso)

    // 2. All-time & daily PV/UV
    const allTimeVisitsRow = db.prepare(`
      SELECT COALESCE(SUM(pv_count), 0) AS total_pv, COALESCE(SUM(uv_count), 0) AS total_uv
      FROM daily_visits
    `).get()

    const dailyRows = db.prepare(`
      SELECT date_key, pv_count, uv_count
      FROM daily_visits
      WHERE date_key >= ?
      ORDER BY date_key ASC
    `).all(shanghaiDateKey(new Date(now.getTime() - 31 * 24 * 3600 * 1000)))
    const dailyMap = new Map(dailyRows.map(r => [r.date_key, r]))
    const todayVisit = dailyMap.get(todayKey)
    const yesterdayVisit = dailyMap.get(yesterdayKey)

    const totalOrdersAllTimeRow = db.prepare('SELECT COUNT(*) AS total_orders, SUM(CASE WHEN payment=\'paid\' THEN 1 ELSE 0 END) AS paid_orders FROM orders').get()
    const totalConversionsAllTime = Number(totalOrdersAllTimeRow?.total_orders || 0)
    const totalPaidOrdersAllTime = Number(totalOrdersAllTimeRow?.paid_orders || 0)

    // 3. Events in range
    const rangeEvents = range === '24h'
      ? db.prepare('SELECT * FROM analytics_events WHERE created_at >= ? ORDER BY created_at DESC').all(cutoffIso)
      : db.prepare('SELECT * FROM analytics_events WHERE date_key >= ? ORDER BY created_at DESC').all(startDateKey)

    const uniqueVisitorsInRange = new Set()
    const uniqueSessionsInRange = new Set()
    const engagedVisitors = new Set()
    const intentVisitors = new Set()
    const convertedVisitors = new Set()
    const visitorEventCounts = new Map()

    let eventPvCount = 0
    let rangeConversions = 0
    let todayConversions = 0
    let rangePaidCount = 0
    let rangeInteractions = 0
    let rangeCodeCopies = 0

    const hourlyBuckets = Array.from({ length: 24 }, (_, h) => ({
      hour: `${String(h).padStart(2, '0')}:00`,
      pv: 0,
      clicks: 0,
    }))

    const categoryMap = new Map()
    for (const [k, meta] of Object.entries(CATEGORY_META_MAP)) {
      categoryMap.set(k, { label: meta.label, count: 0, color: meta.color })
    }

    const eventTypeCounts = new Map()
    for (const t of VALID_ANALYTICS_EVENT_TYPES) {
      eventTypeCounts.set(t, 0)
    }

    const pageMap = new Map()
    const referrerMap = new Map()
    const deviceMap = new Map()
    const osMap = new Map()
    const browserMap = new Map()
    const countryMap = new Map()
    const targetMap = new Map()
    const searchKeywordMap = new Map()

    const dayEventBucket = new Map()
    const hour24Bucket = new Map()

    if (range === '24h') {
      for (let i = 23; i >= 0; i--) {
        const slotDate = new Date(now.getTime() - i * 3600 * 1000)
        const dKey = shanghaiDateKey(slotDate)
        const hKey = shanghaiHourKey(slotDate)
        const bucketKey = `${dKey}-${String(hKey).padStart(2, '0')}`
        hour24Bucket.set(bucketKey, {
          label: `${String(hKey).padStart(2, '0')}:00`,
          fullDate: `${dKey.slice(5)} ${String(hKey).padStart(2, '0')}:00`,
          pv: 0,
          visitors: new Set(),
          clicks: 0,
          events: 0,
        })
      }
    } else {
      for (let i = daysCount - 1; i >= 0; i--) {
        const slotDate = new Date(now.getTime() - i * 24 * 3600 * 1000)
        const dKey = shanghaiDateKey(slotDate)
        dayEventBucket.set(dKey, {
          pv: 0,
          visitors: new Set(),
          clicks: 0,
          events: 0,
        })
      }
    }

    const DEVICE_LABELS = {
      desktop: { label: '桌面端 (PC / Mac)', color: '#10b981' },
      mobile: { label: '手机端 (Mobile)', color: '#0ea5e9' },
      tablet: { label: '平板端 (Tablet)', color: '#f59e0b' },
    }

    for (const raw of rangeEvents) {
      const ev = mapEventRow(raw)
      const dKey = String(raw.date_key || '')
      const hKey = Number(raw.hour_key ?? 0)

      if (ev.visitorId) {
        uniqueVisitorsInRange.add(ev.visitorId)
        visitorEventCounts.set(ev.visitorId, (visitorEventCounts.get(ev.visitorId) || 0) + 1)
      }
      if (ev.sessionId) uniqueSessionsInRange.add(ev.sessionId)

      eventTypeCounts.set(ev.eventType, (eventTypeCounts.get(ev.eventType) || 0) + 1)

      const isConversion = CONVERSION_EVENT_TYPES.has(ev.eventType)
      if (ev.eventType === 'pageview') {
        eventPvCount += 1
        if (hKey >= 0 && hKey < 24) hourlyBuckets[hKey].pv += 1
        const normPath = ev.pagePath.split('&utm_')[0].split('?utm_')[0] || '/'
        const existingPage = pageMap.get(normPath) || {
          label: derivePageLabel(normPath),
          pv: 0,
          visitors: new Set(),
        }
        existingPage.pv += 1
        if (ev.visitorId) existingPage.visitors.add(ev.visitorId)
        pageMap.set(normPath, existingPage)
      } else {
        rangeInteractions += 1
      }

      if (ev.eventType === 'code_copy') rangeCodeCopies += 1
      if (ev.eventType === 'order_paid') rangePaidCount += 1

      if (isConversion) {
        rangeConversions += 1
        if (dKey === todayKey) todayConversions += 1
        if (hKey >= 0 && hKey < 24) hourlyBuckets[hKey].clicks += 1
        if (ev.visitorId) convertedVisitors.add(ev.visitorId)
      }

      if (INTENT_EVENT_TYPES.has(ev.eventType) && ev.visitorId) {
        intentVisitors.add(ev.visitorId)
      }

      const catKey = CATEGORY_META_MAP[ev.category] ? ev.category : 'home'
      categoryMap.get(catKey).count += 1

      if (ev.referrerDomain && ev.referrerDomain !== '站内流转' && ev.referrerDomain !== '历史订单归档') {
        const refEntry = referrerMap.get(ev.referrerDomain) || { label: ev.referrerDomain, count: 0 }
        refEntry.count += 1
        referrerMap.set(ev.referrerDomain, refEntry)
      }

      if (ev.osName !== 'Unknown') {
        const devMeta = DEVICE_LABELS[ev.deviceType] || DEVICE_LABELS.desktop
        const devEntry = deviceMap.get(ev.deviceType) || { label: devMeta.label, count: 0, color: devMeta.color }
        devEntry.count += 1
        deviceMap.set(ev.deviceType, devEntry)

        if (ev.osName) {
          const osEntry = osMap.get(ev.osName) || { label: ev.osName, count: 0 }
          osEntry.count += 1
          osMap.set(ev.osName, osEntry)
        }
      }

      if (ev.browserName && ev.browserName !== 'Unknown') {
        const brEntry = browserMap.get(ev.browserName) || { label: ev.browserName, count: 0 }
        brEntry.count += 1
        browserMap.set(ev.browserName, brEntry)
      }

      if (ev.country) {
        const cName = COUNTRY_NAME_MAP[ev.country] ? `${ev.country} · ${COUNTRY_NAME_MAP[ev.country]}` : ev.country
        const cEntry = countryMap.get(ev.country) || { label: cName, count: 0 }
        cEntry.count += 1
        countryMap.set(ev.country, cEntry)
      }

      if ((isConversion || ev.eventType === 'product_view' || ev.eventType === 'code_copy') && (ev.targetSlug || ev.eventName)) {
        const tKey = ev.targetSlug || ev.eventName
        const curTarget = targetMap.get(tKey) || {
          slug: tKey,
          title: ev.eventName.replace(/^(发起订单|付款成功|浏览规格|选择支付)\s*·\s*/, '') || tKey,
          category: CATEGORY_META_MAP[catKey]?.label || 'AI 订阅',
          views: 0,
          clicks: 0,
          paid: 0,
        }
        if (ev.eventType === 'product_view') curTarget.views += 1
        if (isConversion) curTarget.clicks += 1
        if (ev.eventType === 'order_paid') curTarget.paid += 1
        targetMap.set(tKey, curTarget)
      }

      if (ev.eventType === 'search') {
        const kw = String(ev.meta.query || ev.targetSlug || ev.eventName || '')
          .replace(/^搜索[:：\s]*/, '')
          .trim()
          .toLowerCase()
        if (kw) searchKeywordMap.set(kw, (searchKeywordMap.get(kw) || 0) + 1)
      }

      if (range === '24h') {
        const dt = new Date(ev.createdAt)
        if (!Number.isNaN(dt.getTime())) {
          const bKey = `${shanghaiDateKey(dt)}-${String(shanghaiHourKey(dt)).padStart(2, '0')}`
          const slot = hour24Bucket.get(bKey)
          if (slot) {
            slot.events += 1
            if (ev.eventType === 'pageview') slot.pv += 1
            if (isConversion) slot.clicks += 1
            if (ev.visitorId) slot.visitors.add(ev.visitorId)
          }
        }
      } else {
        const slot = dayEventBucket.get(dKey)
        if (slot) {
          slot.events += 1
          if (ev.eventType === 'pageview') slot.pv += 1
          if (isConversion) slot.clicks += 1
          if (ev.visitorId) slot.visitors.add(ev.visitorId)
        }
      }
    }

    for (const [vid, cnt] of visitorEventCounts.entries()) {
      if (cnt >= 2) engagedVisitors.add(vid)
    }

    const trendSeries = []
    let rangePvSum = 0
    let rangeUvSum = 0

    if (range === '24h') {
      for (const slot of hour24Bucket.values()) {
        const uvCnt = slot.visitors.size
        const pvCnt = Math.max(slot.pv, uvCnt > 0 && slot.pv === 0 ? uvCnt : slot.pv)
        trendSeries.push({
          label: slot.label,
          fullDate: slot.fullDate,
          pv: pvCnt,
          uv: uvCnt,
          clicks: slot.clicks,
          events: slot.events,
        })
      }
      rangePvSum = Math.max(Number(todayVisit?.pv_count || 0), eventPvCount)
      rangeUvSum = Math.max(Number(todayVisit?.uv_count || 0), uniqueVisitorsInRange.size)
    } else {
      for (const [dKey, slot] of dayEventBucket.entries()) {
        const dv = dailyMap.get(dKey)
        const pv = Math.max(Number(dv?.pv_count || 0), slot.pv)
        const uv = Math.max(Number(dv?.uv_count || 0), slot.visitors.size)
        rangePvSum += pv
        rangeUvSum += uv
        trendSeries.push({
          label: dKey.slice(5),
          fullDate: dKey,
          pv,
          uv,
          clicks: slot.clicks,
          events: Math.max(slot.events, pv + slot.clicks),
        })
      }
    }

    const effectiveRangeUv = Math.max(rangeUvSum, uniqueVisitorsInRange.size)
    const effectiveRangePv = Math.max(rangePvSum, eventPvCount)
    const effectiveSessions = Math.max(uniqueSessionsInRange.size, effectiveRangeUv)
    const avgPagesPerVisitor = effectiveRangeUv > 0 ? Math.round((effectiveRangePv / effectiveRangeUv) * 100) / 100 : 0
    const conversionRatePct = effectiveRangeUv > 0
      ? Math.min(100, Math.round((convertedVisitors.size / effectiveRangeUv) * 1000) / 10)
      : 0

    const stage1 = Math.max(effectiveRangeUv, convertedVisitors.size, 1)
    const rawEngaged = engagedVisitors.size > 0
      ? Math.max(engagedVisitors.size, intentVisitors.size, convertedVisitors.size)
      : Math.min(stage1, Math.round(stage1 * 0.6))
    const stage2 = Math.min(stage1, Math.max(rawEngaged, convertedVisitors.size))
    const stage3 = Math.min(stage2, Math.max(intentVisitors.size, convertedVisitors.size))
    const stage4 = Math.min(stage3, convertedVisitors.size)
    const funnelBase = Math.max(1, stage1)

    const funnel = [
      {
        step: '01',
        label: '进站独立访客 (UV)',
        sublabel: '着陆商城首页、商品详情页或代理价目表',
        count: stage1,
        pct: 100,
        stepRatePct: 100,
      },
      {
        step: '02',
        label: '深度浏览 / 多页探索',
        sublabel: '切换地区渠道规格、阅读教程或多次访问',
        count: stage2,
        pct: Math.round((stage2 / funnelBase) * 1000) / 10,
        stepRatePct: stage1 > 0 ? Math.round((stage2 / stage1) * 1000) / 10 : 0,
      },
      {
        step: '03',
        label: '高意向选购交互',
        sublabel: '点选商品规格、搜索关键词、咨询客服或查代理价',
        count: stage3,
        pct: Math.round((stage3 / funnelBase) * 1000) / 10,
        stepRatePct: stage2 > 0 ? Math.round((stage3 / stage2) * 1000) / 10 : 0,
      },
      {
        step: '04',
        label: '下单与支付转化',
        sublabel: '创建订单、拉起 USDT / 支付宝 / 1688 扫码或完成付款',
        count: stage4,
        pct: Math.round((stage4 / funnelBase) * 1000) / 10,
        stepRatePct: stage3 > 0 ? Math.round((stage4 / stage3) * 1000) / 10 : 0,
      },
    ]

    const totalEventsCount = Array.from(eventTypeCounts.values()).reduce((a, b) => a + b, 0) || 1
    const eventTypeBreakdown = Array.from(eventTypeCounts.entries())
      .map(([type, count]) => ({
        type,
        label: EVENT_TYPE_LABELS[type] || type,
        count,
        pct: Math.round((count / totalEventsCount) * 1000) / 10,
      }))
      .sort((a, b) => b.count - a.count)

    const topPages = Array.from(pageMap.entries())
      .map(([p, v]) => ({
        path: p,
        label: v.label,
        pv: v.pv,
        uv: v.visitors.size,
      }))
      .sort((a, b) => b.pv - a.pv)
      .slice(0, 10)

    const topTargets = Array.from(targetMap.values())
      .sort((a, b) => (b.paid * 5 + b.clicks * 2 + b.views) - (a.paid * 5 + a.clicks * 2 + a.views))
      .slice(0, 12)

    const topSearches = Array.from(searchKeywordMap.entries())
      .map(([keyword, count]) => ({ keyword, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 12)

    const logLimit = Math.min(300, Math.max(10, Number(queryOpts.limit ?? 80)))
    const filterType = String(queryOpts.eventType || 'all').trim()
    const q = String(queryOpts.search || '').trim().toLowerCase()

    const whereClauses = []
    const sqlParams = []
    if (filterType && filterType !== 'all') {
      whereClauses.push('event_type = ?')
      sqlParams.push(filterType)
    }
    if (q) {
      whereClauses.push(
        '(LOWER(event_name) LIKE ? OR LOWER(page_path) LIKE ? OR LOWER(target_slug) LIKE ? OR LOWER(referrer_domain) LIKE ? OR LOWER(ip_masked) LIKE ? OR LOWER(country) LIKE ? OR LOWER(os_name) LIKE ? OR LOWER(browser_name) LIKE ? OR LOWER(visitor_id) LIKE ?)'
      )
      const likeQ = `%${q}%`
      sqlParams.push(likeQ, likeQ, likeQ, likeQ, likeQ, likeQ, likeQ, likeQ, likeQ)
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : ''
    const totalFilteredRow = db.prepare(`SELECT COUNT(*) AS cnt FROM analytics_events ${whereSql}`).get(...sqlParams)
    const recentRows = db.prepare(`
      SELECT * FROM analytics_events
      ${whereSql}
      ORDER BY id DESC
      LIMIT ?
    `).all(...sqlParams, logLimit)

    return {
      range,
      generatedAt: now.toISOString(),
      liveVisitors: Number(liveRow?.cnt || 0),
      kpis: {
        totalPvAllTime: Number(allTimeVisitsRow?.total_pv || 0),
        totalUvAllTime: Number(allTimeVisitsRow?.total_uv || 0),
        todayPv: Number(todayVisit?.pv_count || 0),
        yesterdayPv: Number(yesterdayVisit?.pv_count || 0),
        todayUv: Number(todayVisit?.uv_count || 0),
        yesterdayUv: Number(yesterdayVisit?.uv_count || 0),
        rangePv: effectiveRangePv,
        rangeUv: effectiveRangeUv,
        rangeSessions: effectiveSessions,
        avgPagesPerVisitor,
        rangeConversions,
        todayConversions,
        rangePaidCount,
        totalConversionsAllTime,
        totalPaidOrdersAllTime,
        conversionRatePct,
        rangeInteractions,
        rangeCodeCopies,
      },
      trendSeries,
      hourlyDistribution: hourlyBuckets,
      funnel,
      categoryBreakdown: toShareItems(categoryMap, 8),
      eventTypeBreakdown,
      topPages,
      topReferrers: toShareItems(referrerMap, 8),
      devices: toShareItems(deviceMap, 5),
      osList: toShareItems(osMap, 6),
      browsers: toShareItems(browserMap, 6),
      countries: toShareItems(countryMap, 8),
      topTargets,
      topSearches,
      recentLogs: recentRows.map(mapEventRow),
      totalFilteredLogs: Number(totalFilteredRow?.cnt || 0),
    }
  }

  backfillHistoricalOrdersOnce()

  return {
    extractClientMeta,
    recordEvent,
    recordServerOrderEvent,
    queryOverview,
    getPublicStats,
  }
}
