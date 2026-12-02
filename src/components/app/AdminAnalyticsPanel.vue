<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  Filter,
  Flame,
  Globe,
  Laptop,
  Layers,
  Monitor,
  MousePointerClick,
  RefreshCw,
  Search,
  Server,
  Smartphone,
  Sparkles,
  Tablet,
  TrendingUp,
  Users,
  X,
} from '@lucide/vue'
import { api } from '../../lib/api'
import type {
  AnalyticsDeviceType,
  AnalyticsEventType,
  AnalyticsOverviewPayload,
  AnalyticsRange,
  AnalyticsShareItem,
} from '../../lib/tracker'

interface Point2D {
  x: number
  y: number
}

const props = defineProps<{
  activeProducts: number
  totalProducts: number
  inStockSkus: number
  admallMode: string
  balanceText: string
}>()

function buildMonotoneCubicPath(pts: Point2D[]): string {
  const n = pts.length
  if (n === 0) return ''
  if (n === 1) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`
  if (n === 2) {
    return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)} L ${pts[1].x.toFixed(1)} ${pts[1].y.toFixed(1)}`
  }

  const dx: number[] = []
  const dy: number[] = []
  const m: number[] = []
  for (let i = 0; i < n - 1; i++) {
    const dxi = Math.max(0.0001, pts[i + 1].x - pts[i].x)
    const dyi = pts[i + 1].y - pts[i].y
    dx.push(dxi)
    dy.push(dyi)
    m.push(dyi / dxi)
  }

  const tangents: number[] = new Array(n).fill(0)
  tangents[0] = m[0]
  tangents[n - 1] = m[n - 2]
  for (let i = 1; i < n - 1; i++) {
    if (m[i - 1] * m[i] <= 0) tangents[i] = 0
    else tangents[i] = (m[i - 1] + m[i]) / 2
  }

  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(m[i]) < 1e-6) {
      tangents[i] = 0
      tangents[i + 1] = 0
    } else {
      const a = tangents[i] / m[i]
      const b = tangents[i + 1] / m[i]
      const s = a * a + b * b
      if (s > 9) {
        const tau = 3 / Math.sqrt(s)
        tangents[i] = tau * a * m[i]
        tangents[i + 1] = tau * b * m[i]
      }
    }
  }

  let d = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3
    const cp1x = pts[i].x + h
    const cp1y = pts[i].y + tangents[i] * h
    const cp2x = pts[i + 1].x - h
    const cp2y = pts[i + 1].y - tangents[i + 1] * h
    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${pts[i + 1].x.toFixed(2)} ${pts[i + 1].y.toFixed(2)}`
  }
  return d
}

function buildAreaPath(pts: Point2D[], baselineY: number): string {
  if (pts.length === 0) return ''
  const line = buildMonotoneCubicPath(pts)
  const first = pts[0]
  const last = pts[pts.length - 1]
  return `${line} L ${last.x.toFixed(2)} ${baselineY.toFixed(2)} L ${first.x.toFixed(2)} ${baselineY.toFixed(2)} Z`
}

function buildSparklinePaths(values: number[]) {
  const w = 112
  const h = 36
  const pad = 3
  const safeVals = values.length >= 2 ? values : [0, values[0] || 0]
  const maxV = Math.max(1, ...safeVals)
  const pts: Point2D[] = safeVals.map((v, idx) => ({
    x: pad + (idx / Math.max(1, safeVals.length - 1)) * (w - pad * 2),
    y: h - pad - (v / maxV) * (h - pad * 2 - 4),
  }))
  return {
    w,
    h,
    linePath: buildMonotoneCubicPath(pts),
    areaPath: buildAreaPath(pts, h - 1),
  }
}

function formatAxisNum(n: number): string {
  if (n >= 10000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
  return String(Math.round(n))
}

function formatShanghaiTime(iso: string): { rel: string; exact: string } {
  const dt = new Date(iso)
  if (Number.isNaN(dt.getTime())) return { rel: '-', exact: iso }
  const diffSec = Math.max(0, Math.floor((Date.now() - dt.getTime()) / 1000))
  let rel = '刚刚'
  if (diffSec >= 86400) rel = `${Math.floor(diffSec / 86400)} 天前`
  else if (diffSec >= 3600) rel = `${Math.floor(diffSec / 3600)} 小时前`
  else if (diffSec >= 60) rel = `${Math.floor(diffSec / 60)} 分钟前`
  else if (diffSec >= 8) rel = `${diffSec} 秒前`

  const shifted = new Date(dt.getTime() + 8 * 3600 * 1000)
  const exact = shifted.toISOString().slice(5, 19).replace('T', ' ')
  return { rel, exact }
}

function calcDelta(today: number, yesterday: number): { label: string; up: boolean } | null {
  if (yesterday <= 0) return null
  const pct = Math.round(((today - yesterday) / yesterday) * 1000) / 10
  if (pct === 0) return { label: '持平昨日', up: true }
  return {
    label: `${pct > 0 ? '+' : ''}${pct}%`,
    up: pct >= 0,
  }
}

const EVENT_BADGE_META: Record<
  AnalyticsEventType,
  { label: string; tone: 'pine' | 'ocean' | 'indigo' | 'amber' | 'violet' | 'slate' }
> = {
  pageview: { label: '页面访问', tone: 'ocean' },
  product_view: { label: '浏览规格', tone: 'indigo' },
  order_create: { label: '发起下单', tone: 'amber' },
  payment_action: { label: '支付点击', tone: 'violet' },
  order_paid: { label: '付款成交', tone: 'pine' },
  code_copy: { label: '复制凭证', tone: 'amber' },
  agent_action: { label: '代理分店', tone: 'violet' },
  search: { label: '站内搜索', tone: 'slate' },
  support_click: { label: '客服教程', tone: 'ocean' },
}

const LOG_FILTER_TABS: { id: string; label: string }[] = [
  { id: 'all', label: '全部动态' },
  { id: 'pageview', label: '页面访问' },
  { id: 'product_view', label: '浏览规格' },
  { id: 'order_create', label: '发起下单' },
  { id: 'payment_action', label: '支付点击' },
  { id: 'order_paid', label: '付款成交' },
  { id: 'code_copy', label: '复制凭证' },
  { id: 'agent_action', label: '代理分店' },
  { id: 'search', label: '站内搜索' },
  { id: 'support_click', label: '客服教程' },
]

const rangeTitleMap: Record<AnalyticsRange, string> = {
  '24h': '近 24 小时',
  '7d': '近 7 天',
  '14d': '近 14 天',
  '30d': '近 30 天',
}

function createEmptyOverview(): AnalyticsOverviewPayload {
  return {
    range: '7d',
    generatedAt: new Date().toISOString(),
    liveVisitors: 0,
    kpis: {
      totalPvAllTime: 0,
      totalUvAllTime: 0,
      todayPv: 0,
      yesterdayPv: 0,
      todayUv: 0,
      yesterdayUv: 0,
      rangePv: 0,
      rangeUv: 0,
      rangeSessions: 0,
      avgPagesPerVisitor: 0,
      rangeConversions: 0,
      todayConversions: 0,
      rangePaidCount: 0,
      totalConversionsAllTime: 0,
      totalPaidOrdersAllTime: 0,
      conversionRatePct: 0,
      rangeInteractions: 0,
      rangeCodeCopies: 0,
    },
    trendSeries: [],
    hourlyDistribution: Array.from({ length: 24 }, (_, h) => ({
      hour: `${String(h).padStart(2, '0')}:00`,
      pv: 0,
      clicks: 0,
    })),
    funnel: [],
    categoryBreakdown: [],
    eventTypeBreakdown: [],
    topPages: [],
    topReferrers: [],
    devices: [],
    osList: [],
    browsers: [],
    countries: [],
    topTargets: [],
    topSearches: [],
    recentLogs: [],
    totalFilteredLogs: 0,
  }
}

const data = ref<AnalyticsOverviewPayload>(createEmptyOverview())
const range = ref<AnalyticsRange>('7d')
const eventFilter = ref('all')
const logSearch = ref('')
const logLimit = ref(80)
const loading = ref(false)
const error = ref('')
const autoRefresh = ref(true)

const showPv = ref(true)
const showUv = ref(true)
const showClicks = ref(true)
const hoverTrendIdx = ref<number | null>(null)
const hoverHourIdx = ref<number | null>(null)
const hoverDonutIdx = ref<number | null>(null)

const sourceTab = ref<'referrers' | 'pages'>('referrers')
const profileTab = ref<'devices' | 'os' | 'browsers' | 'countries'>('devices')

let pollTimer: ReturnType<typeof setInterval> | undefined
let searchDebounce: ReturnType<typeof setTimeout> | undefined

async function fetchAnalytics(opts?: {
  nextRange?: AnalyticsRange
  nextType?: string
  nextSearch?: string
  nextLimit?: number
  silent?: boolean
}) {
  const r = opts?.nextRange ?? range.value
  const t = opts?.nextType ?? eventFilter.value
  const q = opts?.nextSearch ?? logSearch.value
  const l = opts?.nextLimit ?? logLimit.value

  if (!opts?.silent) loading.value = true
  error.value = ''
  try {
    const sp = new URLSearchParams()
    sp.set('range', r)
    if (t !== 'all') sp.set('eventType', t)
    if (q.trim()) sp.set('q', q.trim())
    sp.set('limit', String(l))

    const res = await api<{ analytics: AnalyticsOverviewPayload }>(`/admin/analytics?${sp.toString()}`)
    if (res?.analytics) {
      data.value = res.analytics
    }
  } catch (err) {
    if (!opts?.silent) {
      error.value = (err as Error).message || '拉取统计数据失败'
    }
  } finally {
    if (!opts?.silent) loading.value = false
  }
}

function handleRangeSwitch(next: AnalyticsRange) {
  range.value = next
  hoverTrendIdx.value = null
  void fetchAnalytics({ nextRange: next })
}

watch([logSearch, eventFilter, logLimit], () => {
  clearTimeout(searchDebounce)
  searchDebounce = setTimeout(() => {
    void fetchAnalytics({ silent: true })
  }, 280)
})

onMounted(() => {
  void fetchAnalytics()
  pollTimer = setInterval(() => {
    if (autoRefresh.value && !document.hidden) {
      void fetchAnalytics({ silent: true })
    }
  }, 15000)
})

onUnmounted(() => {
  clearInterval(pollTimer)
  clearTimeout(searchDebounce)
})

// Hero SVG geometry
const W = 920
const H = 268
const padL = 46
const padR = 20
const padT = 20
const padB = 34
const plotW = W - padL - padR
const plotH = H - padT - padB
const baseY = padT + plotH

const series = computed(() => data.value.trendSeries)
const pvSpark = computed(() => buildSparklinePaths(series.value.map(s => s.pv)))
const uvSpark = computed(() => buildSparklinePaths(series.value.map(s => s.uv)))
const clickSpark = computed(() => buildSparklinePaths(series.value.map(s => s.clicks)))

const maxMainY = computed(() => {
  let m = 4
  for (const p of series.value) {
    if (showPv.value && p.pv > m) m = p.pv
    if (showUv.value && p.uv > m) m = p.uv
    if (!showPv.value && !showUv.value && showClicks.value && p.clicks > m) m = p.clicks
  }
  return Math.ceil(m * 1.12)
})

const maxClicksY = computed(() => {
  let m = 2
  for (const p of series.value) {
    if (p.clicks > m) m = p.clicks
  }
  return Math.ceil(m * 1.22)
})

const useSecondaryClickScale = computed(() => (showPv.value || showUv.value) && maxMainY.value > maxClicksY.value * 4)

const chartCoords = computed(() => {
  const list = series.value
  const count = Math.max(1, list.length)
  const pvPts: Point2D[] = []
  const uvPts: Point2D[] = []
  const clickPts: Point2D[] = []

  for (let i = 0; i < list.length; i++) {
    const item = list[i]
    const x = count === 1 ? padL + plotW / 2 : padL + (i / (count - 1)) * plotW
    pvPts.push({ x, y: baseY - (item.pv / Math.max(1, maxMainY.value)) * plotH })
    uvPts.push({ x, y: baseY - (item.uv / Math.max(1, maxMainY.value)) * plotH })
    const clickDenom = useSecondaryClickScale.value ? maxClicksY.value : maxMainY.value
    clickPts.push({ x, y: baseY - (item.clicks / Math.max(1, clickDenom)) * plotH })
  }

  return {
    pvPts,
    uvPts,
    clickPts,
    pvLine: buildMonotoneCubicPath(pvPts),
    pvArea: buildAreaPath(pvPts, baseY),
    uvLine: buildMonotoneCubicPath(uvPts),
    uvArea: buildAreaPath(uvPts, baseY),
    clickLine: buildMonotoneCubicPath(clickPts),
  }
})

const xAxisStep = computed(() => (series.value.length > 20 ? 3 : series.value.length > 10 ? 2 : 1))

const peakHour = computed(() => {
  let best = { hour: '20:00', pv: 0 }
  for (const h of data.value.hourlyDistribution) {
    if (h.pv + h.clicks > best.pv) best = { hour: h.hour, pv: h.pv + h.clicks }
  }
  return best
})

const maxHourPv = computed(() => Math.max(1, ...data.value.hourlyDistribution.map(h => h.pv + h.clicks)))

const donutSegments = computed(() => {
  const items =
    data.value.categoryBreakdown.length > 0
      ? data.value.categoryBreakdown
      : [{ key: 'home', label: '商城首页', count: 1, pct: 100, color: '#10b981' }]
  const r = 60
  const circumference = 2 * Math.PI * r
  const total = items.reduce((acc, x) => acc + x.count, 0) || 1
  let offsetAcc = 0

  return items.map((item, index) => {
    const ratio = item.count / total
    const dashLen = Math.max(2, ratio * circumference - (items.length > 1 ? 2.5 : 0))
    const seg = {
      ...item,
      index,
      r,
      circumference,
      dashArray: `${dashLen} ${circumference - dashLen}`,
      dashOffset: -offsetAcc,
      color: item.color || '#10b981',
    }
    offsetAcc += ratio * circumference
    return seg
  })
})

const donutTotalCount = computed(() => donutSegments.value.reduce((acc, s) => acc + s.count, 0))
const pvDelta = computed(() => calcDelta(data.value.kpis.todayPv, data.value.kpis.yesterdayPv))
const uvDelta = computed(() => calcDelta(data.value.kpis.todayUv, data.value.kpis.yesterdayUv))

const activeProfileItems = computed<AnalyticsShareItem[]>(() => {
  if (profileTab.value === 'devices') return data.value.devices
  if (profileTab.value === 'os') return data.value.osList
  if (profileTab.value === 'browsers') return data.value.browsers
  return data.value.countries
})

function deviceIconComponent(devType: AnalyticsDeviceType) {
  if (devType === 'mobile') return Smartphone
  if (devType === 'tablet') return Tablet
  return Monitor
}
</script>

<template>
  <div class="analytics-suite">
    <!-- 1. Top Command Bar -->
    <div class="analytics-command-bar">
      <div class="analytics-cmd-left">
        <div class="analytics-live-badge">
          <span class="analytics-live-dot" />
          <span>实时在线</span>
          <strong class="tabular">{{ data.liveVisitors }}</strong>
          <span>人</span>
        </div>
        <span class="analytics-cmd-sub">
          全站访问日志 · 浏览量 PV / 独立访客 UV · 9 类精细化埋点实时分析（UTC+8）
        </span>
      </div>

      <div class="analytics-cmd-right">
        <div class="sw-segmented" role="tablist" aria-label="统计时间范围">
          <button
            v-for="rKey in (['24h', '7d', '14d', '30d'] as AnalyticsRange[])"
            :key="rKey"
            type="button"
            role="tab"
            :aria-selected="range === rKey"
            :class="{ active: range === rKey }"
            @click="handleRangeSwitch(rKey)"
          >
            {{ rangeTitleMap[rKey] }}
          </button>
        </div>

        <button
          type="button"
          class="app-btn secondary sm"
          :class="{ 'is-auto-on': autoRefresh }"
          title="每 15 秒无感同步最新实时访问与埋点流水"
          @click="autoRefresh = !autoRefresh"
        >
          <Clock :size="13" />
          <span>{{ autoRefresh ? '实时流已开' : '自动刷新' }}</span>
        </button>

        <button
          type="button"
          class="app-btn secondary sm"
          :disabled="loading"
          @click="fetchAnalytics()"
        >
          <RefreshCw :size="13.5" :class="{ 'spin-anim': loading }" />
          <span>刷新</span>
        </button>
      </div>
    </div>

    <p v-if="error" class="app-error">{{ error }}</p>

    <!-- 2. 6-Card Bento KPI Matrix with Sparklines -->
    <div class="analytics-kpi-bento">
      <!-- KPI 1: PV -->
      <article class="analytics-kpi-card">
        <div class="akpi-head">
          <span class="akpi-title">
            <span class="akpi-icon is-pine"><Eye :size="14" /></span>
            {{ rangeTitleMap[range] }}浏览量 (PV)
          </span>
          <span v-if="pvDelta" class="akpi-delta" :class="pvDelta.up ? 'is-up' : 'is-down'">
            <ArrowUpRight v-if="pvDelta.up" :size="11.5" />
            <ArrowDownRight v-else :size="11.5" />
            {{ pvDelta.label }}
          </span>
          <span v-else class="sw-muted-pill tabular">今日 {{ data.kpis.todayPv.toLocaleString() }}</span>
        </div>
        <div class="akpi-body">
          <div>
            <div class="akpi-value tabular">{{ data.kpis.rangePv.toLocaleString() }}</div>
            <div class="akpi-sub tabular">
              累计总浏览 <b>{{ data.kpis.totalPvAllTime.toLocaleString() }}</b> · 今日 <b>{{ data.kpis.todayPv.toLocaleString() }}</b>
            </div>
          </div>
          <svg :width="pvSpark.w" :height="pvSpark.h" :viewBox="`0 0 ${pvSpark.w} ${pvSpark.h}`" class="kpi-mini-sparkline" aria-hidden="true">
            <defs>
              <linearGradient id="spark-pv-grad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#10b981" stop-opacity="0.28" />
                <stop offset="100%" stop-color="#10b981" stop-opacity="0" />
              </linearGradient>
            </defs>
            <path :d="pvSpark.areaPath" fill="url(#spark-pv-grad)" />
            <path :d="pvSpark.linePath" fill="none" stroke="#10b981" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </div>
      </article>

      <!-- KPI 2: UV -->
      <article class="analytics-kpi-card">
        <div class="akpi-head">
          <span class="akpi-title">
            <span class="akpi-icon is-ocean"><Users :size="14" /></span>
            {{ rangeTitleMap[range] }}独立访客 (UV)
          </span>
          <span v-if="uvDelta" class="akpi-delta" :class="uvDelta.up ? 'is-up' : 'is-down'">
            <ArrowUpRight v-if="uvDelta.up" :size="11.5" />
            <ArrowDownRight v-else :size="11.5" />
            {{ uvDelta.label }}
          </span>
          <span v-else class="sw-muted-pill tabular">人均 {{ data.kpis.avgPagesPerVisitor }} 页</span>
        </div>
        <div class="akpi-body">
          <div>
            <div class="akpi-value tabular">{{ data.kpis.rangeUv.toLocaleString() }}</div>
            <div class="akpi-sub tabular">
              累计访客 <b>{{ data.kpis.totalUvAllTime.toLocaleString() }}</b> · 今日 <b>{{ data.kpis.todayUv.toLocaleString() }}</b> 人
            </div>
          </div>
          <svg :width="uvSpark.w" :height="uvSpark.h" :viewBox="`0 0 ${uvSpark.w} ${uvSpark.h}`" class="kpi-mini-sparkline" aria-hidden="true">
            <defs>
              <linearGradient id="spark-uv-grad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#0ea5e9" stop-opacity="0.28" />
                <stop offset="100%" stop-color="#0ea5e9" stop-opacity="0" />
              </linearGradient>
            </defs>
            <path :d="uvSpark.areaPath" fill="url(#spark-uv-grad)" />
            <path :d="uvSpark.linePath" fill="none" stroke="#0ea5e9" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </div>
      </article>

      <!-- KPI 3: Order & Payment Conversions -->
      <article class="analytics-kpi-card">
        <div class="akpi-head">
          <span class="akpi-title">
            <span class="akpi-icon is-amber"><MousePointerClick :size="14" /></span>
            下单与支付转化动作
          </span>
          <span class="sw-live-pill tabular">今日 +{{ data.kpis.todayConversions }}</span>
        </div>
        <div class="akpi-body">
          <div>
            <div class="akpi-value tabular">{{ data.kpis.rangeConversions.toLocaleString() }}</div>
            <div class="akpi-sub tabular">
              区间成交 <b>{{ data.kpis.rangePaidCount }}</b> 笔 · 历史总订单 <b>{{ data.kpis.totalConversionsAllTime }}</b>
            </div>
          </div>
          <svg :width="clickSpark.w" :height="clickSpark.h" :viewBox="`0 0 ${clickSpark.w} ${clickSpark.h}`" class="kpi-mini-sparkline" aria-hidden="true">
            <defs>
              <linearGradient id="spark-click-grad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#f59e0b" stop-opacity="0.28" />
                <stop offset="100%" stop-color="#f59e0b" stop-opacity="0" />
              </linearGradient>
            </defs>
            <path :d="clickSpark.areaPath" fill="url(#spark-click-grad)" />
            <path :d="clickSpark.linePath" fill="none" stroke="#f59e0b" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </div>
      </article>

      <!-- KPI 4: Conversion Rate & Code Copies -->
      <article class="analytics-kpi-card">
        <div class="akpi-head">
          <span class="akpi-title">
            <span class="akpi-icon is-violet"><TrendingUp :size="14" /></span>
            访客转化率 (CVR)
          </span>
          <span class="sw-muted-pill tabular">复制凭证 {{ data.kpis.rangeCodeCopies }} 次</span>
        </div>
        <div class="akpi-body">
          <div style="width: 100%">
            <div class="akpi-value tabular">{{ data.kpis.conversionRatePct }}%</div>
            <div class="akpi-sub tabular">
              会话数 <b>{{ data.kpis.rangeSessions.toLocaleString() }}</b> · 人均深度 <b>{{ data.kpis.avgPagesPerVisitor }}</b> 页/访客
            </div>
            <div class="akpi-progress-track">
              <div
                class="akpi-progress-fill"
                :style="{ width: `${Math.min(100, Math.max(4, data.kpis.conversionRatePct * 2.5))}%` }"
              />
            </div>
          </div>
        </div>
      </article>

      <!-- KPI 5: Tracked Buried Events -->
      <article class="analytics-kpi-card">
        <div class="akpi-head">
          <span class="akpi-title">
            <span class="akpi-icon is-cyan"><Sparkles :size="14" /></span>
            埋点交互动作总数
          </span>
          <span class="sw-muted-pill">9 类埋点</span>
        </div>
        <div class="akpi-body">
          <div>
            <div class="akpi-value tabular">{{ data.kpis.rangeInteractions.toLocaleString() }}</div>
            <div class="akpi-sub">
              涵盖规格点选、发起下单、扫码拉起、卡密复制、代理查询与搜索
            </div>
          </div>
        </div>
      </article>

      <!-- KPI 6: Catalog & Supplier Health -->
      <article class="analytics-kpi-card">
        <div class="akpi-head">
          <span class="akpi-title">
            <span class="akpi-icon is-pine"><Server :size="14" /></span>
            在售商品 & 供货健康度
          </span>
          <span class="sw-live-pill tabular">{{ props.activeProducts }}/{{ props.totalProducts }} 在售</span>
        </div>
        <div class="akpi-body">
          <div>
            <div class="akpi-value tabular">
              {{ props.inStockSkus }}
              <small style="font-size: 13px; font-weight: 500; color: var(--muted); margin-left: 4px">款现货规格</small>
            </div>
            <div class="akpi-sub tabular">
              供货模式 <b>{{ props.admallMode || '—' }}</b> · 钱包余额 <b>{{ props.balanceText }}</b>
            </div>
          </div>
        </div>
      </article>
    </div>

    <!-- 3. Main Interactive Multi-Series Smooth Area Chart -->
    <section class="app-panel analytics-hero-chart-card">
      <div class="analytics-panel-head">
        <div>
          <h2>
            {{ range === '24h' ? '24 小时分时流量与下单转化曲线' : `${rangeTitleMap[range]}浏览量 (PV) · 独立访客 (UV) · 转化趋势` }}
          </h2>
          <p>
            移动鼠标悬停任意时间节点可查看精确浏览量、访客数、下单转化及单点转化率
            {{ useSecondaryClickScale ? '（转化曲线已自动独立比例放大以便观察波动）' : '' }}
          </p>
        </div>

        <div class="analytics-series-toggles">
          <button
            type="button"
            class="series-toggle-pill"
            :class="showPv ? 'is-on' : 'is-off'"
            @click="showPv = !showPv"
          >
            <span class="series-dot" style="background: #10b981" />
            <span>浏览量 PV</span>
          </button>
          <button
            type="button"
            class="series-toggle-pill"
            :class="showUv ? 'is-on' : 'is-off'"
            @click="showUv = !showUv"
          >
            <span class="series-dot" style="background: #0ea5e9" />
            <span>独立访客 UV</span>
          </button>
          <button
            type="button"
            class="series-toggle-pill"
            :class="showClicks ? 'is-on' : 'is-off'"
            @click="showClicks = !showClicks"
          >
            <span class="series-dot" style="background: #f59e0b" />
            <span>下单/支付转化</span>
          </button>
        </div>
      </div>

      <div class="analytics-svg-stage" @mouseleave="hoverTrendIdx = null">
        <svg :viewBox="`0 0 ${W} ${H}`" class="analytics-hero-svg" role="img" aria-label="访问量与浏览量趋势图">
          <defs>
            <linearGradient id="hero-pv-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#10b981" stop-opacity="0.28" />
              <stop offset="85%" stop-color="#10b981" stop-opacity="0.02" />
              <stop offset="100%" stop-color="#10b981" stop-opacity="0" />
            </linearGradient>
            <linearGradient id="hero-uv-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#0ea5e9" stop-opacity="0.22" />
              <stop offset="88%" stop-color="#0ea5e9" stop-opacity="0.02" />
              <stop offset="100%" stop-color="#0ea5e9" stop-opacity="0" />
            </linearGradient>
          </defs>

          <!-- Horizontal Gridlines & Y-Axis Labels -->
          <g v-for="ratio in [0, 0.25, 0.5, 0.75, 1]" :key="ratio">
            <line
              :x1="padL"
              :y1="baseY - ratio * plotH"
              :x2="W - padR"
              :y2="baseY - ratio * plotH"
              stroke="var(--border-strong)"
              :stroke-dasharray="ratio === 0 ? undefined : '3 4'"
              :stroke-opacity="ratio === 0 ? 0.85 : 0.55"
            />
            <text
              :x="padL - 8"
              :y="baseY - ratio * plotH + 4"
              text-anchor="end"
              class="analytics-axis-text"
            >
              {{ formatAxisNum(Math.round(ratio * maxMainY)) }}
            </text>
          </g>

          <!-- Area & Smooth Curves -->
          <template v-if="showPv && chartCoords.pvLine">
            <path :d="chartCoords.pvArea" fill="url(#hero-pv-grad)" />
            <path :d="chartCoords.pvLine" fill="none" stroke="#10b981" stroke-width="2.4" stroke-linecap="round" />
          </template>

          <template v-if="showUv && chartCoords.uvLine">
            <path :d="chartCoords.uvArea" fill="url(#hero-uv-grad)" />
            <path :d="chartCoords.uvLine" fill="none" stroke="#0ea5e9" stroke-width="2.2" stroke-linecap="round" />
          </template>

          <path
            v-if="showClicks && chartCoords.clickLine"
            :d="chartCoords.clickLine"
            fill="none"
            stroke="#f59e0b"
            stroke-width="2"
            stroke-dasharray="5 3"
            stroke-linecap="round"
          />

          <!-- X-Axis Labels -->
          <template v-for="(pt, idx) in series" :key="pt.fullDate">
            <text
              v-if="idx % xAxisStep === 0 || idx === series.length - 1"
              :x="chartCoords.pvPts[idx]?.x ?? padL"
              :y="H - 10"
              text-anchor="middle"
              class="analytics-axis-text"
            >
              {{ pt.label }}
            </text>
          </template>

          <!-- Active Hover Crosshair & Glowing Dots -->
          <g v-if="hoverTrendIdx !== null && chartCoords.pvPts[hoverTrendIdx]">
            <line
              :x1="chartCoords.pvPts[hoverTrendIdx].x"
              :y1="padT"
              :x2="chartCoords.pvPts[hoverTrendIdx].x"
              :y2="baseY"
              stroke="var(--ink)"
              stroke-opacity="0.28"
              stroke-width="1.2"
              stroke-dasharray="3 3"
            />
            <circle
              v-if="showPv"
              :cx="chartCoords.pvPts[hoverTrendIdx].x"
              :cy="chartCoords.pvPts[hoverTrendIdx].y"
              r="5"
              fill="#10b981"
              stroke="var(--card)"
              stroke-width="2.2"
            />
            <circle
              v-if="showUv"
              :cx="chartCoords.uvPts[hoverTrendIdx].x"
              :cy="chartCoords.uvPts[hoverTrendIdx].y"
              r="4.6"
              fill="#0ea5e9"
              stroke="var(--card)"
              stroke-width="2.2"
            />
            <circle
              v-if="showClicks"
              :cx="chartCoords.clickPts[hoverTrendIdx].x"
              :cy="chartCoords.clickPts[hoverTrendIdx].y"
              r="4.5"
              fill="#f59e0b"
              stroke="var(--card)"
              stroke-width="2.2"
            />
          </g>

          <!-- Invisible Interactive Hit Columns -->
          <rect
            v-for="(pt, idx) in series"
            :key="`hit-${pt.fullDate}`"
            :x="(chartCoords.pvPts[idx]?.x ?? padL) - plotW / Math.max(1, series.length) / 2"
            :y="padT"
            :width="Math.max(8, plotW / Math.max(1, series.length))"
            :height="plotH"
            fill="transparent"
            style="cursor: crosshair"
            @mouseenter="hoverTrendIdx = idx"
          />
        </svg>

        <!-- Floating Glass Tooltip -->
        <div
          v-if="hoverTrendIdx !== null && series[hoverTrendIdx]"
          class="analytics-chart-tooltip"
          :class="hoverTrendIdx > series.length * 0.65 ? 'is-left' : 'is-right'"
          :style="{ left: `${((chartCoords.pvPts[hoverTrendIdx]?.x ?? padL) / W) * 100}%` }"
        >
          <div class="act-title tabular">{{ series[hoverTrendIdx].fullDate }}</div>
          <div class="act-row">
            <span class="act-label"><i style="background: #10b981" /> 浏览量 (PV)</span>
            <strong class="tabular">{{ series[hoverTrendIdx].pv.toLocaleString() }}</strong>
          </div>
          <div class="act-row">
            <span class="act-label"><i style="background: #0ea5e9" /> 独立访客 (UV)</span>
            <strong class="tabular">{{ series[hoverTrendIdx].uv.toLocaleString() }}</strong>
          </div>
          <div class="act-row">
            <span class="act-label"><i style="background: #f59e0b" /> 下单/支付动作</span>
            <strong class="tabular">{{ series[hoverTrendIdx].clicks.toLocaleString() }}</strong>
          </div>
          <div class="act-foot tabular">
            时段转化率:
            <b>
              {{
                series[hoverTrendIdx].uv > 0
                  ? `${Math.min(100, Math.round((series[hoverTrendIdx].clicks / series[hoverTrendIdx].uv) * 1000) / 10)}%`
                  : '0%'
              }}
            </b>
          </div>
        </div>
      </div>
    </section>

    <!-- 4. Row 2: 4-Stage Conversion Funnel + 24-Hour Traffic Distribution -->
    <div class="analytics-bento-row-2">
      <!-- Funnel Card -->
      <section class="app-panel analytics-sub-panel">
        <div class="analytics-panel-head compact">
          <div>
            <h2>全站访客行为转化漏斗</h2>
            <p>从进站着陆 → 深度选规格 → 高意向交互 → 发起下单与支付</p>
          </div>
          <span class="sw-live-pill tabular">总转化 {{ data.kpis.conversionRatePct }}%</span>
        </div>

        <div class="analytics-funnel-list">
          <div v-for="(stage, i) in data.funnel" :key="stage.step" class="funnel-stage-item">
            <div class="funnel-stage-meta">
              <div class="funnel-stage-left">
                <span class="funnel-step-num tabular">{{ stage.step }}</span>
                <div>
                  <strong>{{ stage.label }}</strong>
                  <small>{{ stage.sublabel }}</small>
                </div>
              </div>
              <div class="funnel-stage-right tabular">
                <strong>{{ stage.count.toLocaleString() }}</strong>
                <span class="funnel-rate-badge">
                  {{ i === 0 ? '基准 100%' : `环节留存 ${stage.stepRatePct}%` }}
                </span>
              </div>
            </div>
            <div class="funnel-bar-track">
              <div
                class="funnel-bar-fill"
                :class="`step-${i + 1}`"
                :style="{ width: `${Math.max(5, stage.pct)}%` }"
              />
            </div>
          </div>
        </div>
      </section>

      <!-- 24-Hour Activity Bar Chart -->
      <section class="app-panel analytics-sub-panel">
        <div class="analytics-panel-head compact">
          <div>
            <h2>24 小时访问与下单活跃分布</h2>
            <p>洞察用户每日黄金订阅代充时段（北京时间 UTC+8）</p>
          </div>
          <span class="sw-muted-pill tabular">
            <Flame :size="12" style="color: #f59e0b" />
            峰值 {{ peakHour.hour }}
          </span>
        </div>

        <div class="hourly-bars-wrap" @mouseleave="hoverHourIdx = null">
          <div
            v-for="(item, idx) in data.hourlyDistribution"
            :key="item.hour"
            class="hourly-bar-col"
            :class="{ 'is-hovered': hoverHourIdx === idx }"
            :title="`${item.hour} · 浏览 ${item.pv} / 转化 ${item.clicks}`"
            @mouseenter="hoverHourIdx = idx"
          >
            <div class="hourly-bar-track">
              <div
                class="hourly-bar-fill"
                :style="{ height: `${Math.max(5, Math.round(((item.pv + item.clicks) / maxHourPv) * 100))}%` }"
              >
                <span
                  v-if="item.clicks > 0 && item.pv + item.clicks > 0"
                  class="hourly-bar-click-cap"
                  :style="{ height: `${Math.max(18, Math.min(100, Math.round((item.clicks / (item.pv + item.clicks)) * 100)))}%` }"
                />
              </div>
            </div>
            <span class="hourly-bar-label tabular">
              {{ idx % 3 === 0 ? item.hour.slice(0, 2) : '' }}
            </span>
          </div>
        </div>

        <div class="hourly-foot-summary tabular">
          <span v-if="hoverHourIdx !== null && data.hourlyDistribution[hoverHourIdx]">
            时段 <b>{{ data.hourlyDistribution[hoverHourIdx].hour }}</b>：页面浏览
            <b>{{ data.hourlyDistribution[hoverHourIdx].pv }}</b> 次 · 下单/支付动作
            <b style="color: #f59e0b">{{ data.hourlyDistribution[hoverHourIdx].clicks }}</b> 次
          </span>
          <span v-else>悬停柱状条可查看各小时精确 PV 与下单转化频次</span>
        </div>
      </section>
    </div>

    <!-- 5. Row 3: 3-Column Multi-Dimension Bento -->
    <div class="analytics-bento-row-3">
      <!-- Col 1: Category Donut Chart -->
      <section class="app-panel analytics-sub-panel">
        <div class="analytics-panel-head compact">
          <div>
            <h2>全站板块热度占比</h2>
            <p>各 AI 品牌与功能板块浏览交互分布</p>
          </div>
        </div>

        <div class="donut-card-layout">
          <div class="donut-svg-box">
            <svg width="156" height="156" viewBox="0 0 156 156">
              <circle cx="78" cy="78" r="60" fill="none" stroke="var(--surface)" stroke-width="18" />
              <g transform="rotate(-90 78 78)">
                <circle
                  v-for="seg in donutSegments"
                  :key="seg.key"
                  cx="78"
                  cy="78"
                  :r="seg.r"
                  fill="none"
                  :stroke="seg.color"
                  :stroke-width="hoverDonutIdx === seg.index ? 22 : 18"
                  :stroke-dasharray="seg.dashArray"
                  :stroke-dashoffset="seg.dashOffset"
                  :style="{
                    transition: 'stroke-width 0.16s ease, opacity 0.16s ease',
                    cursor: 'pointer',
                    opacity: hoverDonutIdx === null || hoverDonutIdx === seg.index ? 1 : 0.45,
                  }"
                  @mouseenter="hoverDonutIdx = seg.index"
                  @mouseleave="hoverDonutIdx = null"
                />
              </g>
            </svg>
            <div class="donut-center-label tabular">
              <template v-if="hoverDonutIdx !== null && donutSegments[hoverDonutIdx]">
                <strong>{{ donutSegments[hoverDonutIdx].pct }}%</strong>
                <span>{{ donutSegments[hoverDonutIdx].label }}</span>
              </template>
              <template v-else>
                <strong>{{ donutTotalCount.toLocaleString() }}</strong>
                <span>有效触点</span>
              </template>
            </div>
          </div>

          <div class="donut-legend-list">
            <div
              v-for="seg in donutSegments"
              :key="seg.key"
              class="donut-legend-row"
              :class="{ 'is-active': hoverDonutIdx === seg.index }"
              @mouseenter="hoverDonutIdx = seg.index"
              @mouseleave="hoverDonutIdx = null"
            >
              <span class="donut-legend-name">
                <i :style="{ background: seg.color }" />
                {{ seg.label }}
              </span>
              <span class="donut-legend-val tabular">
                <b>{{ seg.count }}</b>
                <small>{{ seg.pct }}%</small>
              </span>
            </div>
          </div>
        </div>
      </section>

      <!-- Col 2: Referrers & Top Pages -->
      <section class="app-panel analytics-sub-panel">
        <div class="analytics-panel-head compact">
          <div>
            <h2>来源渠道 & 热门页面</h2>
            <p>外部引流入口与站内高热度路径</p>
          </div>
          <div class="sw-segmented">
            <button type="button" :class="{ active: sourceTab === 'referrers' }" @click="sourceTab = 'referrers'">来源渠道</button>
            <button type="button" :class="{ active: sourceTab === 'pages' }" @click="sourceTab = 'pages'">受访页面</button>
          </div>
        </div>

        <div class="share-bars-list">
          <template v-if="sourceTab === 'referrers'">
            <template v-if="data.topReferrers.length > 0">
              <div v-for="refItem in data.topReferrers" :key="refItem.key" class="share-bar-row">
                <div class="share-bar-bg" :style="{ width: `${Math.max(4, refItem.pct)}%` }" />
                <span class="share-bar-label">
                  <Globe :size="12.5" style="color: var(--accent); flex-shrink: 0" />
                  <span>{{ refItem.label }}</span>
                </span>
                <span class="share-bar-num tabular">
                  <b>{{ refItem.count }}</b>
                  <small>{{ refItem.pct }}%</small>
                </span>
              </div>
            </template>
            <div v-else class="analytics-empty-hint">暂无外部来源记录</div>
          </template>

          <template v-else>
            <template v-if="data.topPages.length > 0">
              <div v-for="pg in data.topPages" :key="pg.path" class="share-bar-row">
                <div
                  class="share-bar-bg is-ocean"
                  :style="{ width: `${Math.max(5, Math.round((pg.pv / Math.max(1, data.topPages[0]?.pv || 1)) * 100))}%` }"
                />
                <span class="share-bar-label" :title="pg.path">
                  <Layers :size="12.5" style="color: #0ea5e9; flex-shrink: 0" />
                  <span>{{ pg.label }}</span>
                </span>
                <span class="share-bar-num tabular">
                  <b>{{ pg.pv }} PV</b>
                  <small>{{ pg.uv }} UV</small>
                </span>
              </div>
            </template>
            <div v-else class="analytics-empty-hint">等待新页面浏览上报…</div>
          </template>
        </div>
      </section>

      <!-- Col 3: Visitor Tech & Geo Profile -->
      <section class="app-panel analytics-sub-panel">
        <div class="analytics-panel-head compact">
          <div>
            <h2>访客终端与地区画像</h2>
            <p>设备形态、系统、浏览器与归属地</p>
          </div>
          <div class="sw-segmented">
            <button type="button" :class="{ active: profileTab === 'devices' }" @click="profileTab = 'devices'">设备</button>
            <button type="button" :class="{ active: profileTab === 'os' }" @click="profileTab = 'os'">系统</button>
            <button type="button" :class="{ active: profileTab === 'browsers' }" @click="profileTab = 'browsers'">浏览器</button>
            <button type="button" :class="{ active: profileTab === 'countries' }" @click="profileTab = 'countries'">地区</button>
          </div>
        </div>

        <div class="share-bars-list">
          <template v-if="activeProfileItems.length > 0">
            <div v-for="item in activeProfileItems" :key="item.key" class="share-bar-row">
              <div class="share-bar-bg is-indigo" :style="{ width: `${Math.max(4, item.pct)}%` }" />
              <span class="share-bar-label">
                <Laptop :size="12.5" style="color: #6366f1; flex-shrink: 0" />
                <span>{{ item.label }}</span>
              </span>
              <span class="share-bar-num tabular">
                <b>{{ item.count }}</b>
                <small>{{ item.pct }}%</small>
              </span>
            </div>
          </template>
          <div v-else class="analytics-empty-hint">等待新访客环境数据采集…</div>
        </div>
      </section>
    </div>

    <!-- 6. Row 4: Buried Event Matrix + Top Conversion Leaderboard -->
    <div class="analytics-bento-row-2">
      <!-- Buried Event Breakdown & Search Keywords -->
      <section class="app-panel analytics-sub-panel">
        <div class="analytics-panel-head compact">
          <div>
            <h2>全站埋点事件分类统计</h2>
            <p>点击任意事件类型可联动筛选下方实时流水明细</p>
          </div>
        </div>

        <div class="buried-event-grid">
          <button
            v-for="item in data.eventTypeBreakdown"
            :key="item.type"
            type="button"
            class="buried-event-tile"
            :class="{ 'is-selected': eventFilter === item.type }"
            @click="eventFilter = eventFilter === item.type ? 'all' : item.type"
          >
            <div class="bet-top">
              <span class="event-type-pill" :class="`tone-${EVENT_BADGE_META[item.type]?.tone || 'slate'}`">
                {{ item.label }}
              </span>
              <span class="bet-pct tabular">{{ item.pct }}%</span>
            </div>
            <div class="bet-count tabular">{{ item.count.toLocaleString() }}</div>
          </button>
        </div>

        <div v-if="data.topSearches.length > 0" class="search-keywords-box">
          <div class="skw-title">
            <Search :size="12.5" />
            <span>站内实时热搜词</span>
          </div>
          <div class="skw-chips">
            <span v-for="kw in data.topSearches" :key="kw.keyword" class="skw-chip">
              <b>{{ kw.keyword }}</b>
              <small class="tabular">{{ kw.count }}</small>
            </span>
          </div>
        </div>
      </section>

      <!-- Top Conversion Targets Leaderboard -->
      <section class="app-panel analytics-table-panel">
        <div class="analytics-table-head">
          <div>
            <h2>高转化商品规格排行榜 Top 12</h2>
            <p>聚合各订阅规格浏览热度、下单意向与真实成交排行</p>
          </div>
        </div>
        <div class="analytics-table-scroll">
          <table class="analytics-table">
            <thead>
              <tr>
                <th style="width: 48px">排名</th>
                <th>商品与规格名称</th>
                <th>所属板块</th>
                <th style="text-align: right">浏览</th>
                <th style="text-align: right">下单动作</th>
                <th style="text-align: right">成交</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(t, idx) in data.topTargets" :key="t.slug">
                <td class="tabular">
                  <span class="rank-num-badge" :class="`rank-${idx + 1}`">{{ idx + 1 }}</span>
                </td>
                <td>
                  <div class="target-title-cell">{{ t.title }}</div>
                  <div class="mono-sub">{{ t.slug }}</div>
                </td>
                <td>
                  <span class="sw-muted-pill">{{ t.category }}</span>
                </td>
                <td class="tabular" style="text-align: right">
                  <span v-if="t.views > 0">{{ t.views }}</span>
                  <span v-else style="color: var(--muted)">-</span>
                </td>
                <td class="tabular" style="text-align: right">
                  <strong>{{ t.clicks }}</strong>
                </td>
                <td class="tabular" style="text-align: right">
                  <span v-if="t.paid > 0" class="sw-live-pill tabular">
                    <CheckCircle2 :size="10.5" /> {{ t.paid }}
                  </span>
                  <span v-else style="color: var(--muted)">-</span>
                </td>
              </tr>
              <tr v-if="data.topTargets.length === 0">
                <td colspan="6" style="text-align: center; padding: 28px; color: var(--muted)">
                  暂无商品转化排行记录
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>

    <!-- 7. Row 5: Live Access Records & Buried Event Stream Table -->
    <section class="app-panel analytics-table-panel analytics-logs-panel">
      <div class="analytics-logs-header">
        <div>
          <h2>
            <Activity :size="15" style="color: var(--accent)" />
            <span>访问记录与埋点实时流水</span>
            <span class="sw-muted-pill tabular">匹配 {{ data.totalFilteredLogs.toLocaleString() }} 条</span>
          </h2>
          <p>记录每一次页面浏览、规格切换、发起下单、链上/扫码付款、卡密复制、代理查询与搜索行为</p>
        </div>

        <div class="analytics-logs-controls">
          <div class="analytics-search-box">
            <Search :size="13.5" style="color: var(--muted); flex-shrink: 0" />
            <input
              v-model="logSearch"
              type="search"
              class="bare-input"
              placeholder="搜路径、商品、IP、地区、浏览器、访客ID…"
            />
            <button v-if="logSearch" type="button" class="clear-mini-btn" @click="logSearch = ''">
              <X :size="13" />
            </button>
          </div>
        </div>
      </div>

      <div class="analytics-log-filter-bar">
        <Filter :size="12.5" style="color: var(--muted); flex-shrink: 0" />
        <button
          v-for="item in LOG_FILTER_TABS"
          :key="item.id"
          type="button"
          class="log-filter-chip"
          :class="{ 'is-active': eventFilter === item.id }"
          @click="eventFilter = item.id"
        >
          {{ item.label }}
        </button>
      </div>

      <div class="analytics-table-scroll">
        <table class="analytics-table analytics-stream-table">
          <thead>
            <tr>
              <th>访问时间 (UTC+8)</th>
              <th>埋点类型</th>
              <th>动作详情 & 受访路径</th>
              <th>访客标识 / IP / 地区</th>
              <th>终端 · 系统 · 浏览器</th>
              <th>来源渠道</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="log in data.recentLogs" :key="log.id">
              <td style="white-space: nowrap">
                <div style="font-weight: 600; font-size: 12.5px">{{ formatShanghaiTime(log.createdAt).rel }}</div>
                <div class="mono-sub tabular">{{ formatShanghaiTime(log.createdAt).exact }}</div>
              </td>

              <td style="white-space: nowrap">
                <span class="event-type-pill" :class="`tone-${EVENT_BADGE_META[log.eventType]?.tone || 'ocean'}`">
                  <Copy v-if="log.eventType === 'code_copy'" :size="11" />
                  {{ EVENT_BADGE_META[log.eventType]?.label || log.eventType }}
                </span>
              </td>

              <td style="min-width: 220px">
                <div style="font-weight: 600; color: var(--ink); font-size: 13px">{{ log.eventName }}</div>
                <div class="mono-sub path-ellipsis" :title="log.pagePath">{{ log.pagePath }}</div>
              </td>

              <td style="white-space: nowrap">
                <div style="display: flex; align-items: center; gap: 6px">
                  <span class="visitor-id-chip mono-sub" :title="`Session: ${log.sessionId}`">
                    {{ log.visitorId.slice(0, 12) }}
                  </span>
                  <span v-if="log.country" class="country-code-chip mono-sub">{{ log.country }}</span>
                </div>
                <div class="mono-sub tabular" style="margin-top: 2px">
                  {{ log.ipMasked || '历史订单归档' }}
                </div>
              </td>

              <td style="white-space: nowrap">
                <div style="display: inline-flex; align-items: center; gap: 5px; font-size: 12.5px">
                  <component :is="deviceIconComponent(log.deviceType)" :size="12.5" />
                  <span>{{ log.osName }}</span>
                  <span style="color: var(--muted)">·</span>
                  <span>{{ log.browserName }}</span>
                </div>
                <div v-if="log.screenSize" class="mono-sub tabular">{{ log.screenSize }}</div>
              </td>

              <td style="white-space: nowrap">
                <span class="sw-muted-pill" :title="log.referrer || '直接输入网址或书签访问'">
                  {{ log.referrerDomain || '直接访问' }}
                </span>
              </td>
            </tr>

            <tr v-if="data.recentLogs.length === 0">
              <td colspan="6" style="text-align: center; padding: 36px 16px; color: var(--muted)">
                当前筛选条件下暂无访问或埋点记录
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div
        v-if="data.totalFilteredLogs > data.recentLogs.length && logLimit < 300"
        style="padding: 12px 18px; border-top: 1px solid var(--border); text-align: center"
      >
        <button
          type="button"
          class="app-btn secondary sm"
          @click="logLimit = Math.min(300, logLimit + 80)"
        >
          加载更多历史记录（当前已展示 {{ data.recentLogs.length }} / {{ data.totalFilteredLogs }} 条）
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.analytics-suite {
  --tile-pine-bg: var(--positive-bg);
  --tile-pine-ink: var(--positive-ink);
  --tile-ocean-bg: rgba(14, 165, 233, 0.12);
  --tile-ocean-ink: #0284c7;
  --tile-amber-bg: var(--warn-bg);
  --tile-amber-ink: var(--warn-ink);
  --tile-indigo-bg: rgba(99, 102, 241, 0.12);
  --tile-indigo-ink: #4f46e5;
  --tile-slate-bg: var(--surface);
  --tile-slate-ink: var(--muted);
  --glass-bg: var(--header-bg);

  display: flex;
  flex-direction: column;
  gap: 16px;
}

[data-theme="dark"] .analytics-suite {
  --tile-ocean-bg: rgba(14, 165, 233, 0.18);
  --tile-ocean-ink: #38bdf8;
  --tile-indigo-bg: rgba(99, 102, 241, 0.2);
  --tile-indigo-ink: #a5b4fc;
}

.analytics-command-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px 20px;
  padding: 12px 16px;
  border-radius: var(--r-lg);
  background: var(--card);
  border: 1px solid var(--border);
  box-shadow: var(--panel-shadow);
}

.analytics-cmd-left {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 14px;
}

.analytics-live-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 11px;
  border-radius: 999px;
  background: var(--positive-bg);
  border: 1px solid var(--positive-border);
  color: var(--positive-ink);
  font-size: 12.5px;
  font-weight: 600;
}

.analytics-live-dot {
  width: 7.5px;
  height: 7.5px;
  border-radius: 50%;
  background: #10b981;
  box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.55);
  animation: livePulse 2s infinite;
}

@keyframes livePulse {
  0% { box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.55); }
  70% { box-shadow: 0 0 0 7px rgba(16, 185, 129, 0); }
  100% { box-shadow: 0 0 0 0 rgba(16, 185, 129, 0); }
}

@keyframes spinAnim {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
.spin-anim {
  animation: spinAnim 0.85s linear infinite;
}

.analytics-cmd-sub {
  font-size: 12.5px;
  color: var(--muted);
}

.analytics-cmd-right {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.is-auto-on {
  border-color: var(--positive-border) !important;
  background: var(--positive-bg) !important;
  color: var(--positive-ink) !important;
}

/* 6-Card Bento KPI Grid */
.analytics-kpi-bento {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

.analytics-kpi-card {
  position: relative;
  overflow: hidden;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--r-lg);
  box-shadow: var(--panel-shadow);
  padding: 15px 17px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 10px;
  transition: border-color 0.16s ease, box-shadow 0.16s ease;
}

.analytics-kpi-card:hover {
  border-color: var(--border-strong);
  box-shadow: var(--card-hover-shadow);
}

.akpi-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.akpi-title {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ink-2);
}

.akpi-icon {
  width: 24px;
  height: 24px;
  border-radius: 7px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.akpi-icon.is-pine { background: var(--tile-pine-bg); color: var(--tile-pine-ink); }
.akpi-icon.is-ocean { background: var(--tile-ocean-bg); color: var(--tile-ocean-ink); }
.akpi-icon.is-amber { background: var(--tile-amber-bg); color: var(--tile-amber-ink); }
.akpi-icon.is-violet { background: var(--tile-indigo-bg); color: var(--tile-indigo-ink); }
.akpi-icon.is-cyan { background: var(--tile-ocean-bg); color: #0891b2; }

.akpi-delta {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}
.akpi-delta.is-up { background: var(--positive-bg); color: var(--positive-ink); }
.akpi-delta.is-down { background: var(--warn-bg); color: var(--warn-ink); }

.akpi-body {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 10px;
}

.akpi-value {
  font-size: 25px;
  font-weight: 760;
  line-height: 1.12;
  letter-spacing: -0.025em;
  color: var(--ink);
}

.akpi-sub {
  margin-top: 5px;
  font-size: 11.5px;
  color: var(--muted);
}
.akpi-sub b {
  color: var(--ink-2);
  font-weight: 650;
}

.kpi-mini-sparkline {
  flex-shrink: 0;
  overflow: visible;
}

.akpi-progress-track {
  margin-top: 8px;
  width: 100%;
  height: 5px;
  border-radius: 999px;
  background: var(--surface);
  overflow: hidden;
}

.akpi-progress-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #10b981, #0ea5e9);
}

/* Main Hero Smooth Area Chart */
.analytics-hero-chart-card {
  padding: 18px 20px 14px;
}

.analytics-panel-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}
.analytics-panel-head.compact {
  margin-bottom: 12px;
  align-items: center;
}
.analytics-panel-head h2 {
  margin: 0;
  font-size: 15.5px;
  font-weight: 700;
  color: var(--ink);
}
.analytics-panel-head p {
  margin: 3px 0 0;
  font-size: 12px;
  color: var(--muted);
}

.analytics-series-toggles {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.series-toggle-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 29px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid var(--border-strong);
  background: var(--card);
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-2);
  transition: opacity 0.15s ease, background-color 0.15s ease;
}
.series-toggle-pill.is-off {
  opacity: 0.45;
  background: var(--surface);
}
.series-toggle-pill.is-on:hover {
  background: var(--surface);
}
.series-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.analytics-svg-stage {
  position: relative;
  width: 100%;
}
.analytics-hero-svg {
  width: 100%;
  height: auto;
  display: block;
  overflow: visible;
}
.analytics-axis-text {
  fill: var(--muted);
  font-size: 11px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

.analytics-chart-tooltip {
  position: absolute;
  top: 12px;
  z-index: 15;
  min-width: 178px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--glass-bg);
  backdrop-filter: saturate(180%) blur(16px);
  -webkit-backdrop-filter: saturate(180%) blur(16px);
  border: 1px solid var(--border-strong);
  box-shadow: var(--menu-shadow);
  pointer-events: none;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.analytics-chart-tooltip.is-right { transform: translateX(12px); }
.analytics-chart-tooltip.is-left { transform: translateX(calc(-100% - 12px)); }

.act-title {
  font-size: 11.5px;
  font-weight: 700;
  color: var(--ink);
  padding-bottom: 4px;
  border-bottom: 1px solid var(--border);
}
.act-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 12px;
}
.act-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--ink-2);
}
.act-label i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  display: inline-block;
}
.act-foot {
  margin-top: 2px;
  padding-top: 4px;
  border-top: 1px dashed var(--border);
  font-size: 11px;
  color: var(--muted);
}
.act-foot b {
  color: var(--positive-ink);
}

/* Bento Rows */
.analytics-bento-row-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}
.analytics-bento-row-3 {
  display: grid;
  grid-template-columns: 1fr 1.15fr 1.15fr;
  gap: 14px;
}
.analytics-sub-panel {
  padding: 17px 18px;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

/* Funnel */
.analytics-funnel-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 4px;
}
.funnel-stage-item {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.funnel-stage-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.funnel-stage-left {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
}
.funnel-step-num {
  width: 24px;
  height: 24px;
  border-radius: 6px;
  background: var(--surface);
  color: var(--ink-2);
  font-size: 11px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.funnel-stage-left strong {
  display: block;
  font-size: 13px;
  font-weight: 650;
  color: var(--ink);
}
.funnel-stage-left small {
  display: block;
  font-size: 11px;
  color: var(--muted);
}
.funnel-stage-right {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-shrink: 0;
}
.funnel-stage-right strong {
  font-size: 14px;
  font-weight: 700;
  color: var(--ink);
}
.funnel-rate-badge {
  padding: 1.5px 6px;
  border-radius: 5px;
  background: var(--surface);
  color: var(--muted);
  font-size: 10.5px;
  font-weight: 600;
}
.funnel-bar-track {
  width: 100%;
  height: 8px;
  border-radius: 999px;
  background: var(--surface);
  overflow: hidden;
}
.funnel-bar-fill {
  height: 100%;
  border-radius: 999px;
  transition: width 0.35s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.funnel-bar-fill.step-1 { background: linear-gradient(90deg, #0ea5e9, #38bdf8); }
.funnel-bar-fill.step-2 { background: linear-gradient(90deg, #10b981, #34d399); }
.funnel-bar-fill.step-3 { background: linear-gradient(90deg, #6366f1, #818cf8); }
.funnel-bar-fill.step-4 { background: linear-gradient(90deg, #f59e0b, #fbbf24); }

/* 24-Hour Activity Bars */
.hourly-bars-wrap {
  display: grid;
  grid-template-columns: repeat(24, minmax(0, 1fr));
  gap: 4px;
  height: 178px;
  padding-top: 10px;
  align-items: end;
}
.hourly-bar-col {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  gap: 5px;
  cursor: pointer;
}
.hourly-bar-track {
  width: 100%;
  flex: 1;
  border-radius: 5px;
  background: var(--surface);
  display: flex;
  align-items: flex-end;
  overflow: hidden;
}
.hourly-bar-fill {
  position: relative;
  width: 100%;
  border-radius: 5px;
  background: linear-gradient(180deg, #10b981 0%, rgba(16, 185, 129, 0.42) 100%);
  transition: height 0.25s ease, filter 0.14s ease;
  display: flex;
  align-items: flex-start;
}
.hourly-bar-col.is-hovered .hourly-bar-fill {
  filter: brightness(1.16);
}
.hourly-bar-click-cap {
  width: 100%;
  background: #f59e0b;
  border-radius: 4px 4px 0 0;
}
.hourly-bar-label {
  height: 13px;
  font-size: 9.5px;
  color: var(--muted);
}
.hourly-foot-summary {
  margin-top: 10px;
  padding-top: 9px;
  border-top: 1px dashed var(--border);
  font-size: 12px;
  color: var(--muted);
}
.hourly-foot-summary b {
  color: var(--ink);
}

/* Donut Ring Card */
.donut-card-layout {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  margin-top: 4px;
}
.donut-svg-box {
  position: relative;
  width: 156px;
  height: 156px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.donut-center-label {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  text-align: center;
}
.donut-center-label strong {
  font-size: 20px;
  font-weight: 760;
  color: var(--ink);
  line-height: 1.1;
}
.donut-center-label span {
  margin-top: 2px;
  font-size: 11px;
  color: var(--muted);
}
.donut-legend-list {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.donut-legend-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 5px 8px;
  border-radius: 7px;
  font-size: 12.5px;
  transition: background-color 0.14s ease;
  cursor: default;
}
.donut-legend-row:hover,
.donut-legend-row.is-active {
  background: var(--surface);
}
.donut-legend-name {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: var(--ink-2);
  font-weight: 550;
}
.donut-legend-name i {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}
.donut-legend-val {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
}
.donut-legend-val b { color: var(--ink); font-weight: 650; }
.donut-legend-val small { color: var(--muted); font-size: 11px; min-width: 36px; text-align: right; }

/* Share Bars */
.share-bars-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin-top: 2px;
}
.share-bar-row {
  position: relative;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 10px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--card-subtle);
}
.share-bar-bg {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  background: var(--positive-bg);
  opacity: 0.75;
  pointer-events: none;
  transition: width 0.3s ease;
}
.share-bar-bg.is-ocean { background: var(--tile-ocean-bg); }
.share-bar-bg.is-indigo { background: var(--tile-indigo-bg); }

.share-bar-label {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 12.5px;
  font-weight: 550;
  color: var(--ink);
  min-width: 0;
}
.share-bar-label > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.share-bar-num {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  flex-shrink: 0;
  font-size: 12.5px;
}
.share-bar-num b { color: var(--ink); font-weight: 700; }
.share-bar-num small { font-size: 11px; color: var(--muted); }

.analytics-empty-hint {
  padding: 36px 12px;
  text-align: center;
  font-size: 12.5px;
  color: var(--muted);
}

/* Buried Event Matrix */
.buried-event-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 9px;
}
.buried-event-tile {
  padding: 11px 12px;
  border-radius: 9px;
  border: 1px solid var(--border);
  background: var(--card-subtle);
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: 7px;
  transition: border-color 0.14s ease, background-color 0.14s ease;
}
.buried-event-tile:hover {
  border-color: var(--border-strong);
  background: var(--surface);
}
.buried-event-tile.is-selected {
  border-color: var(--accent);
  background: var(--accent-tint);
}
.bet-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
}
.bet-pct { font-size: 11px; color: var(--muted); font-weight: 600; }
.bet-count { font-size: 19px; font-weight: 750; color: var(--ink); }

.event-type-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 5px;
  font-size: 11px;
  font-weight: 650;
  white-space: nowrap;
}
.event-type-pill.tone-pine { background: var(--tile-pine-bg); color: var(--tile-pine-ink); }
.event-type-pill.tone-ocean { background: var(--tile-ocean-bg); color: var(--tile-ocean-ink); }
.event-type-pill.tone-indigo { background: var(--tile-indigo-bg); color: var(--tile-indigo-ink); }
.event-type-pill.tone-amber { background: var(--tile-amber-bg); color: var(--tile-amber-ink); }
.event-type-pill.tone-violet { background: var(--tile-indigo-bg); color: var(--tile-indigo-ink); }
.event-type-pill.tone-slate { background: var(--tile-slate-bg); color: var(--tile-slate-ink); }

.search-keywords-box {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px dashed var(--border);
}
.skw-title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 650;
  color: var(--ink-2);
  margin-bottom: 8px;
}
.skw-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.skw-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 9px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--surface);
  font-size: 11.5px;
}
.skw-chip small { color: var(--muted); }

/* Tables */
.analytics-table-panel {
  padding: 0;
  overflow: hidden;
  min-width: 0;
}
.analytics-table-head {
  padding: 16px 18px 12px;
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.analytics-table-head h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
}
.analytics-table-head p {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--muted);
}
.analytics-table-scroll {
  width: 100%;
  overflow-x: auto;
}
.analytics-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
}
.analytics-table th {
  text-align: left;
  padding: 10px 14px;
  font-size: 11.5px;
  font-weight: 650;
  color: var(--muted);
  background: var(--card-subtle);
  border-top: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
  white-space: nowrap;
}
.analytics-table td {
  padding: 10px 14px;
  border-bottom: 1px solid var(--border);
  vertical-align: middle;
}
.analytics-table tbody tr:last-child td {
  border-bottom: 0;
}
.analytics-table tbody tr:hover {
  background: var(--card-subtle);
}
.target-title-cell {
  font-weight: 600;
  color: var(--ink);
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mono-sub {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  color: var(--muted);
}
.path-ellipsis {
  max-width: 320px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rank-num-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 6px;
  background: var(--surface);
  color: var(--muted);
  font-size: 11.5px;
  font-weight: 700;
}
.rank-num-badge.rank-1 { background: rgba(245, 158, 11, 0.18); color: #d97706; }
.rank-num-badge.rank-2 { background: rgba(148, 163, 184, 0.22); color: var(--ink); }
.rank-num-badge.rank-3 { background: rgba(180, 83, 9, 0.15); color: #b45309; }

/* Access Logs Stream Panel */
.analytics-logs-header {
  padding: 16px 18px 12px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.analytics-logs-header h2 {
  margin: 0;
  font-size: 15.5px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.analytics-logs-header p {
  margin: 3px 0 0;
  font-size: 12px;
  color: var(--muted);
}
.analytics-search-box {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 0 11px;
  min-height: 34px;
  min-width: 250px;
  border-radius: 8px;
  border: 1px solid var(--border-strong);
  background: var(--bg);
}
.analytics-search-box .bare-input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--ink);
  font-size: 12.5px;
}
.clear-mini-btn {
  display: inline-grid;
  place-items: center;
  color: var(--muted);
}
.analytics-log-filter-bar {
  padding: 0 18px 12px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.log-filter-chip {
  height: 27px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--muted);
  font-size: 11.5px;
  font-weight: 550;
  transition: all 0.14s ease;
}
.log-filter-chip:hover {
  color: var(--ink);
  background: var(--surface);
}
.log-filter-chip.is-active {
  background: var(--ink);
  border-color: var(--ink);
  color: var(--bg);
  font-weight: 650;
}
.visitor-id-chip {
  padding: 1.5px 6px;
  border-radius: 4px;
  background: var(--surface);
  color: var(--ink-2);
  font-size: 11px;
}
.country-code-chip {
  padding: 1.5px 5px;
  border-radius: 4px;
  background: var(--tile-ocean-bg);
  color: var(--tile-ocean-ink);
  font-size: 10.5px;
  font-weight: 700;
}

@media (max-width: 1120px) {
  .analytics-kpi-bento {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .analytics-bento-row-3,
  .analytics-bento-row-2 {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 680px) {
  .analytics-kpi-bento {
    grid-template-columns: minmax(0, 1fr);
  }
  .buried-event-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .analytics-command-bar {
    padding: 11px 12px;
  }
  .analytics-search-box {
    min-width: 0;
    width: 100%;
  }
  .analytics-logs-controls {
    width: 100%;
  }
}
</style>
