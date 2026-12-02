export type AnalyticsEventType =
  | 'pageview'
  | 'product_view'
  | 'order_create'
  | 'payment_action'
  | 'order_paid'
  | 'code_copy'
  | 'agent_action'
  | 'search'
  | 'support_click'

export type AnalyticsRange = '24h' | '7d' | '14d' | '30d'
export type AnalyticsDeviceType = 'desktop' | 'mobile' | 'tablet'

export interface PublicSiteStats {
  totalVisits: number
  totalVisitors: number
  todayVisits: number
  todayVisitors: number
}

export interface AnalyticsTrendPoint {
  label: string
  fullDate: string
  pv: number
  uv: number
  clicks: number
  events: number
}

export interface AnalyticsShareItem {
  key: string
  label: string
  count: number
  pct: number
  color?: string
}

export interface AnalyticsEventRecord {
  id: number
  visitorId: string
  sessionId: string
  eventType: AnalyticsEventType
  eventName: string
  pagePath: string
  targetSlug: string
  category: string
  referrer: string
  referrerDomain: string
  utmSource: string
  ipMasked: string
  country: string
  deviceType: AnalyticsDeviceType
  osName: string
  browserName: string
  screenSize: string
  meta: Record<string, string | number | boolean>
  createdAt: string
}

export interface AnalyticsOverviewPayload {
  range: AnalyticsRange
  generatedAt: string
  liveVisitors: number
  kpis: {
    totalPvAllTime: number
    totalUvAllTime: number
    todayPv: number
    yesterdayPv: number
    todayUv: number
    yesterdayUv: number
    rangePv: number
    rangeUv: number
    rangeSessions: number
    avgPagesPerVisitor: number
    rangeConversions: number
    todayConversions: number
    rangePaidCount: number
    totalConversionsAllTime: number
    totalPaidOrdersAllTime: number
    conversionRatePct: number
    rangeInteractions: number
    rangeCodeCopies: number
  }
  trendSeries: AnalyticsTrendPoint[]
  hourlyDistribution: { hour: string; pv: number; clicks: number }[]
  funnel: {
    step: string
    label: string
    sublabel: string
    count: number
    pct: number
    stepRatePct: number
  }[]
  categoryBreakdown: AnalyticsShareItem[]
  eventTypeBreakdown: {
    type: AnalyticsEventType
    label: string
    count: number
    pct: number
  }[]
  topPages: { path: string; label: string; pv: number; uv: number }[]
  topReferrers: AnalyticsShareItem[]
  devices: AnalyticsShareItem[]
  osList: AnalyticsShareItem[]
  browsers: AnalyticsShareItem[]
  countries: AnalyticsShareItem[]
  topTargets: {
    slug: string
    title: string
    category: string
    views: number
    clicks: number
    paid: number
  }[]
  topSearches: { keyword: string; count: number }[]
  recentLogs: AnalyticsEventRecord[]
  totalFilteredLogs: number
}

const VID_STORAGE_KEY = 'xbuding_vid_v1'
const SID_STORAGE_KEY = 'xbuding_sid_v1'
const SID_TS_KEY = 'xbuding_sid_ts_v1'
const SESSION_TIMEOUT_MS = 30 * 60 * 1000

function randomShortId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8)
  const ts = Date.now().toString(36).slice(-4)
  return `${prefix}_${ts}${rand}`
}

export function getOrCreateVisitorId(): string {
  if (typeof window === 'undefined') return ''
  try {
    let vid = window.localStorage.getItem(VID_STORAGE_KEY) || ''
    if (!vid) {
      vid = randomShortId('v')
      window.localStorage.setItem(VID_STORAGE_KEY, vid)
    }
    return vid
  } catch {
    return randomShortId('v')
  }
}

export function getOrCreateSessionId(): string {
  if (typeof window === 'undefined') return ''
  try {
    const now = Date.now()
    const prevSid = window.sessionStorage.getItem(SID_STORAGE_KEY) || ''
    const prevTs = Number(window.sessionStorage.getItem(SID_TS_KEY) || 0)
    if (prevSid && now - prevTs < SESSION_TIMEOUT_MS) {
      window.sessionStorage.setItem(SID_TS_KEY, String(now))
      return prevSid
    }
    const nextSid = randomShortId('s')
    window.sessionStorage.setItem(SID_STORAGE_KEY, nextSid)
    window.sessionStorage.setItem(SID_TS_KEY, String(now))
    return nextSid
  } catch {
    return randomShortId('s')
  }
}

function getClientEnvironment() {
  if (typeof window === 'undefined') {
    return { screenSize: '', timezone: '', utmSource: '', pagePath: '/' }
  }
  const screenSize =
    window.screen?.width && window.screen?.height
      ? `${window.screen.width}x${window.screen.height}`
      : ''
  let timezone = ''
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || ''
  } catch {}
  let utmSource = ''
  try {
    const sp = new URLSearchParams(window.location.search)
    utmSource = sp.get('utm_source') || sp.get('ref') || sp.get('from') || ''
  } catch {}
  const pagePath = `${window.location.pathname}${window.location.search}`
  return { screenSize, timezone, utmSource, pagePath }
}

let lastTrackedPvKey = ''
let lastTrackedPvTs = 0

export async function trackPageView(options?: {
  pagePath?: string
  eventName?: string
  category?: string
  referrer?: string
}): Promise<PublicSiteStats | null> {
  if (typeof window === 'undefined') return null
  const env = getClientEnvironment()
  const pagePath = options?.pagePath || env.pagePath || '/'
  if (pagePath.startsWith('/admin')) return null

  const now = Date.now()
  if (pagePath === lastTrackedPvKey && now - lastTrackedPvTs < 1500) {
    return null
  }
  lastTrackedPvKey = pagePath
  lastTrackedPvTs = now

  const payload = {
    visitorId: getOrCreateVisitorId(),
    sessionId: getOrCreateSessionId(),
    eventType: 'pageview' as AnalyticsEventType,
    eventName: options?.eventName || '',
    pagePath,
    category: options?.category || '',
    referrer: options?.referrer ?? document.referrer ?? '',
    utmSource: env.utmSource,
    screenSize: env.screenSize,
    timezone: env.timezone,
  }

  try {
    const res = await fetch('/api/analytics/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      cache: 'no-store',
      keepalive: true,
    })
    if (!res.ok) return null
    const data = (await res.json()) as { ok?: boolean; stats?: PublicSiteStats }
    return data?.stats || null
  } catch {
    return null
  }
}

export function trackEvent(input: {
  eventType: Exclude<AnalyticsEventType, 'pageview'>
  eventName: string
  targetSlug?: string
  category?: string
  pagePath?: string
  meta?: Record<string, string | number | boolean>
}): void {
  if (typeof window === 'undefined') return
  const env = getClientEnvironment()
  const pagePath = input.pagePath || env.pagePath || '/'
  if (pagePath.startsWith('/admin')) return

  const payload = {
    visitorId: getOrCreateVisitorId(),
    sessionId: getOrCreateSessionId(),
    eventType: input.eventType,
    eventName: input.eventName,
    targetSlug: input.targetSlug || '',
    category: input.category || '',
    pagePath,
    referrer: document.referrer || '',
    utmSource: env.utmSource,
    screenSize: env.screenSize,
    timezone: env.timezone,
    meta: input.meta,
  }

  const json = JSON.stringify(payload)
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([json], { type: 'application/json' })
      if (navigator.sendBeacon('/api/analytics/track', blob)) return
    }
  } catch {}

  fetch('/api/analytics/track', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: json,
    cache: 'no-store',
    keepalive: true,
  }).catch(() => {})
}
