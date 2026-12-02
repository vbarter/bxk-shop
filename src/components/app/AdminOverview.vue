<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  Activity, AlertTriangle, ArrowDownToLine, ArrowRight, ArrowUpRight, BarChart3, Calendar,
  CheckCircle2, CreditCard, GitCompareArrows, RefreshCw, ShieldCheck, Sparkles, Store, TrendingUp, Users, Wallet,
} from '@lucide/vue'
import { date, money, orderLabel, paymentLabel, type Order, type Package, type Product } from '../../lib/api'
import { groupCatalogProducts } from '../../lib/catalog-groups'

export interface TodayBusinessSummary {
  dateKey: string
  tzOffsetHours: number
  generatedAt: string
  createdCount: number
  pendingCount: number
  paidCount: number
  deliveredCount: number
  revenueCents: number
  supplierCostCents: number
  agentCommissionCents: number
  refundCount: number
  refundCents: number
  netProfitCents: number
  avgOrderCents: number
  payRatePct: number
  marginPct: number
  channels: {
    usdt: { count: number; amountCents: number }
    alipay: { count: number; amountCents: number }
    other: { count: number; amountCents: number }
  }
  sources: {
    mainSite: { paidCount: number; revenueCents: number }
    subShops: { paidCount: number; revenueCents: number; commissionCents: number; activeShopCount: number }
  }
  traffic: {
    liveVisitors: number
    todayPv: number
    todayUv: number
    yesterdayPv: number
    yesterdayUv: number
  }
  yesterday: {
    dateKey: string
    createdCount: number
    paidCount: number
    revenueCents: number
    netProfitCents: number
    sameHourRevenueCents: number
    sameHourPaidCount: number
  }
}

const props = defineProps<{
  userName: string
  orders: Order[]
  products: Product[]
  admall: {
    mode: string
    enabled: boolean
    spendingPaused: boolean
    cnyMultiplier: number
    balance: string | null
    productCount: number
    invertedSkuCount: number
    alerts: { key: string; code: string; label: string; target: string }[]
  } | null
  finance: {
    received: number
    paymentCount: number
    refunded: number
    refundCount: number
    netReceived: number
    pending: number
  } | null
  today?: TodayBusinessSummary | null
  unmatchedTransfers: number
  pendingRefunds: number
  pendingAgents: number
  loading: boolean
  busy: boolean
}>()

const emit = defineEmits<{
  (e: 'navigate', tab: string): void
  (e: 'refresh'): void
  (e: 'export'): void
  (e: 'refreshBalance'): void
  (e: 'openOrder', order: Order): void
  (e: 'editProduct', product: Product): void
}>()

type PeriodKey = 'today' | '7d' | '30d' | 'ytd'
type Granularity = 'hour' | 'day' | 'week' | 'month'

const period = ref<PeriodKey>('30d')
const granularity = ref<Granularity>('day')
const comparePrev = ref(true)

const paidOrders = computed(() => props.orders.filter(o => o.payment === 'paid'))
const hasPaidOrders = computed(() => paidOrders.value.length > 0)

watch(period, p => {
  if (p === 'today') granularity.value = 'hour'
  else if (p === '7d') granularity.value = 'day'
  else if (p === '30d' && (granularity.value === 'month' || granularity.value === 'hour')) granularity.value = 'day'
  else if (p === 'ytd') granularity.value = 'month'
})

const activeProducts = computed(() => props.products.filter(p => p.active))
const catalogGroups = computed(() => groupCatalogProducts(activeProducts.value))

// Map product/package for exact order cost calculation
const packLookup = computed(() => {
  const byKey = new Map<string, Package>()
  const byProd = new Map<string, Package>()
  for (const p of props.products) {
    for (const k of p.packages || []) {
      byKey.set(`${p.id}:${k.id}`, k)
      if (!byProd.has(p.id)) byProd.set(p.id, k)
    }
  }
  return { byKey, byProd }
})

function estimateOrderCostCents(o: Order): number {
  const mult = props.admall?.cnyMultiplier || 6.665
  if (o.supplier?.payPrice && Number(o.supplier.payPrice) > 0) {
    return Math.round(Number(o.supplier.payPrice) * 100 * mult)
  }
  const pk =
    packLookup.value.byKey.get(`${o.snapshot.productId}:${o.snapshot.packageId}`) ||
    packLookup.value.byProd.get(o.snapshot.productId)
  const unitCost = pk?.dealerPriceCents || Math.round((o.snapshot.unitPrice || o.amount) * 0.9)
  return unitCost * Math.max(1, o.snapshot.quantity || 1)
}

const DAY_MS = 86_400_000

const periodWindow = computed(() => {
  const now = new Date()
  const endMs = now.getTime()
  let startMs: number
  let prevStartMs: number
  let prevEndMs: number
  let rangeText: string
  let compareLabel: string

  if (period.value === 'today') {
    const tzMs = (props.today?.tzOffsetHours ?? 8) * 3_600_000
    const shifted = new Date(endMs + tzMs)
    startMs = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - tzMs
    prevStartMs = startMs - DAY_MS
    prevEndMs = prevStartMs + (endMs - startMs)
    rangeText = `${fmtShortDate(endMs)} 00:00 至今 · 今日实时经营快照`
    compareLabel = '对比昨日同刻'
  } else if (period.value === '7d') {
    startMs = endMs - 7 * DAY_MS
    prevEndMs = startMs
    prevStartMs = startMs - 7 * DAY_MS
    rangeText = `${fmtShortDate(startMs)} – ${fmtShortDate(endMs)} · 近 7 天经营快照`
    compareLabel = '环比前 7 天'
  } else if (period.value === '30d') {
    startMs = endMs - 30 * DAY_MS
    prevEndMs = startMs
    prevStartMs = startMs - 30 * DAY_MS
    rangeText = `${fmtShortDate(startMs)} – ${fmtShortDate(endMs)} · 近 30 天经营快照`
    compareLabel = '环比前 30 天'
  } else {
    const y = now.getFullYear()
    startMs = new Date(y, 0, 1).getTime()
    prevStartMs = new Date(y - 1, 0, 1).getTime()
    prevEndMs = new Date(y - 1, now.getMonth(), now.getDate(), 23, 59, 59).getTime()
    rangeText = `${y}年1月1日 – ${fmtShortDate(endMs)} · 年度累计核算`
    compareLabel = `对比 ${y - 1} 同期`
  }
  return { startMs, endMs, prevStartMs, prevEndMs, rangeText, compareLabel }
})

function fmtShortDate(ms: number) {
  const d = new Date(ms)
  return `${d.getMonth() + 1}月${d.getDate()}日`
}

function summarizeOrders(list: Order[]) {
  const paid = list.filter(o => o.payment === 'paid')
  const revenue = paid.reduce((s, o) => s + o.amount, 0)
  const refunded = paid.reduce((s, o) => s + (o.refundSummary?.refunded || 0), 0)
  const cost = paid.reduce((s, o) => {
    // If fully refunded before supplier spend, avoid double counting cost
    if (o.refundSummary?.refunded >= o.amount && !o.supplier?.payPrice) return s
    return s + estimateOrderCostCents(o)
  }, 0)
  const netProfit = revenue - refunded - cost
  const delivered = paid.filter(o => o.fulfillment === 'delivered' || o.progress.key === 'complete').length
  const deliveryRate = paid.length ? ((delivered / paid.length) * 100).toFixed(1) : '0.0'
  const marginPct = revenue > 0 ? ((netProfit / revenue) * 100).toFixed(1) : '0.0'
  return {
    totalOrders: list.length,
    paidCount: paid.length,
    revenue,
    refunded,
    cost,
    netProfit,
    delivered,
    deliveryRate,
    marginPct,
  }
}

const avgCatalogMarginPct = computed(() => {
  const valid = activeProducts.value
    .flatMap(p => p.packages)
    .filter(k => k.price && k.dealerPriceCents && k.dealerPriceCents > 0)
  if (!valid.length) return '9.0'
  const sum = valid.reduce((acc, k) => acc + (((k.price! - k.dealerPriceCents!) / k.dealerPriceCents!) * 100), 0)
  return (sum / valid.length).toFixed(1)
})

const currentOrders = computed(() => {
  const { startMs, endMs } = periodWindow.value
  return props.orders.filter(o => {
    const t = Date.parse(o.created_at)
    return Number.isFinite(t) && t >= startMs && t <= endMs + 60_000
  })
})

const prevOrders = computed(() => {
  const { prevStartMs, prevEndMs } = periodWindow.value
  return props.orders.filter(o => {
    const t = Date.parse(o.created_at)
    return Number.isFinite(t) && t >= prevStartMs && t < prevEndMs
  })
})

const curStats = computed(() => summarizeOrders(currentOrders.value))
const prevStats = computed(() => summarizeOrders(prevOrders.value))

function deltaBadge(cur: number, prev: number) {
  if (prev <= 0 && cur <= 0) return { dir: 'flat' as const, text: '0.0%' }
  if (prev <= 0) return { dir: 'up' as const, text: '+100%' }
  const pct = ((cur - prev) / prev) * 100
  return {
    dir: pct >= 0 ? ('up' as const) : ('down' as const),
    text: `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`,
  }
}

const revDelta = computed(() => deltaBadge(curStats.value.revenue, prevStats.value.revenue))
const profitDelta = computed(() => deltaBadge(curStats.value.netProfit, prevStats.value.netProfit))

const todayView = computed(() => {
  if (props.today) {
    const t = props.today
    const sameHourDelta = deltaBadge(t.revenueCents, t.yesterday.sameHourRevenueCents)
    const uvDelta = deltaBadge(t.traffic.todayUv, t.traffic.yesterdayUv)
    return {
      ...t,
      sameHourDelta,
      uvDelta,
    }
  }
  // Client-side fallback if /api/admin/today hasn't resolved yet
  const tzMs = 8 * 3_600_000
  const nowMs = Date.now()
  const shifted = new Date(nowMs + tzMs)
  const todayStart = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - tzMs
  const yestStart = todayStart - DAY_MS
  const yestSame = yestStart + (nowMs - todayStart)
  const todayList = props.orders.filter(o => Date.parse(o.created_at) >= todayStart)
  const yestList = props.orders.filter(o => {
    const ts = Date.parse(o.created_at)
    return ts >= yestStart && ts < todayStart
  })
  const yestSameList = yestList.filter(o => Date.parse(o.created_at) <= yestSame)
  const s = summarizeOrders(todayList)
  const ys = summarizeOrders(yestList)
  const ySame = summarizeOrders(yestSameList)
  const usdtOrders = todayList.filter(o => o.payment === 'paid' && o.paymentChannel?.startsWith('usdt:'))
  const alipayOrders = todayList.filter(o => o.payment === 'paid' && o.paymentChannel?.startsWith('alipay:'))
  const subShopOrders = todayList.filter(o => o.payment === 'paid' && o.snapshot.shop)
  return {
    dateKey: new Date(todayStart + tzMs).toISOString().slice(0, 10),
    tzOffsetHours: 8,
    generatedAt: new Date(nowMs).toISOString(),
    createdCount: s.totalOrders,
    pendingCount: todayList.filter(o => o.status === 'pending' && o.payment === 'pending').length,
    paidCount: s.paidCount,
    deliveredCount: s.delivered,
    revenueCents: s.revenue,
    supplierCostCents: s.cost,
    agentCommissionCents: 0,
    refundCount: 0,
    refundCents: s.refunded,
    netProfitCents: s.netProfit,
    avgOrderCents: s.paidCount > 0 ? Math.round(s.revenue / s.paidCount) : 0,
    payRatePct: s.totalOrders > 0 ? Number(((s.paidCount / s.totalOrders) * 100).toFixed(1)) : 0,
    marginPct: Number(s.marginPct),
    channels: {
      usdt: { count: usdtOrders.length, amountCents: usdtOrders.reduce((a, o) => a + o.amount, 0) },
      alipay: { count: alipayOrders.length, amountCents: alipayOrders.reduce((a, o) => a + o.amount, 0) },
      other: { count: 0, amountCents: 0 },
    },
    sources: {
      mainSite: { paidCount: s.paidCount - subShopOrders.length, revenueCents: s.revenue - subShopOrders.reduce((a, o) => a + o.amount, 0) },
      subShops: { paidCount: subShopOrders.length, revenueCents: subShopOrders.reduce((a, o) => a + o.amount, 0), commissionCents: 0, activeShopCount: 0 },
    },
    traffic: { liveVisitors: 0, todayPv: 0, todayUv: 0, yesterdayPv: 0, yesterdayUv: 0 },
    yesterday: {
      dateKey: new Date(yestStart + tzMs).toISOString().slice(0, 10),
      createdCount: ys.totalOrders,
      paidCount: ys.paidCount,
      revenueCents: ys.revenue,
      netProfitCents: ys.netProfit,
      sameHourRevenueCents: ySame.revenue,
      sameHourPaidCount: ySame.paidCount,
    },
    sameHourDelta: deltaBadge(s.revenue, ySame.revenue),
    uvDelta: { dir: 'flat' as const, text: '0.0%' },
  }
})

const attentionOrders = computed(() => props.orders.filter(o => o.progress.key === 'attention'))
const openTickets = computed(() =>
  props.orders.flatMap(o => o.tickets.filter(t => t.status === 'open').map(t => ({ ...t, order: o })))
)

const admallBalanceUsd = computed(() => {
  const n = Number(props.admall?.balance)
  return Number.isFinite(n) ? n : null
})

const admallBalanceCny = computed(() => {
  if (admallBalanceUsd.value == null) return null
  return Math.round(admallBalanceUsd.value * (props.admall?.cnyMultiplier || 6.665))
})

// Hero Card #1 Sparkline path (100% real order revenue series — flat at 0 when no revenue)
const heroSparkPath = computed(() => {
  const pts = mainSeries.value.map(d => d.primary)
  const vals = pts.length >= 2 ? pts : [0, 0, 0, 0, 0, 0, 0]
  const min = 0
  const max = Math.max(...vals, 0)
  const w = 108
  const h = 44
  const pad = 6
  const coords = vals.map((v, i) => {
    const x = pad + (i / Math.max(1, vals.length - 1)) * (w - pad * 2)
    const y = max <= 0 ? h - pad : h - pad - ((v - min) / (max - min)) * (h - pad * 2)
    return { x, y }
  })
  const line = smoothSvgPath(coords)
  const last = coords[coords.length - 1] || { x: w - pad, y: h - pad }
  const area = `${line} L ${last.x.toFixed(1)} ${h} L ${coords[0].x.toFixed(1)} ${h} Z`
  return { line, area, last, hasRevenue: max > 0 }
})

// ============================================================================
// Row 2 Left: Interactive SVG Real Order Trend Curve
// ============================================================================
interface SeriesPoint {
  label: string
  fullTitle: string
  orderCount: number
  primary: number // cents
  secondary: number // cents
  net: number // cents
  primaryLabel: string
  secondaryLabel: string
  netLabel: string
}

const mainSeries = computed<SeriesPoint[]>(() => {
  // Real order time-series aligned to exact calendar days (UTC+8) when granularity === 'day'
  const { startMs, endMs, prevStartMs } = periodWindow.value
  const tzMs = (props.today?.tzOffsetHours ?? 8) * 3_600_000
  const out: SeriesPoint[] = []

  const pushBucket = (bStart: number, bEnd: number, pStart: number, pEnd: number, label: string, fullTitle: string) => {
    const inBucket = paidOrders.value.filter(o => {
      const t = Date.parse(o.created_at)
      return t >= bStart && t < bEnd
    })
    const inPrev = paidOrders.value.filter(o => {
      const t = Date.parse(o.created_at)
      return t >= pStart && t < pEnd
    })
    const rev = inBucket.reduce((s, o) => s + o.amount, 0)
    const cost = inBucket.reduce((s, o) => s + estimateOrderCostCents(o), 0)
    const prevRev = inPrev.reduce((s, o) => s + o.amount, 0)
    const net = rev - cost
    const secVal = comparePrev.value ? prevRev : cost
    out.push({
      label,
      fullTitle,
      orderCount: inBucket.length,
      primary: rev,
      secondary: secVal,
      net,
      primaryLabel: `本期实收 ¥${money(rev)}`,
      secondaryLabel: comparePrev.value ? `上期同期 ¥${money(prevRev)}` : `供货成本 ¥${money(cost)}`,
      netLabel: `实际净利 ${net >= 0 ? '+' : ''}¥${money(net)}`,
    })
  }

  if (granularity.value === 'day') {
    const shiftedEnd = new Date(endMs + tzMs)
    const todayMidnight = Date.UTC(shiftedEnd.getUTCFullYear(), shiftedEnd.getUTCMonth(), shiftedEnd.getUTCDate()) - tzMs
    const days = period.value === 'today' ? 1 : period.value === '7d' ? 7 : 30
    const firstMidnight = todayMidnight - (days - 1) * DAY_MS
    const prevOffset = days * DAY_MS

    for (let i = 0; i < days; i++) {
      const bStart = firstMidnight + i * DAY_MS
      const bEnd = i === days - 1 ? Math.max(endMs + 60_000, bStart + DAY_MS) : bStart + DAY_MS
      const d = new Date(bStart + tzMs)
      const m = d.getUTCMonth() + 1
      const day = d.getUTCDate()
      pushBucket(bStart, bEnd, bStart - prevOffset, bEnd - prevOffset, `${m}/${day}`, `${m}月${day}日`)
    }
    return out
  }

  const span = Math.max(granularity.value === 'hour' ? 3_600_000 : DAY_MS, endMs - startMs)
  const bucketCount =
    granularity.value === 'hour'
      ? 8
      : granularity.value === 'month'
        ? Math.max(6, new Date(endMs).getMonth() + 1)
        : (period.value === '7d' ? 7 : 8)

  const step = span / bucketCount
  for (let i = 0; i < bucketCount; i++) {
    const bStart = startMs + i * step
    const bEnd = i === bucketCount - 1 ? endMs + 60_000 : startMs + (i + 1) * step
    const pStart = prevStartMs + i * step
    const pEnd = prevStartMs + (i + 1) * step
    const d = new Date(bStart)
    const label =
      granularity.value === 'hour'
        ? `${String(d.getHours()).padStart(2, '0')}:00`
        : granularity.value === 'month'
          ? `${d.getMonth() + 1}月`
          : `${d.getMonth() + 1}/${d.getDate()}`
    const fullTitle =
      granularity.value === 'hour'
        ? `今日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} 时段`
        : granularity.value === 'month'
          ? `${d.getFullYear()}年${d.getMonth() + 1}月`
          : fmtShortDate(bStart)
    pushBucket(bStart, bEnd, pStart, pEnd, label, fullTitle)
  }
  return out
})

function smoothSvgPath(pts: { x: number; y: number }[]) {
  if (!pts.length) return ''
  if (pts.length === 1) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i]
    const p1 = pts[i + 1]
    const cx = ((p0.x + p1.x) / 2).toFixed(1)
    d += ` C ${cx} ${p0.y.toFixed(1)}, ${cx} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`
  }
  return d
}

const SVG_W = 640
const SVG_H = 224
const PAD_L = 52
const PAD_R = 16
const PAD_T = 18
const PAD_B = 30

const chartGeom = computed(() => {
  const pts = mainSeries.value
  const rawMax = Math.max(...pts.map(p => Math.max(p.primary, p.secondary)), 0)
  // Clean 4-divisible rounded ceiling in cents (default ¥1,000 when all 0)
  const niceMaxCents = rawMax > 0 ? niceCeilCents(rawMax) : 100_000
  const plotW = SVG_W - PAD_L - PAD_R
  const plotH = SVG_H - PAD_T - PAD_B
  const baselineY = PAD_T + plotH
  const slotW = plotW / Math.max(1, pts.length)
  const barW = Math.max(6, Math.min(26, slotW * 0.62))

  const toXY = (val: number, i: number) => {
    const x = PAD_L + slotW * (i + 0.5)
    const y = baselineY - Math.min(1, Math.max(0, val / niceMaxCents)) * plotH
    return { x, y }
  }

  const primaryCoords = pts.map((p, i) => toXY(p.primary, i))
  const secondaryCoords = pts.map((p, i) => toXY(p.secondary, i))
  const bars = pts.map((p, i) => {
    const c = primaryCoords[i]
    const rawH = baselineY - c.y
    const h = p.primary > 0 ? Math.max(5, rawH) : 2.5
    return {
      x: c.x - barW / 2,
      y: baselineY - h,
      w: barW,
      h,
      hasVal: p.primary > 0,
    }
  })

  const hasSecondary = pts.some(p => p.secondary > 0)
  const secondaryLine = hasSecondary ? smoothSvgPath(secondaryCoords) : ''

  const yTicks = [1, 0.75, 0.5, 0.25, 0].map(ratio => {
    const val = Math.round(niceMaxCents * ratio)
    return {
      y: PAD_T + plotH * (1 - ratio),
      label: formatAxisYuan(val),
    }
  })

  const labelStep = pts.length <= 10 ? 1 : pts.length <= 18 ? 2 : 5
  const showLabel = (i: number) => i === 0 || i === pts.length - 1 || i % labelStep === 0

  return {
    pts,
    primaryCoords,
    secondaryCoords,
    bars,
    barW,
    slotW,
    secondaryLine,
    hasSecondary,
    baselineY,
    yTicks,
    plotW,
    showLabel,
  }
})

function niceCeilCents(cents: number) {
  const yuan = cents / 100
  const mag = Math.pow(10, Math.floor(Math.log10(Math.max(40, yuan))))
  const norm = yuan / mag
  // Multiples of 4 so 4-part Y ticks (0%, 25%, 50%, 75%, 100%) are always crisp round numbers
  const step = norm <= 1.2 ? 1.2 : norm <= 1.6 ? 1.6 : norm <= 2 ? 2 : norm <= 2.4 ? 2.4 : norm <= 3.2 ? 3.2 : norm <= 4 ? 4 : norm <= 6 ? 6 : norm <= 8 ? 8 : 10
  return Math.ceil(step * mag) * 100
}

function formatAxisYuan(cents: number) {
  const y = cents / 100
  if (y >= 10000) return `¥${(y / 1000).toFixed(0)}k`
  if (y >= 1000) return `¥${(y / 1000).toFixed(1).replace(/\.0$/, '')}k`
  return `¥${Math.round(y)}`
}

const hoverIdx = ref<number | null>(null)
const activePointIdx = computed(() => {
  const pts = chartGeom.value.pts
  if (!pts.length) return 0
  if (hoverIdx.value != null && hoverIdx.value >= 0 && hoverIdx.value < pts.length) return hoverIdx.value
  for (let i = pts.length - 1; i >= 0; i--) {
    if (pts[i].primary > 0) return i
  }
  return pts.length - 1
})

const activePoint = computed(() => {
  const idx = activePointIdx.value
  const pt = chartGeom.value.pts[idx]
  const coord = chartGeom.value.primaryCoords[idx]
  const secCoord = chartGeom.value.secondaryCoords[idx]
  if (!pt || !coord) return null
  const leftPct = (coord.x / SVG_W) * 100
  const align = leftPct > 64 ? 'right' : leftPct < 24 ? 'left' : 'center'
  return { idx, pt, coord, secCoord, leftPct, align }
})

const chartHeadline = computed(() => {
  return {
    value: `¥${money(curStats.value.revenue)}`,
    sub: `周期内共 ${curStats.value.paidCount} 笔已付成交 · 供货支出 ¥${money(curStats.value.cost)} · 净毛利 ¥${money(curStats.value.netProfit)}`,
  }
})

// ============================================================================
// Row 2 Right: Donut Ring Breakdown (100% Real Brand Revenue + Active SKU Counts)
// ============================================================================
const BRAND_PALETTE = ['#157f64', '#37a98c', '#7fd1bc', '#94a3b8']

const donutData = computed(() => {
  const brandKeys = ['ChatGPT 系列', 'Claude 系列', 'Gemini 系列', 'Grok 系列']
  const revBuckets = new Map<string, number>(brandKeys.map(k => [k, 0]))
  const skuCounts = new Map<string, number>(brandKeys.map(k => [k, 0]))

  for (const p of activeProducts.value) {
    const brand =
      p.provider === 'Anthropic' ? 'Claude 系列'
      : p.provider === 'Google Gemini' ? 'Gemini 系列'
      : p.provider.startsWith('X') ? 'Grok 系列'
      : 'ChatGPT 系列'
    skuCounts.set(brand, (skuCounts.get(brand) || 0) + p.packages.length)
  }

  for (const o of currentOrders.value.filter(x => x.payment === 'paid')) {
    const n = o.snapshot.name.toLowerCase()
    const brand =
      n.includes('claude') || n.includes('cluade') ? 'Claude 系列'
      : n.includes('gemini') ? 'Gemini 系列'
      : n.includes('grok') ? 'Grok 系列'
      : 'ChatGPT 系列'
    revBuckets.set(brand, (revBuckets.get(brand) || 0) + o.amount)
  }

  const totalRev = [...revBuckets.values()].reduce((s, v) => s + v, 0)
  const entries = brandKeys.map(name => ({
    name,
    rev: revBuckets.get(name) || 0,
    skuCount: skuCounts.get(name) || 0,
  })).sort((a, b) => (b.rev - a.rev) || (b.skuCount - a.skuCount))

  const R = 58
  const C = 2 * Math.PI * R
  let offset = 0

  const segments = entries.map((item, idx) => {
    const pct = totalRev > 0 ? (item.rev / totalRev) * 100 : 0
    const len = totalRev > 0 ? (item.rev / totalRev) * C : 0
    const gap = totalRev > 0 && entries.filter(e => e.rev > 0).length > 1 ? Math.min(3.5, len * 0.15) : 0
    const seg = {
      name: `${item.name}（${item.skuCount}款）`,
      val: item.rev,
      pct: pct.toFixed(1),
      displayVal: `¥${money(item.rev)}`,
      color: BRAND_PALETTE[idx % BRAND_PALETTE.length],
      dashArray: `${Math.max(0, len - gap).toFixed(2)} ${C.toFixed(2)}`,
      dashOffset: (-offset).toFixed(2),
    }
    offset += len
    return seg
  })

  return {
    hasRevenue: totalRev > 0,
    centerLabel: '周期实收',
    centerValue: `¥${money(totalRev)}`,
    segments,
  }
})

// ============================================================================
// Row 3 Left: Waterfall Chart (100% Real Period Order Funds Breakdown)
// ============================================================================
interface WaterfallBar {
  label: string
  displayDelta: string
  topPct: number
  heightPct: number
  tone: 'pos' | 'step-pos' | 'warn' | 'neg' | 'net'
}

const waterfallChart = computed(() => {
  const grossPaid = curStats.value.revenue
  const unpaid = currentOrders.value.filter(o => o.payment !== 'paid').reduce((s, o) => s + o.amount, 0)
  const grossAll = grossPaid + unpaid
  const cost = curStats.value.cost
  const ref = curStats.value.refunded
  const net = Math.max(0, grossPaid - cost - ref)
  const ceil = Math.max(grossAll, 100)

  const bar = (from: number, to: number, label: string, delta: string, tone: WaterfallBar['tone']): WaterfallBar => {
    if (grossAll <= 0) {
      return { label, displayDelta: '¥0', topPct: 92, heightPct: 5, tone }
    }
    const hi = Math.max(from, to)
    const lo = Math.min(from, to)
    const heightPct = Math.max(5, ((hi - lo) / ceil) * 100)
    const topPct = Math.max(0, Math.min(95 - heightPct, ((ceil - hi) / ceil) * 100))
    return { label, displayDelta: delta, topPct, heightPct, tone }
  }

  return {
    headline: `¥${money(curStats.value.netProfit)}`,
    sub: `周期内 ${curStats.value.totalOrders} 笔订单 · 已付 ${curStats.value.paidCount} 笔`,
    bars: [
      bar(0, grossAll, '下单总额', `¥${formatCompactYuan(grossAll)}`, 'pos'),
      bar(grossAll, grossPaid, '待付/关闭', `¥${formatCompactYuan(unpaid)}`, 'warn'),
      bar(0, grossPaid, '实收金额', `¥${formatCompactYuan(grossPaid)}`, 'step-pos'),
      bar(grossPaid, grossPaid - cost, '供货扣款', `¥${formatCompactYuan(cost)}`, 'neg'),
      bar(0, net, '实际净利', `¥${formatCompactYuan(net)}`, 'net'),
    ],
  }
})

function formatCompactYuan(cents: number) {
  const y = cents / 100
  if (y >= 10000) return `${(y / 1000).toFixed(1)}k`
  if (y >= 1000) return `${(y / 1000).toFixed(2)}k`
  return y.toFixed(0)
}

// ============================================================================
// Row 3 Center: 8-Row × 6-Column Margin & Stock Heatmap Matrix
// ============================================================================
const heatmapRows = computed(() => {
  return catalogGroups.value.slice(0, 8).map(g => {
    const pk = g.leadPack
    const cost = pk.dealerPriceCents || 0
    const ag = pk.agentPrice || 0
    const ret = pk.price || 0
    const agPct = cost > 0 && ag > 0 ? ((ag - cost) / cost) * 100 : 0
    const retPct = cost > 0 && ret > 0 ? ((ret - cost) / cost) * 100 : 0
    const shortLabel = g.title
      .split('｜')[0]
      .replace('ChatGPT ', 'GPT ')
      .replace('独享成品号', '成品')
      .replace('（5X）', '')
      .replace('（20X）', '')
      .replace('（50X）', '')
      .replace('月卡', '')
      .trim()

    return {
      key: g.key,
      product: g.leadProduct,
      name: shortLabel,
      costText: `¥${Math.round(cost / 100)}`,
      agentText: `¥${Math.round(ag / 100)}`,
      retailText: `¥${Math.round(ret / 100)}`,
      agPctText: `+${agPct.toFixed(1)}%`,
      retPctText: `+${retPct.toFixed(1)}%`,
      stock: g.totalStock,
      agTone: heatLevel(agPct, [3.5, 4.5, 6]),
      retTone: heatLevel(retPct, [8, 9.2, 12]),
      stockTone: g.totalStock <= 5 ? 'warn' : g.totalStock >= 80 ? 'lvl-4' : g.totalStock >= 30 ? 'lvl-3' : 'lvl-2',
    }
  })
})

function heatLevel(val: number, [t1, t2, t3]: [number, number, number]) {
  if (val >= t3) return 'lvl-4'
  if (val >= t2) return 'lvl-3'
  if (val >= t1) return 'lvl-2'
  return 'lvl-1'
}

// ============================================================================
// Row 3 Right: Actionable Smart Operational Insights
// ============================================================================
interface InsightItem {
  id: string
  title: string
  desc: string
  badge: string
  tone: 'danger' | 'warn' | 'positive'
  cta: string
  action: () => void
}

const smartInsights = computed<InsightItem[]>(() => {
  const list: InsightItem[] = []

  // 1. Urgent orders / tickets / unmatched transfers if present
  if (attentionOrders.value.length > 0 || openTickets.value.length > 0) {
    list.push({
      id: 'urgent-ops',
      title: '存在待跟进订单或客户工单',
      desc: `当前有 ${attentionOrders.value.length} 笔异常/待核对订单与 ${openTickets.value.length} 条未回复售后工单，建议优先处理。`,
      badge: `${attentionOrders.value.length + openTickets.value.length} 项待办`,
      tone: 'danger',
      cta: attentionOrders.value.length ? '处理订单' : '回复工单',
      action: () => emit('navigate', attentionOrders.value.length ? '订单管理' : '售后工单'),
    })
  } else if (props.unmatchedTransfers > 0) {
    list.push({
      id: 'unmatched-usdt',
      title: '发现未自动归属链上转账',
      desc: `检测到 ${props.unmatchedTransfers} 笔链上 USDT 入账未能自动匹配订单金额，请人工核验绑定。`,
      badge: `${props.unmatchedTransfers} 笔待核账`,
      tone: 'warn',
      cta: '前往核对',
      action: () => emit('navigate', '收款核对'),
    })
  }

  // 2. Admall Supplier Wallet Runway Analysis
  if (admallBalanceUsd.value != null) {
    const bal = admallBalanceUsd.value
    const plusCount = Math.floor(bal / 16)
    if (bal < 89.99) {
      list.push({
        id: 'wallet-runway',
        title: '供货钱包低于 Pro 100 单笔底价',
        desc: `当前余额 $${bal.toFixed(2)}（约 ¥${admallBalanceCny.value}），够派发 ${plusCount} 笔 Plus（$16），但不足 1 笔 Pro 100（$89.99）。`,
        badge: `差 $${(89.99 - bal).toFixed(2)} 充 Pro`,
        tone: bal < 32 ? 'danger' : 'warn',
        cta: '刷新余额',
        action: () => emit('refreshBalance'),
      })
    } else {
      list.push({
        id: 'wallet-healthy',
        title: '供货端钱包备付水位充足',
        desc: `当前可用 $${bal.toFixed(2)}（约 ¥${admallBalanceCny.value}），可连续承接约 ${plusCount} 笔 Plus 或 ${Math.floor(bal / 89.99)} 笔 Pro 100 自动派单。`,
        badge: `备付充足 · $${bal.toFixed(0)}`,
        tone: 'positive',
        cta: '供货网关',
        action: () => emit('navigate', '供货与同步'),
      })
    }
  }

  // 3. Low-stock SKU detection
  const lowStock = activeProducts.value
    .map(p => ({ p, stock: p.packages.reduce((s, k) => s + (k.stock || 0), 0) }))
    .filter(x => x.stock <= 12)
    .sort((a, b) => a.stock - b.stock)

  if (lowStock.length > 0) {
    const worst = lowStock[0]
    const cleanName = worst.p.name.slice(0, 18)
    list.push({
      id: 'low-stock',
      title: `${lowStock.length} 款在售规格库存偏紧`,
      desc: `其中「${cleanName}…」上游仅剩 ${worst.stock} 件库存，系统每几分钟自动拉取库存防超卖。`,
      badge: `最低余 ${worst.stock} 件`,
      tone: worst.stock <= 3 ? 'warn' : 'positive',
      cta: '查看货盘',
      action: () => emit('navigate', '商品与定价'),
    })
  }

  // 4. Margin & Inversion Guardrail status
  const inverted = props.admall?.invertedSkuCount || 0
  list.push({
    id: 'pricing-guard',
    title: inverted > 0 ? `拦截 ${inverted} 个成本倒挂规格` : '全局定价与防倒挂护航正常',
    desc: inverted > 0
      ? `上游涨价触发了 ${inverted} 个规格自动熔断保护，请前往商品定价面板一键重算。`
      : `${activeProducts.value.length} 款在售商品平均加价 +${avgCatalogMarginPct.value}%，Plus 主力档位稳守 ¥118 / 代理 ¥111。`,
    badge: inverted > 0 ? `${inverted} 项倒挂熔断` : `零倒挂 · 均利 +${avgCatalogMarginPct.value}%`,
    tone: inverted > 0 ? 'danger' : 'positive',
    cta: '调价规则',
    action: () => emit('navigate', '商品与定价'),
  })

  return list.slice(0, 3)
})

const recentOrders = computed(() => props.orders.slice(0, 6))
</script>

<template>
  <div class="ov-root">
    <!-- Top Welcome + Toolbar Row -->
    <div class="ov-hero">
      <div class="ov-hero-copy">
        <h1>欢迎回来，{{ userName || '管理员' }}</h1>
        <p class="tabular">{{ periodWindow.rangeText }} · {{ periodWindow.compareLabel }}</p>
      </div>

      <div class="ov-toolbar">
        <div class="ov-pill-seg" role="group" aria-label="统计周期">
          <Calendar :size="13" class="seg-lead-icon" />
          <button type="button" :class="{ active: period === 'today' }" @click="period = 'today'">今日</button>
          <button type="button" :class="{ active: period === '7d' }" @click="period = '7d'">近 7 天</button>
          <button type="button" :class="{ active: period === '30d' }" @click="period = '30d'">近 30 天</button>
          <button type="button" :class="{ active: period === 'ytd' }" @click="period = 'ytd'">今年累计</button>
        </div>

        <button
          type="button"
          class="ov-tool-btn"
          :class="{ active: comparePrev }"
          @click="comparePrev = !comparePrev"
        >
          <GitCompareArrows :size="13" />{{ comparePrev ? '已开环比' : '对比上期' }}
        </button>

        <button type="button" class="ov-tool-btn" @click="emit('navigate', '流量与埋点')">
          <BarChart3 :size="13" />流量与埋点
        </button>

        <button type="button" class="ov-tool-btn" :disabled="loading || busy" @click="emit('refresh')">
          <RefreshCw :size="13" />刷新
        </button>

        <button type="button" class="ov-export-btn" @click="emit('export')">
          <ArrowDownToLine :size="14" />导出经营报表
        </button>
      </div>
    </div>

    <!-- Row 0: Today's Live Business Pulse Strip (Always-on UTC+8 Daily Operations Board) -->
    <section class="ov-today-board" aria-label="今日营业信息">
      <header class="ov-today-head">
        <div class="today-title-wrap">
          <span class="today-pulse-pill"><i />今日营业实况</span>
          <strong class="today-date tabular">{{ todayView.dateKey }}（UTC+{{ todayView.tzOffsetHours }} 北京时间 00:00 至今）</strong>
        </div>

        <div class="today-head-right tabular">
          <span v-if="todayView.traffic.liveVisitors > 0" class="today-live-users">
            <Activity :size="12" />当前在线 <b>{{ todayView.traffic.liveVisitors }}</b> 人
          </span>
          <span class="today-yest-ref">
            昨日全天：已付 <b>{{ todayView.yesterday.paidCount }}</b> 笔 · 实收 <b>¥{{ money(todayView.yesterday.revenueCents) }}</b> · 净利 <b>¥{{ money(todayView.yesterday.netProfitCents) }}</b>
          </span>
        </div>
      </header>

      <div class="ov-today-grid tabular">
        <!-- 1. Today's Paid Revenue -->
        <div class="today-cell is-primary" @click="emit('navigate', '收款核对')">
          <div class="tc-label">
            <span>今日实收营业额</span>
            <span class="tc-delta" :class="`is-${todayView.sameHourDelta.dir}`">
              {{ todayView.sameHourDelta.dir === 'down' ? '▼ ' : todayView.revenueCents > 0 ? '▲ ' : '' }}{{ todayView.sameHourDelta.text }} 较昨日同刻
            </span>
          </div>
          <div class="tc-val">
            <small>¥</small>{{ money(todayView.revenueCents) }}
          </div>
          <div class="tc-sub">
            <span>昨日同刻 ¥{{ money(todayView.yesterday.sameHourRevenueCents) }}</span>
            <span>·</span>
            <span>客单均价 {{ todayView.paidCount > 0 ? `¥${money(todayView.avgOrderCents)}` : '—' }}</span>
          </div>
        </div>

        <!-- 2. Today's Orders & Conversion -->
        <div class="today-cell" @click="emit('navigate', '订单管理')">
          <div class="tc-label">
            <span>今日成交 / 下单转化</span>
            <CreditCard :size="13" class="tc-ico" />
          </div>
          <div class="tc-val">
            {{ todayView.paidCount }}<small class="tc-unit"> 笔已付 / {{ todayView.createdCount }} 笔下单</small>
          </div>
          <div class="tc-sub">
            <span :class="{ 'txt-pos': todayView.deliveredCount > 0 }">已交付 {{ todayView.deliveredCount }} 笔</span>
            <span>·</span>
            <span>付款率 {{ todayView.payRatePct }}%</span>
            <template v-if="todayView.pendingCount > 0">
              <span>·</span>
              <span class="txt-warn">待付 {{ todayView.pendingCount }} 笔</span>
            </template>
          </div>
        </div>

        <!-- 3. Today's Net Profit -->
        <div class="today-cell">
          <div class="tc-label">
            <span>今日实际净毛利</span>
            <span class="tc-rate">{{ todayView.marginPct }}% 净利率</span>
          </div>
          <div class="tc-val">
            <small>¥</small>{{ money(todayView.netProfitCents) }}
          </div>
          <div class="tc-sub">
            <span>供货成本 ¥{{ money(todayView.supplierCostCents) }}</span>
            <template v-if="todayView.agentCommissionCents > 0">
              <span>·</span>
              <span>分店分成 ¥{{ money(todayView.agentCommissionCents) }}</span>
            </template>
            <template v-if="todayView.refundCents > 0">
              <span>·</span>
              <span class="txt-warn">退款 ¥{{ money(todayView.refundCents) }}</span>
            </template>
          </div>
        </div>

        <!-- 4. Today's Payment Channels & Sub-shop Split -->
        <div class="today-cell" @click="emit('navigate', todayView.sources.subShops.paidCount > 0 ? '分店管理' : '收款核对')">
          <div class="tc-label">
            <span>收款渠道与分店贡献</span>
            <Store :size="13" class="tc-ico" />
          </div>
          <div class="tc-channels">
            <div class="tc-chan-item">
              <span>USDT 链上</span>
              <b>¥{{ money(todayView.channels.usdt.amountCents) }} <small>({{ todayView.channels.usdt.count }}笔)</small></b>
            </div>
            <div class="tc-chan-item">
              <span>支付宝直收</span>
              <b>¥{{ money(todayView.channels.alipay.amountCents) }} <small>({{ todayView.channels.alipay.count }}笔)</small></b>
            </div>
          </div>
          <div class="tc-sub">
            <span>主站 {{ todayView.sources.mainSite.paidCount }} 笔</span>
            <span>·</span>
            <span :class="{ 'txt-pos': todayView.sources.subShops.paidCount > 0 }">
              分店贡献 {{ todayView.sources.subShops.paidCount }} 笔（¥{{ money(todayView.sources.subShops.revenueCents) }}）
            </span>
          </div>
        </div>

        <!-- 5. Today's Traffic UV / PV -->
        <div class="today-cell" @click="emit('navigate', '流量与埋点')">
          <div class="tc-label">
            <span>今日进站访客流量</span>
            <Users :size="13" class="tc-ico" />
          </div>
          <div class="tc-val">
            {{ todayView.traffic.todayUv }}<small class="tc-unit"> UV · {{ todayView.traffic.todayPv }} PV</small>
          </div>
          <div class="tc-sub">
            <span>昨日全天 {{ todayView.traffic.yesterdayUv }} UV / {{ todayView.traffic.yesterdayPv }} PV</span>
          </div>
        </div>
      </div>
    </section>

    <!-- Row 1: 4 Signature KPI Cards (Ledgerly Tactile Shell Construction) -->
    <div class="ov-kpi-row">
      <!-- Card 1: Hero Revenue Card with Sparkline + Circular Action -->
      <article class="ov-kpi-shell is-hero">
        <div class="ov-kpi-hero-body">
          <div class="hero-metric-left">
            <div class="kpi-eyebrow">
              <span>实收总营收</span>
              <b class="live-dot-badge"><i />LIVE</b>
            </div>
            <div class="kpi-big tabular">
              <small>¥</small>{{ money(curStats.revenue) }}
              <TrendingUp v-if="curStats.revenue > 0" :size="15" class="kpi-trend-arrow" />
            </div>
          </div>

          <div class="hero-spark-wrap" aria-hidden="true">
            <svg viewBox="0 0 108 44" preserveAspectRatio="none">
              <defs>
                <linearGradient id="ovHeroSparkFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#10b981" stop-opacity="0.28" />
                  <stop offset="100%" stop-color="#10b981" stop-opacity="0.0" />
                </linearGradient>
              </defs>
              <path v-if="heroSparkPath.hasRevenue" :d="heroSparkPath.area" fill="url(#ovHeroSparkFill)" />
              <path :d="heroSparkPath.line" fill="none" stroke="#158067" stroke-width="2" stroke-linecap="round" />
              <circle :cx="heroSparkPath.last.x" :cy="heroSparkPath.last.y" r="4" fill="#158067" stroke="#ffffff" stroke-width="2" />
            </svg>
          </div>
        </div>

        <footer class="ov-kpi-foot">
          <span class="tabular">
            <b :class="revDelta.dir === 'down' ? 'is-down' : 'is-up'">
              {{ revDelta.dir === 'down' ? '▼ ' : curStats.revenue > 0 ? '▲ ' : '' }}{{ revDelta.text }}
            </b>
            累计净入账 ¥{{ money(finance?.netReceived ?? curStats.revenue) }}
          </span>
          <button type="button" class="hero-go-circle" aria-label="前往收款核对" @click="emit('navigate', '收款核对')">
            <ArrowRight :size="13" />
          </button>
        </footer>
      </article>

      <!-- Card 2: Net Profit -->
      <article class="ov-kpi-shell">
        <div class="ov-kpi-inner">
          <div class="kpi-eyebrow">
            <span>实际净毛利</span>
          </div>
          <div class="kpi-big tabular">
            <small>¥</small>{{ money(curStats.netProfit) }}
            <ArrowUpRight v-if="curStats.netProfit > 0" :size="15" class="kpi-trend-arrow" />
          </div>
        </div>
        <footer class="ov-kpi-foot tabular">
          <span>
            <b :class="profitDelta.dir === 'down' ? 'is-down' : 'is-up'">
              {{ curStats.marginPct }}%
            </b>
            实际毛利率 · 供货成本 ¥{{ money(curStats.cost) }}
          </span>
        </footer>
      </article>

      <!-- Card 3: Fulfillment & Exceptions -->
      <article class="ov-kpi-shell" style="cursor: pointer" @click="emit('navigate', attentionOrders.length ? '订单管理' : '售后工单')">
        <div class="ov-kpi-inner">
          <div class="kpi-eyebrow">
            <span>订单履约交付</span>
          </div>
          <div class="kpi-big tabular">
            <template v-if="curStats.paidCount > 0">
              {{ curStats.deliveryRate }}<small class="pct-unit">%</small>
            </template>
            <template v-else>
              {{ curStats.delivered }}<small class="pct-unit"> / {{ curStats.totalOrders }} 笔</small>
            </template>
          </div>
        </div>
        <footer class="ov-kpi-foot tabular">
          <span>
            <b :class="attentionOrders.length > 0 ? 'is-down' : 'is-up'">
              {{ attentionOrders.length > 0 ? `● ${attentionOrders.length} 笔异常` : `${curStats.paidCount} 笔已付 · 0 笔卡单` }}
            </b>
            · {{ openTickets.length }} 条待回工单
          </span>
        </footer>
      </article>

      <!-- Card 4: Admall Supplier Wallet -->
      <article class="ov-kpi-shell" style="cursor: pointer" @click="emit('navigate', '供货与同步')">
        <div class="ov-kpi-inner">
          <div class="kpi-eyebrow">
            <span>供货端可用余额</span>
            <Wallet :size="13" style="color: var(--muted)" />
          </div>
          <div class="kpi-big tabular">
            <template v-if="admallBalanceUsd != null">
              <small>$</small>{{ admallBalanceUsd.toFixed(2) }}
            </template>
            <template v-else>待同步</template>
          </div>
        </div>
        <footer class="ov-kpi-foot tabular">
          <span>
            <b :class="admallBalanceUsd != null && admallBalanceUsd < 89.99 ? 'is-warn-txt' : 'is-up'">
              {{ admallBalanceCny != null ? `≈ ¥${admallBalanceCny}` : '点击查询' }}
            </b>
            · {{ activeProducts.length }} 款在售 ×{{ admall?.cnyMultiplier || 6.665 }}
          </span>
        </footer>
      </article>
    </div>

    <!-- Row 2: Main 2-Column Analytics (2fr Growth Area Chart + 1fr Brand Donut) -->
    <div class="ov-mid-grid">
      <!-- Main Interactive SVG Area/Line Chart -->
      <section class="ov-card ov-chart-card">
        <header class="ov-card-bar">
          <div class="bar-title-group">
            <span class="ov-card-kicker">营收与毛利走势（真实订单）</span>
          </div>

          <div class="bar-actions">
            <div class="ov-mini-tabs">
              <button v-if="period === 'today'" type="button" :class="{ active: granularity === 'hour' }" @click="granularity = 'hour'">按时段</button>
              <button type="button" :class="{ active: granularity === 'day' }" @click="granularity = 'day'">按日</button>
              <button type="button" :class="{ active: granularity === 'week' }" @click="granularity = 'week'">按周</button>
              <button type="button" :class="{ active: granularity === 'month' }" @click="granularity = 'month'">按月</button>
            </div>
            <button type="button" class="ov-ghost-pill" @click="emit('navigate', '订单管理')">
              订单明细 <ArrowUpRight :size="12" />
            </button>
          </div>
        </header>

        <div class="ov-chart-subbar">
          <div class="subbar-metric">
            <strong class="tabular">{{ chartHeadline.value }}</strong>
            <span>{{ chartHeadline.sub }}</span>
          </div>
          <div class="ov-legend">
            <span><i class="dot-solid" />本期实收</span>
            <span><i class="dot-dashed" />{{ comparePrev ? '上期同期' : '供货成本' }}</span>
          </div>
        </div>

        <div class="ov-svg-stage" @mouseleave="hoverIdx = null">
          <svg :viewBox="`0 0 ${SVG_W} ${SVG_H}`" class="ov-trend-svg">
            <defs>
              <linearGradient id="ovBarGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#10b981" />
                <stop offset="100%" stop-color="#0f766e" stop-opacity="0.88" />
              </linearGradient>
              <linearGradient id="ovBarActiveGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#059669" />
                <stop offset="100%" stop-color="#065f46" />
              </linearGradient>
            </defs>

            <!-- Horizontal Y Gridlines & Labels -->
            <g v-for="(t, idx) in chartGeom.yTicks" :key="idx">
              <line :x1="PAD_L" :x2="SVG_W - PAD_R" :y1="t.y" :y2="t.y" class="svg-grid-line" :class="{ 'is-base': idx === chartGeom.yTicks.length - 1 }" />
              <text :x="PAD_L - 8" :y="t.y + 3.5" text-anchor="end" class="svg-axis-txt tabular">{{ t.label }}</text>
            </g>

            <!-- Active Column Spotlight -->
            <rect
              v-if="activePoint"
              :x="activePoint.coord.x - chartGeom.slotW / 2"
              :y="PAD_T"
              :width="chartGeom.slotW"
              :height="chartGeom.baselineY - PAD_T"
              rx="4"
              class="svg-hover-band"
            />

            <!-- Rounded Daily Revenue Bars -->
            <g v-for="(b, i) in chartGeom.bars" :key="`bar-${i}`">
              <rect
                :x="b.x"
                :y="b.y"
                :width="b.w"
                :height="b.h"
                :rx="b.hasVal ? Math.min(4, b.w / 2) : 1.25"
                :fill="b.hasVal ? (activePoint?.idx === i ? 'url(#ovBarActiveGrad)' : 'url(#ovBarGrad)') : 'var(--border-strong)'"
                :opacity="hoverIdx !== null && activePoint?.idx !== i ? (b.hasVal ? 0.38 : 0.28) : (b.hasVal ? 0.94 : 0.45)"
                class="svg-bar"
              />
            </g>

            <!-- Secondary Dashed Comparison Line (only when secondary has data) -->
            <path
              v-if="chartGeom.secondaryLine"
              :d="chartGeom.secondaryLine"
              fill="none"
              class="svg-line-secondary"
              stroke-width="1.6"
              stroke-dasharray="4 4"
            />
            <circle
              v-if="activePoint && chartGeom.hasSecondary && activePoint.secCoord"
              :cx="activePoint.secCoord.x"
              :cy="activePoint.secCoord.y"
              r="3.8"
              class="svg-node-sec"
            />

            <!-- X-Axis Labels & Full-Column Invisible Hover Targets -->
            <g v-for="(pt, i) in chartGeom.pts" :key="`col-${i}`">
              <text
                v-if="chartGeom.showLabel(i) || activePoint?.idx === i"
                :x="chartGeom.primaryCoords[i].x"
                :y="SVG_H - 8"
                text-anchor="middle"
                class="svg-axis-txt tabular"
                :class="{ 'is-active': activePoint?.idx === i }"
              >
                {{ pt.label }}
              </text>
              <rect
                :x="chartGeom.primaryCoords[i].x - chartGeom.slotW / 2"
                :y="PAD_T"
                :width="chartGeom.slotW"
                :height="chartGeom.baselineY - PAD_T + 22"
                fill="transparent"
                style="cursor: pointer"
                @mouseenter="hoverIdx = i"
              />
            </g>
          </svg>

          <!-- Floating Tooltip Card (auto-avoids edges & hovered bar) -->
          <div
            v-if="activePoint"
            class="ov-chart-tooltip tabular"
            :class="`align-${activePoint.align}`"
            :style="{ left: `${activePoint.leftPct}%` }"
          >
            <div class="tt-head">
              <strong>{{ activePoint.pt.fullTitle }}</strong>
              <span class="tt-count">{{ activePoint.pt.orderCount }} 笔成交</span>
            </div>
            <div class="tt-row">
              <span><i class="tt-dot is-pri" />{{ activePoint.pt.primaryLabel.split(' ')[0] }}</span>
              <b>{{ activePoint.pt.primaryLabel.split(' ')[1] }}</b>
            </div>
            <div class="tt-row">
              <span><i class="tt-dot is-sec" />{{ activePoint.pt.secondaryLabel.split(' ')[0] }}</span>
              <b>{{ activePoint.pt.secondaryLabel.split(' ')[1] }}</b>
            </div>
            <div class="tt-row is-net">
              <span><i class="tt-dot is-lime" />{{ activePoint.pt.netLabel.split(' ')[0] }}</span>
              <b>{{ activePoint.pt.netLabel.split(' ')[1] }}</b>
            </div>
          </div>
        </div>
      </section>

      <!-- Right: Donut Ring Breakdown -->
      <section class="ov-card ov-donut-card">
        <header class="ov-card-bar">
          <span class="ov-card-kicker">品牌实收占比</span>
          <button type="button" class="ov-ghost-pill" @click="emit('navigate', '商品与定价')">
            商品库 <ArrowUpRight :size="12" />
          </button>
        </header>

        <div class="donut-wrap">
          <svg viewBox="0 0 156 156" class="donut-svg">
            <circle cx="78" cy="78" r="58" fill="none" class="donut-track" stroke-width="15" />
            <circle
              v-for="seg in donutData.segments"
              :key="seg.name"
              cx="78"
              cy="78"
              r="58"
              fill="none"
              :stroke="seg.color"
              stroke-width="15"
              :stroke-dasharray="seg.dashArray"
              :stroke-dashoffset="seg.dashOffset"
              transform="rotate(-90 78 78)"
            />
          </svg>
          <div class="donut-center tabular">
            <small>{{ donutData.centerLabel }}</small>
            <strong>{{ donutData.centerValue }}</strong>
          </div>
        </div>

        <ul class="donut-legend tabular">
          <li v-for="seg in donutData.segments" :key="seg.name">
            <span class="dl-name">
              <i :style="{ background: seg.color }" />
              {{ seg.name }}
            </span>
            <strong class="dl-val">{{ seg.displayVal }}</strong>
            <small class="dl-pct">{{ seg.pct }}%</small>
          </li>
        </ul>
      </section>
    </div>

    <!-- Row 3: 3-Column Bottom Intelligence Grid (Waterfall + Margin Heatmap + Smart Insights) -->
    <div class="ov-bot-grid">
      <!-- 1. Waterfall Profit Movement -->
      <section class="ov-card">
        <header class="ov-card-bar">
          <span class="ov-card-kicker">订单资金流向（真实账目）</span>
        </header>

        <div class="wf-head">
          <strong class="tabular">{{ waterfallChart.headline }}</strong>
          <span>{{ waterfallChart.sub }}</span>
        </div>

        <div class="wf-stage tabular">
          <div v-for="b in waterfallChart.bars" :key="b.label" class="wf-col">
            <div class="wf-track">
              <div
                class="wf-bar"
                :class="`is-${b.tone}`"
                :style="{ top: `${b.topPct}%`, height: `${b.heightPct}%` }"
              >
                <span class="wf-val">{{ b.displayDelta }}</span>
              </div>
            </div>
            <small class="wf-label">{{ b.label }}</small>
          </div>
        </div>
      </section>

      <!-- 2. Core Tier Margin & Stock Heatmap Matrix -->
      <section class="ov-card">
        <header class="ov-card-bar">
          <span class="ov-card-kicker">核心档位毛利矩阵</span>
          <span class="hm-scale-legend">
            Low
            <i class="lvl-1" /><i class="lvl-2" /><i class="lvl-3" /><i class="lvl-4" />
            High
          </span>
        </header>

        <div class="hm-table-wrap tabular">
          <table class="hm-table">
            <thead>
              <tr>
                <th>档位</th>
                <th>底价</th>
                <th>代理</th>
                <th>零售</th>
                <th>代利</th>
                <th>零利</th>
                <th>现货</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="r in heatmapRows"
                :key="r.key"
                title="点击编辑该主力规格定价"
                @click="emit('editProduct', r.product)"
              >
                <td class="hm-row-name">{{ r.name }}</td>
                <td><span class="hm-pill lvl-neutral">{{ r.costText }}</span></td>
                <td><span class="hm-pill lvl-1">{{ r.agentText }}</span></td>
                <td><span class="hm-pill lvl-2">{{ r.retailText }}</span></td>
                <td><span class="hm-pill" :class="r.agTone">{{ r.agPctText }}</span></td>
                <td><span class="hm-pill" :class="r.retTone">{{ r.retPctText }}</span></td>
                <td><span class="hm-pill" :class="r.stockTone">{{ r.stock }}</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <!-- 3. Smart Operational Insights -->
      <section class="ov-card">
        <header class="ov-card-bar">
          <div class="bar-title-group">
            <span class="ov-card-kicker">智能经营洞察</span>
            <b class="ov-ai-pill"><Sparkles :size="11" />{{ smartInsights.length }} 项建议</b>
          </div>
          <ShieldCheck :size="15" style="color: var(--muted)" />
        </header>

        <div class="ins-list">
          <article v-for="ins in smartInsights" :key="ins.id" class="ins-item">
            <div class="ins-top">
              <AlertTriangle v-if="ins.tone !== 'positive'" :size="14" class="ins-ico is-warn" />
              <CheckCircle2 v-else :size="14" class="ins-ico is-ok" />
              <strong>{{ ins.title }}</strong>
            </div>
            <p>{{ ins.desc }}</p>
            <div class="ins-foot">
              <span class="ins-badge tabular" :class="`is-${ins.tone}`">{{ ins.badge }}</span>
              <button type="button" class="ins-link" @click="ins.action()">
                {{ ins.cta }} <ArrowRight :size="12" />
              </button>
            </div>
          </article>
        </div>
      </section>
    </div>

    <!-- Row 4: Compact Recent Orders Stream -->
    <section class="ov-card ov-recent-card">
      <header class="ov-card-bar">
        <div class="bar-title-group">
          <span class="ov-card-kicker">最新实时订单流</span>
          <small class="recent-count tabular">共 {{ orders.length }} 笔记录</small>
        </div>
        <button type="button" class="ov-ghost-pill" @click="emit('navigate', '订单管理')">
          查看全部订单 <ArrowRight :size="12" />
        </button>
      </header>

      <div v-if="!recentOrders.length" class="ov-empty-orders">
        <p>当前暂无客户下单记录。前台 <strong>{{ activeProducts.length }}</strong> 款商品已就绪，首笔订单到达后将在此实时滚动展示。</p>
        <button type="button" class="ov-ghost-pill" @click="emit('navigate', '商品与定价')">检查在售商品与定价 <ArrowRight :size="12" /></button>
      </div>

      <div v-else class="recent-table-scroll">
        <table class="recent-table tabular">
          <thead>
            <tr>
              <th>订单号</th>
              <th>商品与规格</th>
              <th>客户联系</th>
              <th>实收金额</th>
              <th>付款</th>
              <th>交付状态</th>
              <th>下单时间</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="o in recentOrders" :key="o.id" @click="emit('openOrder', o)">
              <td><strong>{{ o.id }}</strong></td>
              <td class="recent-prod-cell">
                <span>{{ o.snapshot.name }}</span>
                <small>×{{ o.snapshot.quantity || 1 }}</small>
              </td>
              <td>{{ o.contact }}</td>
              <td><strong>¥{{ money(o.amount) }}</strong></td>
              <td>{{ paymentLabel(o.payment) }}</td>
              <td>
                <span class="status-dot-pill" :class="`tone-${o.progress.tone}`">{{ orderLabel(o) }}</span>
              </td>
              <td style="color: var(--muted)">{{ date(o.created_at) }}</td>
              <td style="text-align: right">
                <button type="button" class="ins-link" @click.stop="emit('openOrder', o)">详情 →</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>

<style scoped>
.ov-root {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* Hero Row */
.ov-hero {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}
.ov-hero-copy h1 {
  margin: 0 0 4px;
  font-size: 23px;
  font-weight: 720;
  letter-spacing: -0.03em;
  color: var(--ink);
}
.ov-hero-copy p {
  margin: 0;
  font-size: 12.5px;
  color: var(--muted);
}

.ov-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.ov-pill-seg {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  height: 34px;
  padding: 3px 5px 3px 9px;
  border-radius: 9px;
  background: var(--card);
  border: 1px solid var(--border-strong);
  box-shadow: var(--btn-shadow);
}
.seg-lead-icon {
  color: var(--muted);
  margin-right: 4px;
}
.ov-pill-seg button {
  height: 26px;
  padding: 0 9px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 560;
  color: var(--muted);
  transition: all 0.14s ease;
}
.ov-pill-seg button:hover {
  color: var(--ink);
}
.ov-pill-seg button.active {
  background: var(--surface);
  color: var(--ink);
  font-weight: 650;
}

.ov-tool-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 11px;
  border-radius: 9px;
  background: var(--card);
  border: 1px solid var(--border-strong);
  box-shadow: var(--btn-shadow);
  font-size: 12px;
  font-weight: 580;
  color: var(--ink-2);
  transition: all 0.14s ease;
}
.ov-tool-btn:hover:not(:disabled) {
  border-color: var(--accent-border);
  color: var(--ink);
}
.ov-tool-btn.active {
  background: var(--accent-tint);
  border-color: var(--positive-border);
  color: var(--accent);
}

.ov-export-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 14px;
  border-radius: 9px;
  background: #111827;
  color: #ffffff;
  font-size: 12.5px;
  font-weight: 620;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.18), 0 2px 6px rgba(15, 23, 42, 0.18);
  transition: transform 0.12s ease, opacity 0.14s ease;
}
[data-theme="dark"] .ov-export-btn {
  background: #f4f4f6;
  color: #0c0c0e;
}
.ov-export-btn:hover {
  opacity: 0.92;
}

/* Row 1: Ledgerly Nested Tactile KPI Shells */
.ov-kpi-row {
  display: grid;
  grid-template-columns: 1.22fr 1fr 1fr 1fr;
  gap: 12px;
}

.ov-kpi-shell {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 4px;
  display: flex;
  flex-direction: column;
  transition: border-color 0.16s ease, box-shadow 0.16s ease;
}
.ov-kpi-shell:hover {
  border-color: var(--border-strong);
  box-shadow: var(--panel-shadow);
}

.ov-kpi-shell.is-hero {
  background: linear-gradient(130deg, var(--card) 35%, var(--accent-tint) 100%);
  border-color: var(--positive-border);
}

.ov-kpi-hero-body {
  background: linear-gradient(120deg, var(--card) 48%, rgba(16, 185, 129, 0.08) 100%);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 13px 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.ov-kpi-inner {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 13px 15px;
}

.kpi-eyebrow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 11px;
  font-weight: 650;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  color: var(--muted);
  margin-bottom: 8px;
}

.live-dot-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--positive-bg);
  border: 1px solid var(--positive-border);
  color: var(--positive-ink);
  font-size: 10px;
  font-weight: 700;
}
.live-dot-badge i {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: #10b981;
}

.kpi-big {
  display: flex;
  align-items: baseline;
  gap: 3px;
  font-size: 25px;
  font-weight: 740;
  letter-spacing: -0.035em;
  line-height: 1.1;
  color: var(--ink);
}
.kpi-big small {
  font-size: 15px;
  font-weight: 600;
  color: var(--muted);
}
.kpi-big .pct-unit {
  font-size: 14px;
  margin-left: 1px;
}
.kpi-trend-arrow {
  color: var(--positive-ink);
  margin-left: 3px;
  align-self: center;
}
.kpi-trend-arrow.is-warn {
  color: var(--danger-ink);
}

.hero-spark-wrap {
  width: 104px;
  height: 44px;
  flex-shrink: 0;
}
.hero-spark-wrap svg {
  width: 100%;
  height: 100%;
  overflow: visible;
}

.ov-kpi-foot {
  padding: 7px 11px 4px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 11.5px;
  color: var(--muted);
}
.ov-kpi-foot b.is-up {
  color: var(--positive-ink);
  font-weight: 650;
  margin-right: 4px;
}
.ov-kpi-foot b.is-down {
  color: var(--danger-ink);
  font-weight: 650;
  margin-right: 4px;
}
.ov-kpi-foot b.is-warn-txt {
  color: var(--warn-ink);
  font-weight: 650;
}

.hero-go-circle {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: #158067;
  color: #ffffff;
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
  transition: transform 0.14s ease;
}
.hero-go-circle:hover {
  transform: translateX(2px);
}

/* Shared Analytics Cards */
.ov-card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 16px 18px;
  box-shadow: var(--panel-shadow);
  display: flex;
  flex-direction: column;
}

.ov-card-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 12px;
  flex-wrap: wrap;
}
.bar-title-group {
  display: flex;
  align-items: center;
  gap: 8px;
}
.ov-card-kicker {
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--muted);
}

.ov-micro-switch,
.ov-mini-tabs {
  display: inline-flex;
  padding: 2px;
  border-radius: 7px;
  background: var(--surface);
  border: 1px solid var(--border);
}
.ov-micro-switch button,
.ov-mini-tabs button {
  padding: 3px 8px;
  border-radius: 5px;
  font-size: 11px;
  font-weight: 580;
  color: var(--muted);
}
.ov-micro-switch button.active,
.ov-mini-tabs button.active {
  background: var(--card);
  color: var(--ink);
  font-weight: 650;
  box-shadow: var(--seg-active-shadow);
}

.bar-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.ov-ghost-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 9px;
  border-radius: 7px;
  border: 1px solid var(--border-strong);
  background: var(--card);
  font-size: 11.5px;
  font-weight: 580;
  color: var(--ink-2);
}
.ov-ghost-pill:hover {
  border-color: var(--accent-border);
  color: var(--ink);
}

/* Row 2 Grid */
.ov-mid-grid {
  display: grid;
  grid-template-columns: minmax(0, 2.05fr) minmax(0, 1fr);
  gap: 12px;
}

.ov-chart-subbar {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
  flex-wrap: wrap;
}
.subbar-metric {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
}
.subbar-metric strong {
  font-size: 22px;
  font-weight: 740;
  letter-spacing: -0.03em;
  color: var(--ink);
}
.subbar-metric span {
  font-size: 12px;
  color: var(--muted);
}

.ov-legend {
  display: flex;
  align-items: center;
  gap: 14px;
  font-size: 11.5px;
  color: var(--muted);
}
.ov-legend span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.dot-solid {
  width: 8px;
  height: 8px;
  border-radius: 2px;
  background: #158067;
}
.dot-dashed {
  width: 12px;
  height: 0;
  border-top: 2px dashed var(--muted);
}

.ov-svg-stage {
  position: relative;
  margin-top: auto;
}
.ov-trend-svg {
  width: 100%;
  height: auto;
  display: block;
}
.svg-grid-line {
  stroke: var(--border);
  stroke-width: 1;
  stroke-dasharray: 2 3;
}
.svg-grid-line.is-base {
  stroke-dasharray: none;
  stroke: var(--border-strong);
}
.svg-hover-band {
  fill: var(--positive-bg);
  opacity: 0.42;
  transition: x 0.12s ease;
}
.svg-bar {
  transition: opacity 0.14s ease, fill 0.14s ease;
}
.svg-line-secondary {
  stroke: var(--muted);
  opacity: 0.55;
}
.svg-node-sec {
  fill: var(--card);
  stroke: var(--muted);
  stroke-width: 1.8;
}
.svg-axis-txt {
  font-size: 10px;
  fill: var(--muted);
}
.svg-axis-txt.is-active {
  fill: var(--ink);
  font-weight: 700;
}

.ov-chart-tooltip {
  position: absolute;
  top: 6px;
  transform: translateX(-50%);
  min-width: 176px;
  padding: 9px 11px;
  border-radius: 10px;
  background: var(--card);
  border: 1px solid var(--border-strong);
  box-shadow: var(--menu-shadow);
  pointer-events: none;
  font-size: 11.5px;
  z-index: 4;
  transition: left 0.12s ease;
}
.ov-chart-tooltip.align-right {
  transform: translateX(calc(-100% - 14px));
}
.ov-chart-tooltip.align-left {
  transform: translateX(14px);
}
.tt-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 5px;
}
.tt-head strong {
  font-size: 12px;
  color: var(--ink);
}
.tt-count {
  font-size: 10.5px;
  font-weight: 600;
  color: var(--positive-ink);
  background: var(--positive-bg);
  padding: 1px 6px;
  border-radius: 999px;
}
.tt-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 1.5px 0;
  color: var(--muted);
}
.tt-row b {
  color: var(--ink);
  font-weight: 650;
}
.tt-row.is-net b {
  color: var(--positive-ink);
}
.tt-dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  margin-right: 5px;
}
.tt-dot.is-pri { background: #158067; }
.tt-dot.is-sec { background: #94a3b8; }
.tt-dot.is-lime { background: #10b981; }

/* Donut Card */
.donut-wrap {
  position: relative;
  width: 158px;
  height: 158px;
  margin: 4px auto 14px;
}
.donut-svg {
  width: 100%;
  height: 100%;
}
.donut-track {
  stroke: var(--surface);
}
.donut-center {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
}
.donut-center small {
  font-size: 10.5px;
  font-weight: 650;
  letter-spacing: 0.04em;
  color: var(--muted);
}
.donut-center strong {
  font-size: 20px;
  font-weight: 740;
  letter-spacing: -0.03em;
  color: var(--ink);
  margin-top: 2px;
}

.donut-legend {
  list-style: none;
  margin: auto 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.donut-legend li {
  display: grid;
  grid-template-columns: 1fr auto 44px;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
}
.dl-name {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--ink-2);
  font-weight: 550;
}
.dl-name i {
  width: 8px;
  height: 8px;
  border-radius: 2.5px;
}
.dl-val {
  font-weight: 680;
  color: var(--ink);
  text-align: right;
}
.dl-pct {
  color: var(--muted);
  text-align: right;
  font-size: 11.5px;
}

/* Row 3: 3-Column Bottom Grid */
.ov-bot-grid {
  display: grid;
  grid-template-columns: 1fr 1.22fr 1fr;
  gap: 12px;
}

/* Waterfall */
.wf-head {
  margin-bottom: 12px;
}
.wf-head strong {
  display: block;
  font-size: 21px;
  font-weight: 740;
  letter-spacing: -0.03em;
  color: var(--ink);
}
.wf-head span {
  font-size: 11.5px;
  color: var(--muted);
}

.wf-stage {
  flex: 1;
  min-height: 185px;
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 10px;
  padding-top: 18px;
}
.wf-col {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}
.wf-track {
  position: relative;
  width: 100%;
  max-width: 38px;
  flex: 1;
  border-bottom: 1px solid var(--border);
}
.wf-bar {
  position: absolute;
  left: 0;
  right: 0;
  border-radius: 6px;
  min-height: 8px;
  transition: all 0.22s ease;
}
.wf-bar.is-pos {
  background: linear-gradient(180deg, #34b396 0%, #158067 100%);
}
.wf-bar.is-step-pos {
  background: linear-gradient(180deg, #6ee7b7 0%, #2ca588 100%);
}
.wf-bar.is-warn {
  background: linear-gradient(180deg, #fbbf24 0%, #ea9a15 100%);
}
.wf-bar.is-neg {
  background: linear-gradient(180deg, #fb7185 0%, #e14d67 100%);
}
.wf-bar.is-net {
  background: linear-gradient(180deg, #16795f 0%, #0e4f3e 100%);
}

.wf-val {
  position: absolute;
  bottom: calc(100% + 4px);
  left: 50%;
  transform: translateX(-50%);
  white-space: nowrap;
  font-size: 10.5px;
  font-weight: 680;
  color: var(--ink-2);
}
.wf-label {
  font-size: 11px;
  color: var(--muted);
  white-space: nowrap;
}

/* Heatmap Matrix */
.hm-scale-legend {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: var(--muted);
}
.hm-scale-legend i {
  width: 9px;
  height: 9px;
  border-radius: 2.5px;
}
.hm-scale-legend i.lvl-1 { background: #dff4ec; }
.hm-scale-legend i.lvl-2 { background: #a8dfd0; }
.hm-scale-legend i.lvl-3 { background: #4cb097; }
.hm-scale-legend i.lvl-4 { background: #158067; }

.hm-table-wrap {
  overflow-x: auto;
}
.hm-table {
  width: 100%;
  border-collapse: separate;
  border-spacing: 3px 4px;
  font-size: 11.5px;
}
.hm-table th {
  font-size: 10.5px;
  font-weight: 600;
  color: var(--muted);
  text-align: center;
  padding-bottom: 3px;
}
.hm-table th:first-child {
  text-align: left;
}
.hm-table tbody tr {
  cursor: pointer;
}
.hm-table tbody tr:hover .hm-row-name {
  color: var(--accent);
}
.hm-row-name {
  font-weight: 620;
  color: var(--ink-2);
  white-space: nowrap;
  padding-right: 4px;
}
.hm-pill {
  display: block;
  text-align: center;
  padding: 4px 5px;
  border-radius: 5px;
  font-weight: 650;
  font-size: 11px;
  line-height: 1.2;
}
.hm-pill.lvl-neutral {
  background: var(--surface);
  color: var(--ink-2);
}
.hm-pill.lvl-1 {
  background: #e3f6ef;
  color: #115e49;
}
.hm-pill.lvl-2 {
  background: #bceadb;
  color: #0d4f3d;
}
.hm-pill.lvl-3 {
  background: #4cb097;
  color: #ffffff;
}
.hm-pill.lvl-4 {
  background: #167c63;
  color: #ffffff;
}
.hm-pill.warn {
  background: var(--warn-bg);
  color: var(--warn-ink);
}
[data-theme="dark"] .hm-pill.lvl-1 {
  background: rgba(16, 185, 129, 0.14);
  color: #6ee7b7;
}
[data-theme="dark"] .hm-pill.lvl-2 {
  background: rgba(16, 185, 129, 0.26);
  color: #a7f3d0;
}

/* Smart Insights */
.ov-ai-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 999px;
  background: #ecfccb;
  color: #3f6212;
  font-size: 10.5px;
  font-weight: 700;
}
[data-theme="dark"] .ov-ai-pill {
  background: rgba(132, 204, 22, 0.18);
  color: #bef264;
}

.ins-list {
  display: flex;
  flex-direction: column;
}
.ins-item {
  padding: 10px 0;
  border-bottom: 1px solid var(--border);
}
.ins-item:first-child {
  padding-top: 2px;
}
.ins-item:last-child {
  border-bottom: 0;
  padding-bottom: 0;
}
.ins-top {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 4px;
}
.ins-top strong {
  font-size: 13px;
  font-weight: 660;
  color: var(--ink);
}
.ins-ico.is-warn { color: var(--warn-ink); flex-shrink: 0; }
.ins-ico.is-ok { color: var(--positive-ink); flex-shrink: 0; }

.ins-item p {
  margin: 0 0 8px;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--muted);
}
.ins-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.ins-badge {
  padding: 2px 8px;
  border-radius: 5px;
  font-size: 11px;
  font-weight: 660;
}
.ins-badge.is-positive {
  background: #ecfccb;
  color: #365314;
}
.ins-badge.is-warn {
  background: var(--warn-bg);
  color: var(--warn-ink);
}
.ins-badge.is-danger {
  background: var(--danger-bg);
  color: var(--danger-ink);
}
[data-theme="dark"] .ins-badge.is-positive {
  background: rgba(16, 185, 129, 0.16);
  color: #6ee7b7;
}

.ins-link {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 11.5px;
  font-weight: 650;
  color: var(--accent);
}
.ins-link:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}

/* Recent Orders Stream */
.recent-count {
  font-size: 11.5px;
  color: var(--muted);
}
.ov-empty-orders {
  padding: 16px 14px;
  border-radius: 10px;
  background: var(--card-subtle);
  border: 1px dashed var(--border-strong);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.ov-empty-orders p {
  margin: 0;
  font-size: 12.5px;
  color: var(--muted);
}

.recent-table-scroll {
  overflow-x: auto;
}
.recent-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
}
.recent-table th,
.recent-table td {
  padding: 9px 10px;
  text-align: left;
  border-bottom: 1px solid var(--border);
}
.recent-table th {
  font-size: 11px;
  font-weight: 650;
  color: var(--muted);
}
.recent-table tbody tr {
  cursor: pointer;
  transition: background-color 0.12s ease;
}
.recent-table tbody tr:hover {
  background: var(--card-subtle);
}
.recent-table tbody tr:last-child td {
  border-bottom: 0;
}
.recent-prod-cell {
  max-width: 280px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.recent-prod-cell small {
  margin-left: 6px;
  color: var(--muted);
}

.status-dot-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 620;
  background: var(--surface);
  color: var(--ink-2);
}
.status-dot-pill.tone-success {
  background: var(--positive-bg);
  color: var(--positive-ink);
}
.status-dot-pill.tone-warning {
  background: var(--warn-bg);
  color: var(--warn-ink);
}
.status-dot-pill.tone-error {
  background: var(--danger-bg);
  color: var(--danger-ink);
}

/* Row 0: Today's Live Business Pulse Board */
.ov-today-board {
  background: linear-gradient(135deg, var(--card) 55%, var(--accent-tint) 100%);
  border: 1px solid var(--positive-border);
  border-radius: 15px;
  padding: 13px 15px 14px;
  box-shadow: var(--panel-shadow);
  display: flex;
  flex-direction: column;
  gap: 11px;
}

.ov-today-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.today-title-wrap {
  display: flex;
  align-items: center;
  gap: 9px;
  flex-wrap: wrap;
}

.today-pulse-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 9px;
  border-radius: 999px;
  background: var(--positive-bg);
  border: 1px solid var(--positive-border);
  color: var(--positive-ink);
  font-size: 11.5px;
  font-weight: 700;
}
.today-pulse-pill i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #10b981;
  box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.22);
}

.today-date {
  font-size: 12.5px;
  font-weight: 640;
  color: var(--ink-2);
}

.today-head-right {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  font-size: 12px;
  color: var(--muted);
}

.today-live-users {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--card);
  border: 1px solid var(--border);
  color: var(--positive-ink);
  font-weight: 630;
}

.today-yest-ref b {
  color: var(--ink);
  font-weight: 660;
}

.ov-today-grid {
  display: grid;
  grid-template-columns: 1.15fr 1.08fr 1.05fr 1.18fr 0.95fr;
  gap: 10px;
}

.today-cell {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 11px;
  padding: 11px 13px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 6px;
  cursor: pointer;
  transition: border-color 0.14s ease, transform 0.14s ease;
}
.today-cell:hover {
  border-color: var(--accent-border);
}
.today-cell.is-primary {
  background: linear-gradient(125deg, var(--card) 52%, rgba(16, 185, 129, 0.08) 100%);
  border-color: var(--positive-border);
}

.tc-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 11.5px;
  font-weight: 650;
  color: var(--muted);
}
.tc-ico {
  color: var(--muted);
  flex-shrink: 0;
}
.tc-delta {
  font-size: 10.5px;
  font-weight: 680;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--surface);
  color: var(--muted);
}
.tc-delta.is-up {
  background: var(--positive-bg);
  color: var(--positive-ink);
}
.tc-delta.is-down {
  background: var(--danger-bg);
  color: var(--danger-ink);
}
.tc-rate {
  font-size: 10.5px;
  font-weight: 670;
  color: var(--positive-ink);
}

.tc-val {
  display: flex;
  align-items: baseline;
  gap: 2px;
  font-size: 21px;
  font-weight: 740;
  letter-spacing: -0.03em;
  line-height: 1.15;
  color: var(--ink);
}
.tc-val small {
  font-size: 13px;
  font-weight: 600;
  color: var(--muted);
}
.tc-val small.tc-unit {
  font-size: 12px;
  margin-left: 3px;
}

.tc-channels {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 1px 0;
}
.tc-chan-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: var(--ink-2);
}
.tc-chan-item b {
  font-weight: 680;
  color: var(--ink);
}
.tc-chan-item small {
  font-weight: 500;
  color: var(--muted);
}

.tc-sub {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  font-size: 11px;
  color: var(--muted);
}
.tc-sub .txt-pos {
  color: var(--positive-ink);
  font-weight: 640;
}
.tc-sub .txt-warn {
  color: var(--warn-ink);
  font-weight: 640;
}

@media (max-width: 1220px) {
  .ov-today-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .ov-kpi-row {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .ov-mid-grid,
  .ov-bot-grid {
    grid-template-columns: 1fr;
  }
}
@media (max-width: 600px) {
  .ov-today-grid,
  .ov-kpi-row {
    grid-template-columns: 1fr;
  }
}
</style>
