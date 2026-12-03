<script setup lang="ts">
import { computed, h, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  NButton, NDataTable, NDescriptions, NDescriptionsItem, NDrawer, NDrawerContent,
  NInput, NInputNumber, NSelect, NSwitch, NTag, NTimeline, NTimelineItem, useMessage,
  type DataTableColumns,
} from 'naive-ui'
import {
  Activity, AlertTriangle, ArrowDownToLine, ArrowRight, ArrowUpRight, BarChart3, Bell, Check, CheckCircle2, ChevronsUpDown,
  ClipboardList, CloudDownload, Copy, CreditCard, ExternalLink, Inbox, KeyRound, LayoutDashboard, LifeBuoy, Package, Plus,
  RefreshCw, RotateCcw, ScrollText, Search, Server, ShieldCheck, Sparkles, Store, Trash2, Users, Wallet, Zap,
} from '@lucide/vue'
import BrandMark from '../components/app/BrandMark.vue'
import ThemeToggle from '../components/app/ThemeToggle.vue'
import AsyncState from '../components/app/AsyncState.vue'
import AdminOverview from '../components/app/AdminOverview.vue'
import AdminAnalyticsPanel from '../components/app/AdminAnalyticsPanel.vue'
import { ApiError } from '../lib/transport'
import { api, date, money, orderLabel, paymentLabel, refreshSession, session, type Order, type Product } from '../lib/api'

interface BudgetSummary {
  configured: boolean
  dayUtc: string
  maxSingleCents: number | null
  dailyBudgetCents: number | null
  usedTodayCents: number
  reservedCents: number
  remainingTodayCents: number | null
}

interface ReadinessReport {
  ready: boolean
  checks: { id: string; label: string; passed: boolean; hint: string; recommended?: boolean }[]
  backup: { healthy: boolean; lastBackupAt: number | null; ageHours: number | null }
  budget: BudgetSummary
}

interface PricingRule {
  retailMarkupPercent: number
  retailMinProfitYuan: number
  agentMarkupPercent: number
  agentMinProfitYuan: number
  rounding: 'none' | 'yuan' | 'ninety'
  autoRepriceInverted: boolean
  saved?: boolean
}

interface PricingResult {
  rule?: PricingRule
  changed: number
  dryRun: boolean
  changes: { productId: string; productName: string; sku: string; costCents: number; oldPrice: number | null; newPrice: number | null; oldAgentPrice: number | null; newAgentPrice: number | null }[]
  activated: { productId: string; productName: string }[]
  skipped: { productId: string; sku: string; reason: string }[]
}

interface AdmallOverview {
  mode: string
  enabled: boolean
  syncSwitchEnabled?: boolean
  canWrite: boolean
  spendingEnabled: boolean
  spendingPaused: boolean
  baseUrl: string
  cnyMultiplier: number
  balance: string | null
  balanceUpdatedAt: number | null
  lastFullSyncAt: number | null
  lastOfferSyncAt: number | null
  changesCursor: number
  lastError: string | null
  categoryCount: number
  productCount: number
  invertedSkuCount: number
  budget: BudgetSummary
  alerts: { key: string; code: string; label: string; target: string; lastAt: number }[]
}

interface AgentRow {
  id: string
  name: string
  email: string
  role: string
  agent_status: string
  reason: string
  created_at: string
  feeUsdt?: number
  feePaid?: boolean
  feeOrderId?: string | null
  feeOrderStatus?: string | null
}

interface AuditRow {
  id: number
  actor: string
  action: string
  target: string
  detail: string
  created_at: string
}

interface CnyChannelAdmin {
  enabled: boolean
  effective: boolean
  shopUrl: string
  label: string
  hint: string
  supplierCode: string
  linkedProductCount: number
  updatedAt: string | null
}

const toast = useMessage()
const active = ref('工作概览')
const loading = ref(true)
const error = ref('')
const mfaRequired = ref(false)
const busy = ref(false)

const pricingRule = ref<PricingRule>({
  retailMarkupPercent: 20,
  retailMinProfitYuan: 5,
  agentMarkupPercent: 8,
  agentMinProfitYuan: 2,
  rounding: 'yuan',
  autoRepriceInverted: false,
})
const pricingScope = ref<'unpriced' | 'inverted' | 'all'>('all')
const pricingActivate = ref(false)
const pricingLoaded = ref(false)
const pricingPreview = ref<PricingResult | null>(null)
const notifyStatus = ref<{ enabled: boolean; channels: string[]; lastError: string | null; lastSuccessAt: number | null; dailyReportHour?: number | null; reportTzOffset?: number } | null>(null)
const cnyChannel = ref<CnyChannelAdmin>({
  enabled: false,
  effective: false,
  shopUrl: '',
  label: '支付宝 / 微信支付',
  hint: '点击弹出付款二维码，手机微信或支付宝扫一扫即可完成付款并自动发卡',
  supplierCode: '',
  linkedProductCount: 0,
  updatedAt: null,
})
const cnyLoaded = ref(false)
const copiedCode = ref('')
const SHOP_URL_PLACEHOLDER = 'https://www.16688.com.cn/shop/你的店铺标识'
const ITEM_URL_PLACEHOLDER = 'https://www.16688.com.cn/...（填对应 HTTPS 购买页链接，留空自动回退）'

const orders = ref<Order[]>([])
const products = ref<Product[]>([])
const admall = ref<AdmallOverview | null>(null)
const readiness = ref<ReadinessReport | null>(null)
const agents = ref<AgentRow[]>([])
const shopsList = ref<any[]>([])
const paymentsData = ref<any>(null)
const refundsData = ref<{ items: any[]; total: number }>({ items: [], total: 0 })
const finance = ref<{ received: number; paymentCount: number; refunded: number; refundCount: number; netReceived: number; pending: number } | null>(null)
const todaySummary = ref<any>(null)
const auditRows = ref<AuditRow[]>([])
const securityData = ref<{ mode: string; events: { id: number; kind: string; action: string; actor: string; created_at: number }[] }>({ mode: 'test', events: [] })

const query = ref('')
const statusFilter = ref('all')
const selectedOrder = ref<Order>()
const orderDrawer = ref(false)
const taskNote = ref('')
const ticketReply = ref('')
const drawerError = ref('')

const editingProd = ref<Product>()
const prodDrawer = ref(false)
const prodDrawerMode = ref<'create' | 'edit'>('edit')

interface CdkPoolItem {
  id: number
  productId: string
  upstreamProductId: number
  productName: string
  skuKey: string
  skuName: string
  code: string
  status: 'available' | 'used'
  orderId: string | null
  note: string
  createdAt: string
  usedAt: string | null
}
interface CdkPoolSummary {
  productId: string
  upstreamProductId: number
  productName: string
  skuKey: string
  skuName: string
  available: number
  used: number
}
const cdkDrawer = ref(false)
const cdkLoading = ref(false)
const cdkProductId = ref('')
const cdkSkuKey = ref('')
const cdkCodesText = ref('')
const cdkNote = ref('')
const cdkItems = ref<CdkPoolItem[]>([])
const cdkSummary = ref<CdkPoolSummary[]>([])
const cdkError = ref('')

const BRAND_LOGO_PRESETS = [
  { label: 'OpenAI / ChatGPT', value: '/brands/openai.svg' },
  { label: 'Claude', value: '/brands/claude.svg' },
  { label: 'Google Gemini', value: '/brands/gemini.svg' },
  { label: 'X / Grok', value: '/brands/x.svg' },
  { label: '通用数字服务', value: '/brands/creative-cloud.svg' },
]

const CATEGORY_SUGGESTIONS = [
  'ChatGPT 会员代充',
  'Claude 会员代充',
  'Google Gemini 订阅',
  'Grok 会员代充',
  'AI 成品账号',
  '自营数字卡密',
]

const isEditingManual = computed(() => prodDrawerMode.value === 'create' || editingProd.value?.source === 'manual')
const manualProductCount = computed(() => products.value.filter(p => p.source === 'manual').length)
const totalCdkAvailable = computed(() =>
  products.value.reduce((acc, p) => acc + (p.packages || []).reduce((s, k) => s + Number(k.cdkPoolAvailable || 0), 0), 0)
)
const existingCategoryOptions = computed(() => {
  const names = new Set<string>(CATEGORY_SUGGESTIONS)
  for (const p of products.value) {
    if (p.category) names.add(p.category)
  }
  return Array.from(names)
})
const selectedCdkProduct = computed(() => products.value.find(p => p.id === cdkProductId.value) || null)
const cdkSkuOptions = computed(() => {
  const p = selectedCdkProduct.value
  if (!p) return []
  return [
    ...p.packages.map(k => ({ label: `${k.name}（剩余 ${k.cdkPoolAvailable ?? 0}）`, value: k.skuKey })),
    { label: '全部规格通用 (*)', value: '*' },
  ]
})

const transferResolveNote = ref<Record<string, string>>({})
const transferBindOrder = ref<Record<string, string>>({})
const refundReviewDraft = ref<Record<string, {
  amountYuan: string
  note: string
  deliveryAction: 'stop' | 'continue'
  agentDeductionYuan: string
  simRef: string
  manualAddress: string
  manualConfirm: string
  manualNote: string
  manualTxHash: string
}>>({})
const shopSettleDraft = ref<Record<string, { feeYuan: string; deductionYuan: string; note: string }>>({})
const shopWithdrawDraft = ref<Record<string, { reference: string; note: string }>>({})
const shopRecoveryDraft = ref<Record<string, string>>({})

const paidOrders = computed(() => orders.value.filter(o => o.payment === 'paid'))
const attentionOrders = computed(() => orders.value.filter(o => o.progress.key === 'attention'))
const openTickets = computed(() => orders.value.flatMap(o => o.tickets.filter(t => t.status === 'open').map(t => ({ ...t, order: o }))))
const activeProductCount = computed(() => products.value.filter(p => p.active).length)
const inStockSkuCount = computed(() =>
  products.value
    .filter(p => p.active && !p.listingOnly && p.upstreamStatus === 'on_sale')
    .reduce((acc, p) => acc + (p.packages || []).filter(k => k.available !== false && (k.stock || 0) > 0 && k.price != null).length, 0)
)
const unmatchedTransfersCount = computed(() =>
  (paymentsData.value?.transfers || []).filter((t: any) => ['unmatched', 'late', 'duplicate'].includes(t.status)).length
)
const pendingRefundsCount = computed(() =>
  (refundsData.value?.items || []).filter((r: any) => r.status === 'requested' || r.status === 'approved').length
)
const pendingAgentsCount = computed(() =>
  agents.value.filter(a => a.agent_status === 'pending').length +
  shopsList.value.filter((s: any) => s.shop?.status === 'pending').length
)
const pendingWithdrawalsCount = computed(() =>
  shopsList.value.reduce((acc, s: any) => acc + (s.withdrawals || []).filter((w: any) => w.status === 'pending').length, 0)
)
const supplierAlertsCount = computed(() =>
  (admall.value?.alerts?.length || 0) + (admall.value?.invertedSkuCount || 0)
)
const totalInboxCount = computed(() =>
  attentionOrders.value.length +
  openTickets.value.length +
  unmatchedTransfersCount.value +
  pendingRefundsCount.value +
  pendingAgentsCount.value +
  pendingWithdrawalsCount.value +
  supplierAlertsCount.value
)

const todoQueues = computed(() => [
  {
    key: 'attention-orders',
    title: '异常 / 待人工核对订单',
    desc: '付款后供货派单异常、超时待确认或需补充资料的订单。',
    count: attentionOrders.value.length,
    unit: '笔',
    cta: '前往订单管理',
    go: () => {
      statusFilter.value = attentionOrders.value.length > 0 ? 'attention' : 'all'
      active.value = '订单管理'
    },
  },
  {
    key: 'open-tickets',
    title: '待回复客户售后工单',
    desc: '客户在订单详情页发起的咨询或异常反馈（超过 24 小时未回将触发告警）。',
    count: openTickets.value.length,
    unit: '条',
    cta: '前往售后工单',
    go: () => { active.value = '售后工单' },
  },
  {
    key: 'unmatched-usdt',
    title: '待核对链上 USDT 转账',
    desc: '收到链上转账但金额尾数未匹配或订单超时后到账的记录。',
    count: unmatchedTransfersCount.value,
    unit: '笔',
    cta: '前往收款核对',
    go: () => { active.value = '收款核对' },
  },
  {
    key: 'pending-refunds',
    title: '待审核 / 待执行退款单',
    desc: '客户提交的退款申请或已审核通过等待链上退回核验的记录。',
    count: pendingRefundsCount.value,
    unit: '笔',
    cta: '前往退款对账',
    go: () => { active.value = '退款对账' },
  },
  {
    key: 'pending-withdrawals',
    title: '待打款代理分店提现单',
    desc: '代理分店满额发起的差价提现申请，核实无误后转 USDT / 支付宝并登记打款凭据。',
    count: pendingWithdrawalsCount.value,
    unit: '笔',
    cta: '前往分店管理',
    go: () => { active.value = '分店管理' },
  },
  {
    key: 'pending-agents',
    title: '待审核代理与分店申请',
    desc: '新提交的一级代理资格申请或代理分店开店审核。',
    count: pendingAgentsCount.value,
    unit: '项',
    cta: '前往代理管理',
    go: () => { active.value = '代理管理' },
  },
  {
    key: 'supplier-alerts',
    title: '供货网关告警与成本倒挂',
    desc: '供货余额不足、签名异常或上游涨价触发的防倒挂熔断规格。',
    count: supplierAlertsCount.value,
    unit: '项',
    cta: (admall.value?.invertedSkuCount || 0) > 0 ? '前往商品与定价' : '前往供货与同步',
    go: () => { active.value = (admall.value?.invertedSkuCount || 0) > 0 ? '商品与定价' : '供货与同步' },
  },
])

const coreNavItems = computed(() => [
  { name: '工作概览', icon: LayoutDashboard, badge: '', alert: false },
  { name: '流量与埋点', icon: BarChart3, badge: '实时', alert: false },
  { name: '订单管理', icon: ClipboardList, badge: orders.value.length ? String(orders.value.length) : '', alert: attentionOrders.value.length > 0 },
  { name: '商品与定价', icon: Package, badge: activeProductCount.value ? String(activeProductCount.value) : '', alert: (admall.value?.invertedSkuCount || 0) > 0 },
  { name: '供货与同步', icon: Server, badge: admall.value?.alerts?.length ? String(admall.value.alerts.length) : '', alert: Boolean(admall.value?.alerts?.length) },
  { name: '收款核对', icon: Wallet, badge: unmatchedTransfersCount.value ? String(unmatchedTransfersCount.value) : '', alert: unmatchedTransfersCount.value > 0 },
  { name: '售后工单', icon: LifeBuoy, badge: openTickets.value.length ? String(openTickets.value.length) : '', alert: openTickets.value.length > 0 },
  { name: '退款对账', icon: RotateCcw, badge: pendingRefundsCount.value ? String(pendingRefundsCount.value) : '', alert: pendingRefundsCount.value > 0 },
])

const govNavItems = computed(() => [
  { name: '代理管理', icon: Users, badge: agents.value.length ? String(agents.value.length) : '', alert: pendingAgentsCount.value > 0 },
  {
    name: '分店管理',
    icon: Store,
    badge: pendingWithdrawalsCount.value ? `${pendingWithdrawalsCount.value} 待提` : (shopsList.value.length ? String(shopsList.value.length) : ''),
    alert: pendingWithdrawalsCount.value > 0 || shopsList.value.some((s: any) => s.shop?.status === 'pending'),
  },
  { name: '安全审计', icon: ScrollText, badge: '', alert: false },
])

function openNextTodo() {
  active.value = '待办事项'
}

const unpaidOrderOptions = computed(() =>
  orders.value
    .filter(o => o.payment !== 'paid')
    .slice(0, 80)
    .map(o => ({
      label: `${o.id} · ${o.snapshot.name.slice(0, 18)} (¥${money(o.amount)}) · ${o.contact}`,
      value: o.id,
    }))
)

function jumpToReconcileOrder(orderId?: string | null) {
  if (orderId) {
    for (const t of paymentsData.value?.transfers || []) {
      if (['unmatched', 'late'].includes(t.status) && !transferBindOrder.value[t.key]) {
        transferBindOrder.value[t.key] = orderId
      }
    }
  }
  active.value = '收款核对'
}

const filteredOrders = computed(() => {
  const q = query.value.trim().toLowerCase()
  return orders.value.filter(o => {
    const matchStatus =
      statusFilter.value === 'all' ||
      (statusFilter.value === 'attention' && o.progress.key === 'attention') ||
      (statusFilter.value === 'processing' && o.progress.key === 'processing') ||
      (statusFilter.value === 'complete' && o.progress.key === 'complete') ||
      (statusFilter.value === 'payment' && o.payment !== 'paid')
    const matchQ = !q || `${o.id} ${o.snapshot.name} ${o.snapshot.packageName} ${o.contact} ${o.supplier?.outOrderSn || ''}`.toLowerCase().includes(q)
    return matchStatus && matchQ
  })
})

function formatMicroUsdt(micro: number | null | undefined) {
  if (!micro) return '0.0000'
  return `${Math.floor(micro / 1e6)}.${String(micro % 1e6).padStart(6, '0').slice(0, 4)}`
}

async function loadAll(silent = false) {
  if (!silent) loading.value = true
  error.value = ''
  try {
    const [ord, prod, adm, rdy, ag, sh, pay, refList, fin, tdy, aud, sec] = await Promise.all([
      api<Order[]>('/admin/orders'),
      api<Product[]>('/admin/products'),
      api<AdmallOverview>('/admin/admall'),
      api<ReadinessReport>('/admin/readiness'),
      api<AgentRow[]>('/admin/agents'),
      api<any[]>('/admin/shops'),
      api<any>('/admin/payments'),
      api<{ items: any[]; total: number }>('/admin/refunds'),
      api<any>('/admin/finance/summary'),
      api<any>('/admin/today').catch(() => null),
      api<AuditRow[]>('/admin/audit'),
      api<any>('/admin/security'),
    ])
    orders.value = ord
    products.value = prod
    admall.value = adm
    readiness.value = rdy
    agents.value = ag
    shopsList.value = sh
    paymentsData.value = pay
    for (const t of pay?.transfers || []) {
      if (['unmatched', 'late'].includes(t.status)) {
        if (!transferBindOrder.value[t.key] && (t.orderId || t.suggestedOrderId)) {
          transferBindOrder.value[t.key] = t.orderId || t.suggestedOrderId
        }
        if (!transferResolveNote.value[t.key]) {
          transferResolveNote.value[t.key] = t.note || '核实链上到账（含提币手续费差额）予以入账'
        }
      }
    }
    refundsData.value = refList
    finance.value = fin
    todaySummary.value = tdy
    auditRows.value = aud
    securityData.value = sec
    mfaRequired.value = false

    if (selectedOrder.value) {
      const fresh = ord.find(x => x.id === selectedOrder.value?.id)
      if (fresh) selectedOrder.value = fresh
    }
    for (const r of refList.items) {
      if (!refundReviewDraft.value[r.id]) {
        refundReviewDraft.value[r.id] = {
          amountYuan: ((r.amount ?? r.requestedAmount) / 100).toFixed(2),
          note: r.reviewNote || '经核实同意退回',
          deliveryAction: 'stop',
          agentDeductionYuan: ((r.agentAvailable || 0) / 100).toFixed(2),
          simRef: 'SIM-REF-' + r.id.slice(0, 8).toUpperCase(),
          manualAddress: r.manualPayout?.address || r.originalPayerAddress || '',
          manualConfirm: '已通过订单工单与客户核实收款地址一致',
          manualNote: r.manualPayout?.note || '原链上 USDT 付款退回计划',
          manualTxHash: r.manualPayout?.txHash || '',
        }
      }
    }
    for (const s of sh) {
      for (const w of s.withdrawals || []) {
        if (w.status === 'pending' && !shopWithdrawDraft.value[w.id]) {
          shopWithdrawDraft.value[w.id] = { reference: '', note: '' }
        }
      }
      for (const so of s.orders || []) {
        if (!shopSettleDraft.value[so.id]) {
          shopSettleDraft.value[so.id] = { feeYuan: '0.00', deductionYuan: '0.00', note: '交付完成无售后，确认核算' }
        }
      }
      for (const l of s.ledger || []) {
        if (l.kind === 'refund_adjustment' && l.canRecover && !shopRecoveryDraft.value[l.refundId]) {
          shopRecoveryDraft.value[l.refundId] = 'REC-' + String(l.refundId).slice(0, 8).toUpperCase()
        }
      }
    }
  } catch (e) {
    if (!silent) {
      mfaRequired.value = (e as ApiError).code === 'MFA_SETUP_REQUIRED'
      error.value = mfaRequired.value ? '' : (e as Error).message
    }
  } finally {
    if (!silent) loading.value = false
  }
  if (!mfaRequired.value) {
    if (!pricingLoaded.value) {
      api<PricingRule>('/admin/pricing/rule').then(r => {
        if (r.saved) {
          pricingRule.value = { ...pricingRule.value, ...r }
          pricingScope.value = 'all'
        } else {
          pricingScope.value = 'unpriced'
        }
        pricingLoaded.value = true
      }).catch(() => {})
    }
    api<typeof notifyStatus.value>('/admin/notify/status').then(s => { notifyStatus.value = s }).catch(() => {})
    api<CnyChannelAdmin>('/admin/channels/16688').then(ch => {
      if (!cnyLoaded.value) {
        cnyChannel.value = ch
        cnyLoaded.value = true
      } else {
        cnyChannel.value.effective = ch.effective
        cnyChannel.value.linkedProductCount = ch.linkedProductCount
        cnyChannel.value.updatedAt = ch.updatedAt
      }
    }).catch(() => {})
  }
}

watch([pricingRule, pricingScope, pricingActivate], () => {
  pricingPreview.value = null
}, { deep: true })

const pricingQuery = () =>
  `/admin/pricing/preview?scope=${pricingScope.value}&activate=${pricingActivate.value}&rule=${encodeURIComponent(JSON.stringify(pricingRule.value))}`

async function previewPricing() {
  busy.value = true
  try {
    pricingPreview.value = await api<PricingResult>(pricingQuery())
    if (!pricingPreview.value.changed && !pricingPreview.value.activated.length) {
      toast.info(pricingScope.value === 'unpriced' ? '当前没有未定价规格；如需改已有价格请选「全部覆盖」' : '当前价格已与该规则一致，可直接点「保存并应用规则」保存规则')
    }
  } catch (e) {
    toast.error((e as Error).message)
  } finally {
    busy.value = false
  }
}

async function applyPricing() {
  busy.value = true
  try {
    const res = await api<PricingResult>('/admin/pricing/apply', {
      rule: pricingRule.value,
      scope: pricingScope.value,
      activate: pricingActivate.value,
    })
    pricingRule.value = { ...pricingRule.value, ...res.rule, saved: true }
    pricingPreview.value = null
    await loadAll(true)
    toast.success(
      res.changed || res.activated.length
        ? `规则已保存，已更新 ${res.changed} 个规格定价${res.activated.length ? `，上架 ${res.activated.length} 款商品` : ''}`
        : '定价规则已保存'
    )
  } catch (e) {
    toast.error((e as Error).message)
  } finally {
    busy.value = false
  }
}

async function sendNotifyTest() {
  busy.value = true
  try {
    notifyStatus.value = await api('/admin/notify/test', {})
    toast.success('测试消息已发送，请在 Telegram 确认')
  } catch (e) {
    toast.error((e as Error).message)
  } finally {
    busy.value = false
  }
}

async function sendTodayReport() {
  busy.value = true
  try {
    await api('/admin/notify/report', {})
    toast.success('今日经营快报已推送到 Telegram')
    api<typeof notifyStatus.value>('/admin/notify/status').then(s => { notifyStatus.value = s }).catch(() => {})
  } catch (e) {
    toast.error((e as Error).message)
  } finally {
    busy.value = false
  }
}

const marginText = (price: number | null, cost: number) =>
  price == null || !cost ? '—' : `${(((price - cost) / cost) * 100).toFixed(1)}%`

function openOrder(o: Order) {
  selectedOrder.value = o
  taskNote.value = ''
  ticketReply.value = ''
  drawerError.value = ''
  orderDrawer.value = true
}

async function runAdmallAction(kind: 'sync' | 'offers' | 'balance') {
  busy.value = true
  try {
    if (kind === 'sync') {
      const r = await api<{ categories: number; products: number; overview: AdmallOverview }>('/admin/admall/sync', {})
      await loadAll(true)
      toast.success(`已同步 ${r.categories} 个分类与 ${r.products} 款商品`)
    } else if (kind === 'offers') {
      const r = await api<{ refreshed: number; overview: AdmallOverview }>('/admin/admall/offers', {})
      await loadAll(true)
      toast.success(`已校准 ${r.refreshed} 款商品的实时供货价与库存`)
    } else {
      await api<AdmallOverview>('/admin/admall/balance', {})
      await loadAll(true)
      toast.success('供货钱包余额已刷新')
    }
  } catch (e) {
    toast.error((e as Error).message)
  } finally {
    busy.value = false
  }
}

async function togglePause() {
  if (!admall.value) return
  busy.value = true
  try {
    const nextPaused = !admall.value.spendingPaused
    await api<AdmallOverview>('/admin/operations/pause', { paused: nextPaused })
    await loadAll(true)
    toast.success(nextPaused ? '已暂停新订单自动派单' : '已恢复自动派单')
  } catch (e) {
    toast.error((e as Error).message)
  } finally {
    busy.value = false
  }
}

async function toggleSyncSwitch(enabled: boolean) {
  if (!admall.value || busy.value) return
  busy.value = true
  try {
    await api<AdmallOverview>('/admin/operations/sync-toggle', { enabled })
    await loadAll(true)
    toast.success(enabled ? '已开启代理商品同步开关' : '已关闭代理商品同步开关（已停止拉取与自动派单，自营商品不受影响）')
  } catch (e) {
    toast.error((e as Error).message)
  } finally {
    busy.value = false
  }
}

async function supplierOp(action: 'submit' | 'poll') {
  if (!selectedOrder.value || busy.value) return
  busy.value = true
  drawerError.value = ''
  try {
    const res = await api<Order>(`/admin/orders/${selectedOrder.value.id}/supplier/${action}`, {})
    selectedOrder.value = res
    orders.value = orders.value.map(o => (o.id === res.id ? res : o))
    toast.success(action === 'submit' ? '已执行派单请求' : '已同步供货渠道最新状态')
  } catch (e) {
    drawerError.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

async function orderTask(action: 'claim' | 'complete' | 'needs-info' | 'fail' | 'reply' | 'close-ticket' | 'reopen-ticket', ticketId?: string) {
  if (!selectedOrder.value || busy.value) return
  busy.value = true
  drawerError.value = ''
  try {
    const isTicketAction = action === 'reply' || action === 'close-ticket' || action === 'reopen-ticket'
    const res = await api<Order>(`/admin/orders/${selectedOrder.value.id}/${action}`, {
      message: isTicketAction ? ticketReply.value : taskNote.value,
      ...(ticketId ? { ticketId } : {}),
    })
    selectedOrder.value = res
    orders.value = orders.value.map(o => (o.id === res.id ? res : o))
    taskNote.value = ''
    ticketReply.value = ''
    toast.success(
      action === 'reply'
        ? '已发送回复（工单保持开启）'
        : action === 'close-ticket'
          ? '售后工单已结单'
          : action === 'reopen-ticket'
            ? '售后工单已重新打开'
            : '操作已记录'
    )
  } catch (e) {
    drawerError.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

function buildNewProductTemplate(preset: 'chatgpt' | 'claude' | 'gemini' | 'grok' | 'blank' = 'chatgpt'): Product {
  const basePolicy = {
    confirmed: true,
    accountRequirements: '支持未订阅或已到期的个人账号；零密码接触，安全合规。',
    warrantySummary: '充值/发卡失败全额原路退回，全程售后保障。',
    deliverySla: '付款确认后自动秒发卡密或 1–15 分钟内人工处理。',
  }
  const map: Record<string, Partial<Product>> = {
    chatgpt: {
      name: 'ChatGPT Plus / Pro 官方会员直充',
      subtitle: '官方正规渠道开通，支持免密直充或 CDK 自助秒充。',
      category: 'ChatGPT 会员代充',
      provider: 'OpenAI',
      logo: '/brands/openai.svg',
      fulfillmentMode: 'cdk',
      description: '下单付款后立即发放专属兑换卡密与操作说明，全程无需提供账号密码，安全稳定。',
      packages: [
        { id: '', skuKey: '', name: 'Plus 月度会员', dealerPriceCents: 11000, price: 14800, agentPrice: 12500, stock: 50, duration: '1 个月', region: '全球通用', externalShopUrl: '', externalShopPrice: null },
      ],
    },
    claude: {
      name: 'Claude Pro / Max 官方订阅代充',
      subtitle: '稳定正规支付通道，助力高效编程与深度思考。',
      category: 'Claude 会员代充',
      provider: 'Anthropic',
      logo: '/brands/claude.svg',
      fulfillmentMode: 'manual',
      needBuyerInfo: true,
      buyerInfoConfig: [
        { field_key: 'account_email', field_name: 'Claude 账号邮箱', field_type: 'email', required: 1, placeholder: '请输入需充值的 Claude 邮箱', sort: 1 },
      ],
      description: '支持个人 Claude 账号升级 Pro / Max，下单填写账号邮箱，付款后专人极速代充。',
      packages: [
        { id: '', skuKey: '', name: 'Claude Pro 月度', dealerPriceCents: 12500, price: 16500, agentPrice: 14000, stock: 50, duration: '1 个月', region: '全球通用', externalShopUrl: '', externalShopPrice: null },
      ],
    },
    gemini: {
      name: 'Google Gemini Advanced 官方订阅',
      subtitle: '解锁 Gemini 高级模型与大容量 Google One 云空间。',
      category: 'Google Gemini 订阅',
      provider: 'Google Gemini',
      logo: '/brands/gemini.svg',
      fulfillmentMode: 'manual',
      needBuyerInfo: true,
      buyerInfoConfig: [
        { field_key: 'google_email', field_name: 'Google 账号邮箱', field_type: 'email', required: 1, placeholder: '请输入 Gmail 邮箱', sort: 1 },
      ],
      description: '官方正规升级通道，支持个人 Google 账号直接开通。',
      packages: [
        { id: '', skuKey: '', name: 'Gemini Pro 月度', dealerPriceCents: 11000, price: 14800, agentPrice: 12500, stock: 50, duration: '1 个月', region: '全球通用', externalShopUrl: '', externalShopPrice: null },
      ],
    },
    grok: {
      name: 'SuperGrok / X Premium+ 官方会员',
      subtitle: '解锁完整版 Grok 与 X 平台高级特权。',
      category: 'Grok 会员代充',
      provider: 'X / xAI',
      logo: '/brands/x.svg',
      fulfillmentMode: 'manual',
      description: '官方正规渠道代充开通，稳定防掉。',
      packages: [
        { id: '', skuKey: '', name: 'SuperGrok 月度', dealerPriceCents: 18000, price: 22800, agentPrice: 19800, stock: 30, duration: '1 个月', region: '全球通用', externalShopUrl: '', externalShopPrice: null },
      ],
    },
    blank: {
      name: '',
      subtitle: '',
      category: 'AI 订阅服务',
      provider: 'AI 服务',
      logo: '/brands/creative-cloud.svg',
      fulfillmentMode: 'manual',
      description: '',
      packages: [
        { id: '', skuKey: '', name: '标准月度套餐', dealerPriceCents: 0, price: 9900, agentPrice: 8000, stock: 50, duration: '1 个月', region: '全球通用', externalShopUrl: '', externalShopPrice: null },
      ],
    },
  }
  const tpl = map[preset] || map.blank
  return {
    id: '',
    source: 'manual',
    fulfillmentMode: tpl.fulfillmentMode || 'manual',
    cateId: 0,
    category: tpl.category || 'AI 订阅服务',
    provider: tpl.provider || 'AI 服务',
    name: tpl.name || '',
    subtitle: tpl.subtitle || '',
    description: tpl.description || '',
    logo: tpl.logo || '/brands/openai.svg',
    type: tpl.fulfillmentMode === 'cdk' ? 2 : 1,
    unitName: '份',
    specType: 0,
    attr: [],
    active: true,
    listingOnly: false,
    displayOrder: null,
    upstreamStatus: 'on_sale',
    onceMinCount: 1,
    onceMaxCount: 5,
    payLimit: 1,
    refundSwitch: 1,
    needBuyerInfo: !!tpl.needBuyerInfo,
    buyerInfoConfig: tpl.buyerInfoConfig ? JSON.parse(JSON.stringify(tpl.buyerInfoConfig)) : [],
    salesPolicy: { ...basePolicy },
    externalShopUrl: '',
    externalShopPrice: null,
    packages: JSON.parse(JSON.stringify(tpl.packages || [])),
  }
}

function openCreateProduct(preset: 'chatgpt' | 'claude' | 'gemini' | 'grok' | 'blank' = 'chatgpt') {
  prodDrawerMode.value = 'create'
  editingProd.value = buildNewProductTemplate(preset)
  drawerError.value = ''
  prodDrawer.value = true
}

function applyProductPreset(preset: 'chatgpt' | 'claude' | 'gemini' | 'grok' | 'blank') {
  editingProd.value = buildNewProductTemplate(preset)
  drawerError.value = ''
}

function addManualSku() {
  if (!editingProd.value) return
  if (editingProd.value.packages.length >= 30) {
    toast.warning('单个商品最多配置 30 个规格')
    return
  }
  const idx = editingProd.value.packages.length + 1
  editingProd.value.packages.push({
    id: '',
    skuKey: '',
    name: `规格 ${idx}`,
    dealerPriceCents: 0,
    price: 9900,
    agentPrice: 8000,
    stock: 50,
    duration: '1 个月',
    region: '全球通用',
    externalShopUrl: '',
    externalShopPrice: null,
  })
}

function removeManualSku(index: number) {
  if (!editingProd.value || editingProd.value.packages.length <= 1) return
  editingProd.value.packages.splice(index, 1)
}

function addBuyerField(preset?: 'email' | 'session' | 'text') {
  if (!editingProd.value) return
  if (!editingProd.value.buyerInfoConfig) editingProd.value.buyerInfoConfig = []
  if (editingProd.value.buyerInfoConfig.length >= 10) return
  editingProd.value.needBuyerInfo = true
  const n = editingProd.value.buyerInfoConfig.length + 1
  if (preset === 'email') {
    editingProd.value.buyerInfoConfig.push({ field_key: `account_email_${n}`, field_name: '充值账号邮箱', field_type: 'email', required: 1, placeholder: '请输入需要充值的账号邮箱', sort: 10 - n })
  } else if (preset === 'session') {
    editingProd.value.buyerInfoConfig.push({ field_key: `session_token_${n}`, field_name: 'Session 凭证 / 链接', field_type: 'text', required: 1, placeholder: '粘贴免密登录凭证或充值链接', sort: 10 - n })
  } else {
    editingProd.value.buyerInfoConfig.push({ field_key: `field_${n}`, field_name: `补充信息 ${n}`, field_type: 'text', required: 1, placeholder: '请输入相关信息', sort: 10 - n })
  }
}

function removeBuyerField(index: number) {
  if (!editingProd.value?.buyerInfoConfig) return
  editingProd.value.buyerInfoConfig.splice(index, 1)
  if (!editingProd.value.buyerInfoConfig.length) editingProd.value.needBuyerInfo = false
}

function openEditProduct(p: Product) {
  prodDrawerMode.value = 'edit'
  const clone = JSON.parse(JSON.stringify(p)) as Product
  clone.externalShopUrl = clone.externalShopUrl || ''
  clone.externalShopPrice = clone.externalShopPrice ?? null
  clone.buyerInfoConfig = Array.isArray(clone.buyerInfoConfig) ? clone.buyerInfoConfig : []
  if (!clone.salesPolicy) {
    clone.salesPolicy = { confirmed: true, accountRequirements: '', warrantySummary: '', deliverySla: '' }
  }
  for (const k of clone.packages) {
    k.externalShopUrl = k.externalShopUrl || ''
    k.externalShopPrice = k.externalShopPrice ?? null
  }
  editingProd.value = clone
  drawerError.value = ''
  prodDrawer.value = true
}

async function saveProduct() {
  if (!editingProd.value || busy.value) return
  busy.value = true
  drawerError.value = ''
  try {
    const isCreate = prodDrawerMode.value === 'create'
    const endpoint = isCreate ? '/admin/products' : `/admin/products/${editingProd.value.id}`
    const saved = await api<Product>(endpoint, editingProd.value as unknown as Record<string, unknown>)
    prodDrawer.value = false
    await Promise.all([loadAll(true), refreshSession().catch(() => {})])
    toast.success(
      isCreate
        ? saved.fulfillmentMode === 'cdk'
          ? '自营卡密商品已发布！请点击「管理卡密」批量导入库存即可开售'
          : '自营商品已发布并在商城生效'
        : '商品定价与规则已更新（历史订单保持原快照）'
    )
  } catch (e) {
    drawerError.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

async function deleteProduct(p: Product) {
  if (busy.value) return
  if (!window.confirm(`确认删除商品「${p.name}」？\n未发放的关联卡密会同步清理，历史订单快照不受影响。`)) return
  busy.value = true
  try {
    await api(`/admin/products/${p.id}/delete`, {})
    await Promise.all([loadAll(true), refreshSession().catch(() => {})])
    toast.success(`已删除商品「${p.name}」`)
  } catch (e) {
    toast.error((e as Error).message)
  } finally {
    busy.value = false
  }
}

async function loadCdkPool() {
  cdkLoading.value = true
  cdkError.value = ''
  try {
    const qs = new URLSearchParams()
    if (cdkProductId.value) qs.set('productId', cdkProductId.value)
    if (cdkSkuKey.value) qs.set('skuKey', cdkSkuKey.value)
    const res = await api<{ items: CdkPoolItem[]; summary: CdkPoolSummary[] }>(`/admin/cdk-pool${qs.toString() ? '?' + qs.toString() : ''}`)
    cdkItems.value = res.items || []
    cdkSummary.value = res.summary || []
  } catch (e) {
    cdkError.value = (e as Error).message
  } finally {
    cdkLoading.value = false
  }
}

async function openCdkPool(p?: Product, skuKey?: string) {
  const target = p || products.value.find(x => x.fulfillmentMode === 'cdk') || products.value[0]
  cdkProductId.value = target?.id || ''
  cdkSkuKey.value = skuKey || target?.packages?.[0]?.skuKey || ''
  cdkCodesText.value = ''
  cdkNote.value = ''
  cdkError.value = ''
  cdkDrawer.value = true
  await loadCdkPool()
}

function onCdkProductChange(prodId: string) {
  cdkProductId.value = prodId
  const p = products.value.find(x => x.id === prodId)
  cdkSkuKey.value = p?.packages?.[0]?.skuKey || ''
  loadCdkPool()
}

async function importCdks() {
  if (busy.value || !cdkProductId.value || !cdkSkuKey.value || !cdkCodesText.value.trim()) return
  busy.value = true
  cdkError.value = ''
  try {
    const res = await api<{ imported: number; duplicates: number; totalAvailable: number }>('/admin/cdk-pool/import', {
      productId: cdkProductId.value,
      skuKey: cdkSkuKey.value,
      codesText: cdkCodesText.value,
      note: cdkNote.value,
    })
    cdkCodesText.value = ''
    await Promise.all([loadCdkPool(), loadAll(true)])
    toast.success(`已导入 ${res.imported} 条卡密${res.duplicates ? `（跳过 ${res.duplicates} 条重复）` : ''}，当前可用库存 ${res.totalAvailable}`)
  } catch (e) {
    cdkError.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

async function removeCdkCode(item: CdkPoolItem) {
  if (busy.value || item.status !== 'available') return
  busy.value = true
  cdkError.value = ''
  try {
    await api(`/admin/cdk-pool/${item.id}/delete`, {})
    await Promise.all([loadCdkPool(), loadAll(true)])
    toast.success('已删除未使用的卡密')
  } catch (e) {
    cdkError.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

async function saveCnyChannel() {
  if (busy.value) return
  busy.value = true
  try {
    const res = await api<CnyChannelAdmin>('/admin/channels/16688', {
      enabled: cnyChannel.value.enabled,
      shopUrl: cnyChannel.value.shopUrl,
      label: cnyChannel.value.label,
      hint: cnyChannel.value.hint,
    })
    cnyChannel.value = res
    cnyLoaded.value = true
    await refreshSession().catch(() => {})
    toast.success(
      res.effective
        ? '16688 支付宝/微信分流通道已保存并在前台生效'
        : res.enabled
          ? '开关已开启，填入全站店铺链接或单商品专属链接后前台即刻展示'
          : '16688 分流通道配置已保存（当前为关闭预留状态）'
    )
  } catch (e) {
    toast.error((e as Error).message)
  } finally {
    busy.value = false
  }
}

async function copyAdminText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    copiedCode.value = text
    setTimeout(() => { if (copiedCode.value === text) copiedCode.value = '' }, 2000)
  } catch {}
}

async function reviewAgent(id: string, status: 'approved' | 'rejected' | 'disabled') {
  busy.value = true
  try {
    await api(`/admin/agents/${id}`, { status })
    await loadAll(true)
    toast.success('代理状态已更新')
  } catch (e) {
    toast.error((e as Error).message)
  } finally {
    busy.value = false
  }
}

async function reviewShop(id: string, status: 'approved' | 'rejected' | 'suspended') {
  busy.value = true
  try {
    await api(`/admin/shops/${id}/review`, { status, note: '管理员操作：' + status })
    await loadAll(true)
    toast.success('分店状态已更新')
  } catch (e) {
    toast.error((e as Error).message)
  } finally {
    busy.value = false
  }
}

async function reviewShopWithdrawal(shopId: string, withdrawalId: string, decision: 'paid' | 'rejected') {
  const d = shopWithdrawDraft.value[withdrawalId]
  if (!d || busy.value) return
  if (decision === 'paid' && !d.reference.trim()) {
    toast.error('请先填写链上转账 TxHash 或支付宝转账流水号')
    return
  }
  if (decision === 'rejected' && !d.note.trim()) {
    toast.error('驳回提现时请在备注栏填写驳回原因（将展示给店主）')
    return
  }
  busy.value = true
  try {
    await api(`/admin/shops/${shopId}/withdrawals/${withdrawalId}`, {
      decision,
      reference: d.reference.trim(),
      note: d.note.trim(),
    })
    await loadAll(true)
    toast.success(decision === 'paid' ? '提现打款凭据已归档，分店账本已自动核销' : '已驳回提现申请，余额已退回分店可提现账户')
  } catch (e) {
    toast.error((e as Error).message)
  } finally {
    busy.value = false
  }
}

async function settleShopOrder(shopId: string, orderId: string, kind: 'settlement' | 'payout') {
  const d = shopSettleDraft.value[orderId]
  if (!d || busy.value) return
  busy.value = true
  try {
    const body = kind === 'settlement'
      ? { orderId, fee: Math.round(Number(d.feeYuan || 0) * 100), deduction: Math.round(Number(d.deductionYuan || 0) * 100), note: d.note }
      : { orderId, note: d.note || '已登记打款凭据' }
    await api(`/admin/shops/${shopId}/${kind}`, body)
    await loadAll(true)
    toast.success(kind === 'settlement' ? '分店订单收益已核算' : '分店结算凭据已保存')
  } catch (e) {
    toast.error((e as Error).message)
  } finally {
    busy.value = false
  }
}

async function recoverShopAdjustment(shopId: string, refundId: string) {
  const refStr = shopRecoveryDraft.value[refundId]
  if (!refStr || busy.value) return
  busy.value = true
  try {
    await api(`/admin/shops/${shopId}/recoveries/${refundId}`, { reference: refStr, confirm: true })
    await loadAll(true)
    toast.success('已登记代理收益冲减追回凭据')
  } catch (e) {
    toast.error((e as Error).message)
  } finally {
    busy.value = false
  }
}

async function resolveTransfer(key: string, action: 'bind' | 'ignore') {
  busy.value = true
  try {
    await api(`/admin/payments/transfers/${encodeURIComponent(key)}/resolve`, {
      action,
      orderId: transferBindOrder.value[key] || '',
      note: transferResolveNote.value[key] || (action === 'ignore' ? '线下核对处理' : '人工核对绑定入账'),
    })
    await loadAll(true)
    toast.success('链上转账记录已处理')
  } catch (e) {
    toast.error((e as Error).message)
  } finally {
    busy.value = false
  }
}

async function reviewRefund(r: any, decision: 'approved' | 'rejected') {
  const d = refundReviewDraft.value[r.id]
  if (!d) return
  busy.value = true
  try {
    await api(`/admin/refunds/${r.id}/review`, {
      decision,
      amount: Math.round(Number(d.amountYuan) * 100),
      note: d.note,
      deliveryAction: d.deliveryAction,
      agentDeduction: Math.round(Number(d.agentDeductionYuan || 0) * 100),
    })
    await loadAll(true)
    toast.success('退款审核结果已保存')
  } catch (e) {
    toast.error((e as Error).message)
  } finally {
    busy.value = false
  }
}

async function executeSimRefund(r: any) {
  const d = refundReviewDraft.value[r.id]
  if (!d) return
  busy.value = true
  try {
    await api(`/admin/refunds/${r.id}/execute`, { reference: d.simRef, confirm: true })
    await loadAll(true)
    toast.success('模拟退款凭据已登记')
  } catch (e) {
    toast.error((e as Error).message)
  } finally {
    busy.value = false
  }
}

async function planManualUsdtRefund(r: any) {
  const d = refundReviewDraft.value[r.id]
  if (!d) return
  busy.value = true
  try {
    await api(`/admin/refunds/${r.id}/manual/plan`, {
      address: d.manualAddress,
      addressConfirmation: d.manualConfirm,
      note: d.manualNote,
    })
    await loadAll(true)
    toast.success('人工链上退款计划已锁定，请完成链上转出后填入 TxHash 核验')
  } catch (e) {
    toast.error((e as Error).message)
  } finally {
    busy.value = false
  }
}

async function verifyManualUsdtRefund(r: any) {
  const d = refundReviewDraft.value[r.id]
  if (!d) return
  busy.value = true
  try {
    await api(`/admin/refunds/${r.id}/manual/verify`, { txHash: d.manualTxHash })
    await loadAll(true)
    toast.success('链上退款转账核验通过，退款单已完成归档')
  } catch (e) {
    toast.error((e as Error).message)
  } finally {
    busy.value = false
  }
}

function exportCsv() {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/^[=+@-]/, "'").replaceAll('"', '""')}"`
  const header = '订单号,商品名称,规格,数量,实收金额(元),联系邮箱,付款状态,履约状态,上游单号,创建时间\n'
  const lines = filteredOrders.value.map(o =>
    [
      o.id, o.snapshot.name, o.snapshot.packageName, o.snapshot.quantity || 1,
      (o.amount / 100).toFixed(2), o.contact, paymentLabel(o.payment), orderLabel(o),
      o.supplier?.outOrderSn || '', o.created_at,
    ].map(esc).join(',')
  )
  const blob = new Blob(['\uFEFF' + header + lines.join('\n')], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `BXK-Orders-${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const orderColumns: DataTableColumns<Order> = [
  {
    title: '订单 / 规格',
    key: 'id',
    minWidth: 240,
    render: o => h('div', { class: 'cell-stack' }, [
      h('strong', { class: 'tabular' }, o.id),
      h('small', `${o.snapshot.name} · ${o.snapshot.packageName} ×${o.snapshot.quantity || 1}`),
    ]),
  },
  {
    title: '客户联系',
    key: 'contact',
    minWidth: 160,
    render: o => h('div', { class: 'cell-stack' }, [
      h('span', o.contact),
      h('small', o.snapshot.priceType),
    ]),
  },
  {
    title: '实收金额',
    key: 'amount',
    width: 110,
    render: o => h('strong', { class: 'tabular' }, '¥' + money(o.amount)),
  },
  {
    title: '付款',
    key: 'payment',
    width: 90,
    render: o => paymentLabel(o.payment),
  },
  {
    title: '供货与交付进度',
    key: 'progress',
    minWidth: 140,
    render: o => h(NTag, { size: 'small', bordered: false, type: o.progress.tone }, () => orderLabel(o)),
  },
  {
    title: '创建时间',
    key: 'created_at',
    width: 125,
    render: o => h('span', { class: 'tabular' }, date(o.created_at)),
  },
  {
    title: '操作',
    key: 'act',
    width: 85,
    render: o => h(NButton, { size: 'small', secondary: true, type: 'primary', onClick: () => openOrder(o) }, () => '详情'),
  },
]

const pollTimer = setInterval(() => {
  if (!document.hidden && !busy.value) void loadAll(true)
}, 10000)

onMounted(() => {
  void loadAll()
})
onUnmounted(() => {
  clearInterval(pollTimer)
})
</script>

<template>
  <div class="admin-shell">
    <aside class="admin-sidebar">
      <!-- Workspace Switcher Card (Ledgerly Style) -->
      <RouterLink to="/" class="sidebar-workspace" title="点击在新视图打开前台商城">
        <BrandMark :size="30" />
        <div class="ws-copy">
          <strong>巴小卡AI小店</strong>
          <small>AI 订阅与供货中心</small>
        </div>
        <ChevronsUpDown :size="14" class="ws-chev" />
      </RouterLink>

      <!-- Todo Inbox Button -->
      <div class="sidebar-quick">
        <button
          type="button"
          class="sidebar-inbox-btn"
          :class="{ active: active === '待办事项' }"
          @click="active = '待办事项'"
        >
          <Inbox :size="15" />
          <span>待办事项</span>
          <b class="sb-count tabular" :class="{ 'has-todo': totalInboxCount > 0 }">{{ totalInboxCount }}</b>
        </button>
      </div>

      <!-- Primary Business Navigation -->
      <nav class="sidebar-nav" aria-label="核心业务导航">
        <button
          v-for="item in coreNavItems"
          :key="item.name"
          type="button"
          :class="{ active: active === item.name }"
          @click="active = item.name"
        >
          <component :is="item.icon" :size="16" />
          <span>{{ item.name }}</span>
          <b v-if="item.badge" class="sb-nav-badge tabular" :class="{ 'is-alert': item.alert }">
            <i v-if="item.alert" />{{ item.badge }}
          </b>
        </button>

        <div class="sidebar-section-label">渠道与安全治理</div>

        <button
          v-for="item in govNavItems"
          :key="item.name"
          type="button"
          :class="{ active: active === item.name }"
          @click="active = item.name"
        >
          <component :is="item.icon" :size="16" />
          <span>{{ item.name }}</span>
          <b v-if="item.badge" class="sb-nav-badge tabular" :class="{ 'is-alert': item.alert }">
            <i v-if="item.alert" />{{ item.badge }}
          </b>
        </button>
      </nav>

      <!-- Bottom Operational Assistant Card (Ledgerly AI Card Equivalent) -->
      <div class="sidebar-ops-card">
        <div class="ops-card-head">
          <span class="ops-spark-box"><Sparkles :size="14" /></span>
          <div>
            <strong>智能运营助手</strong>
            <small class="tabular">在售 {{ activeProductCount }} 款 · 钱包 {{ admall?.balance != null ? '$' + admall.balance : '—' }}</small>
          </div>
        </div>
        <p>实时巡检成本防倒挂、供货余额与超时工单动态。</p>
        <button
          type="button"
          class="ops-run-btn"
          :disabled="busy"
          @click="notifyStatus?.enabled ? sendTodayReport() : (active = '供货与同步')"
        >
          <span><Sparkles :size="12" />{{ notifyStatus?.enabled ? '推送今日经营快报' : '配置告警与日报' }}</span>
          <ArrowRight :size="13" />
        </button>
      </div>

      <!-- Admin Profile & Quick Links Footer -->
      <div class="sidebar-foot">
        <div class="foot-links-inline">
          <RouterLink to="/" class="foot-mini-link">前台商城 <ArrowUpRight :size="12" /></RouterLink>
          <RouterLink to="/account" class="foot-mini-link">安全 / MFA</RouterLink>
        </div>
        <RouterLink to="/account" class="admin-profile-row">
          <span class="avatar-dot">{{ (session.user?.name || 'A').slice(0, 1).toUpperCase() }}</span>
          <div class="prof-copy">
            <strong>{{ session.user?.name || '管理员' }}</strong>
            <small>超级管理员 · 已验权</small>
          </div>
          <ChevronsUpDown :size="13" style="color: var(--muted); margin-left: auto" />
        </RouterLink>
      </div>
    </aside>

    <div class="admin-main">
      <header class="admin-topbar">
        <div class="topbar-left">
          <LayoutDashboard :size="15" style="color: var(--muted)" />
          <span class="crumb-muted">巴小卡AI小店 控制台</span>
          <span class="crumb-sep">/</span>
          <strong>{{ active }}</strong>
        </div>
        <div class="topbar-right">
          <button type="button" class="topbar-insight-pill tabular" @click="openNextTodo">
            <b>{{ totalInboxCount }}</b>
            <span>{{ totalInboxCount > 0 ? '项待处理事项' : '项异常 · 运行平稳' }}</span>
          </button>
          <span class="admin-mode-pill" :class="{ 'is-live': admall?.mode === 'live' }">
            <i />供货 · {{ admall?.mode || '—' }}
          </span>
          <button type="button" class="topbar-icon-btn" title="查看告警与同步状态" @click="active = '供货与同步'">
            <Bell :size="15" />
            <i v-if="admall?.alerts?.length" class="bell-dot" />
          </button>
          <ThemeToggle />
        </div>
      </header>

      <main class="admin-body">
        <div v-if="active !== '工作概览' && active !== '流量与埋点'" class="body-head">
          <div>
            <h1>{{ active }}</h1>
            <p>所有调价、同步、核账与售后操作均经安全验证并写入审计日志。</p>
          </div>
          <div class="head-btns">
            <button type="button" class="app-btn secondary sm" :disabled="loading || busy" @click="loadAll()">
              <RefreshCw :size="14" />刷新数据
            </button>
            <button v-if="active === '订单管理'" type="button" class="app-btn secondary sm" @click="exportCsv">
              <ArrowDownToLine :size="14" />导出 CSV
            </button>
          </div>
        </div>

        <AsyncState :loading="loading" :error="error" @retry="loadAll()" />

        <section v-if="!loading && mfaRequired" class="app-panel mfa-gate">
          <ShieldCheck :size="22" />
          <div>
            <h2>请先完成管理员双重验证绑定</h2>
            <p>生产环境下，管理员账号必须启用 TOTP 双重验证（Google Authenticator / 1Password 等）后才能进入后台。绑定完成后需重新登录。</p>
          </div>
          <RouterLink to="/account" class="app-btn">前往个人中心绑定 MFA</RouterLink>
        </section>

        <template v-if="!loading && !error && !mfaRequired">
          <!-- Alerts Banner -->
          <div v-if="admall?.alerts?.length" class="alerts-box">
            <div v-for="al in admall.alerts" :key="al.key" class="alert-row">
              <AlertTriangle :size="15" />
              <strong>{{ al.label }}</strong>
              <span v-if="al.target">（{{ al.target }}）</span>
              <button
                v-if="al.key === 'admall:low_balance'"
                type="button"
                class="app-btn secondary sm"
                style="margin-left: auto; min-height: 28px; padding: 0 10px; font-size: 12px"
                :disabled="busy"
                @click="runAdmallAction('balance')"
              >
                <RefreshCw :size="12" />立即刷新余额
              </button>
            </div>
          </div>

          <!-- 0. Todo & Live Inspection Queue -->
          <section v-if="active === '待办事项'" class="stack-panels">
            <div class="app-panel">
              <div class="panel-split-head">
                <div>
                  <h2>实时待办与运营巡检队列</h2>
                  <p>汇总全站需人工介入的真实订单、售后工单、链上核账、退款与供货告警（每 10 秒自动同步）。</p>
                </div>
                <span class="app-badge tabular" :class="totalInboxCount > 0 ? 'warn' : 'positive'">
                  {{ totalInboxCount > 0 ? `${totalInboxCount} 项待处理` : '0 项待办 · 全部清零' }}
                </span>
              </div>

              <div class="readiness-grid" style="margin-top: 14px">
                <div
                  v-for="q in todoQueues"
                  :key="q.key"
                  class="readiness-item"
                  style="align-items: center; cursor: pointer"
                  @click="q.go()"
                >
                  <AlertTriangle v-if="q.count > 0" :size="17" style="color: var(--warn-ink); flex-shrink: 0" />
                  <CheckCircle2 v-else :size="17" style="color: var(--positive-ink); flex-shrink: 0" />
                  <div style="flex: 1; min-width: 0">
                    <div style="display: flex; align-items: center; gap: 8px">
                      <strong>{{ q.title }}</strong>
                      <span class="app-badge tabular" :class="q.count > 0 ? 'warn' : 'positive'">
                        {{ q.count }} {{ q.unit }}
                      </span>
                    </div>
                    <small>{{ q.desc }}</small>
                  </div>
                  <button type="button" class="app-btn secondary sm" @click.stop="q.go()">
                    {{ q.cta }} <ArrowRight :size="12" />
                  </button>
                </div>
              </div>
            </div>
          </section>

          <!-- 1. Rich Ledgerly-Grade Analytics & Operations Overview -->
          <AdminOverview
            v-else-if="active === '工作概览'"
            :user-name="session.user?.name || '管理员'"
            :orders="orders"
            :products="products"
            :admall="admall"
            :finance="finance"
            :today="todaySummary"
            :unmatched-transfers="unmatchedTransfersCount"
            :pending-refunds="pendingRefundsCount"
            :pending-agents="pendingAgentsCount"
            :loading="loading"
            :busy="busy"
            @navigate="tab => (active = tab)"
            @refresh="loadAll()"
            @export="exportCsv"
            @refresh-balance="runAdmallAction('balance')"
            @open-order="openOrder"
            @edit-product="openEditProduct"
          />

          <!-- 1b. Traffic, Pageviews & Buried-Event Analytics Suite -->
          <AdminAnalyticsPanel
            v-else-if="active === '流量与埋点'"
            :active-products="activeProductCount"
            :total-products="products.length"
            :in-stock-skus="inStockSkuCount"
            :admall-mode="admall?.mode || '—'"
            :balance-text="admall?.balance != null ? '$' + admall.balance : '未同步'"
          />

          <!-- 2. Orders Management -->
          <section v-else-if="active === '订单管理'" class="app-panel table-card">
            <div class="filter-row">
              <NInput v-model:value="query" clearable placeholder="搜索订单号、邮箱、商品或上游单号" style="max-width: 320px">
                <template #prefix><Search :size="15" /></template>
              </NInput>
              <NSelect
                v-model:value="statusFilter"
                style="width: 180px"
                :options="[
                  { label: '全部状态', value: 'all' },
                  { label: '待支付', value: 'payment' },
                  { label: '渠道处理中', value: 'processing' },
                  { label: '异常/待核对', value: 'attention' },
                  { label: '已完成交付', value: 'complete' },
                ]"
              />
              <NButton @click="query = ''; statusFilter = 'all'">重置</NButton>
            </div>
            <NDataTable :columns="orderColumns" :data="filteredOrders" :row-key="o => o.id" :bordered="false" :scroll-x="880" :pagination="{ pageSize: 12 }" />
          </section>

          <!-- 3. Admall Integration, Budget & Production Readiness -->
          <section v-else-if="active === '供货与同步'" class="stack-panels">
            <div class="app-panel">
              <div class="panel-split-head">
                <div>
                  <h2 style="margin: 0 0 4px">代理商品同步开关（默认关闭）</h2>
                  <p style="margin: 0; font-size: 12.5px; color: var(--muted); line-height: 1.6">
                    关闭时，本站仅售卖你在「商品与定价」里自主发布的自营商品与本地卡密，不从外部供货网关拉取商品或派单；
                    开启后（需服务器已配置供货网关密钥），可一键同步上游代理价商品并按「批量定价规则」自动加价上架，<strong>不会覆盖任何自营商品</strong>。
                  </p>
                </div>
                <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap">
                  <span class="app-badge" :class="admall?.syncSwitchEnabled ? 'positive' : 'warn'">
                    {{ admall?.syncSwitchEnabled ? '同步开关已开启' : '同步开关已关闭' }}
                  </span>
                  <NSwitch
                    :value="Boolean(admall?.syncSwitchEnabled)"
                    :disabled="busy"
                    @update:value="toggleSyncSwitch"
                  />
                </div>
              </div>
            </div>

            <div class="app-panel">
              <div class="panel-split-head">
                <div>
                  <h2>上游供货网关连接状态</h2>
                  <p class="tabular">网关地址：{{ admall?.baseUrl || '未配置' }} · 运行模式：<strong>{{ admall?.mode }}</strong> · 折算倍率：×{{ admall?.cnyMultiplier }}</p>
                </div>
                <div class="inline-btns">
                  <button type="button" class="app-btn secondary sm" :disabled="busy || !admall?.enabled || !admall?.syncSwitchEnabled" @click="runAdmallAction('balance')">
                    <RefreshCw :size="13" />刷新余额
                  </button>
                  <button type="button" class="app-btn secondary sm" :disabled="busy || !admall?.enabled || !admall?.syncSwitchEnabled" @click="runAdmallAction('offers')">
                    <Zap :size="13" />批量拉价校准
                  </button>
                  <button type="button" class="app-btn sm" :disabled="busy || !admall?.enabled || !admall?.syncSwitchEnabled" @click="runAdmallAction('sync')">
                    <CloudDownload :size="14" />全量同步分类与商品
                  </button>
                </div>
              </div>

              <div class="kpi-grid" style="margin-top: 16px">
                <div class="mini-stat">
                  <span>绑定用户钱包余额</span>
                  <strong class="tabular">{{ admall?.balance ?? '未同步' }}</strong>
                </div>
                <div class="mini-stat">
                  <span>已同步分类 / 商品</span>
                  <strong class="tabular">{{ admall?.categoryCount || 0 }} 类 / {{ admall?.productCount || 0 }} 款</strong>
                </div>
                <div class="mini-stat">
                  <span>成本倒挂保护规格数</span>
                  <strong class="tabular">{{ admall?.invertedSkuCount || 0 }} 个</strong>
                </div>
                <div class="mini-stat">
                  <span>今日供货预算已用 ({{ admall?.budget?.dayUtc }})</span>
                  <strong class="tabular" style="font-size: 16px">
                    ¥{{ money(admall?.budget?.usedTodayCents || 0) }}
                    <small style="font-weight: 450; color: var(--muted)">
                      / {{ admall?.budget?.dailyBudgetCents != null ? '¥' + money(admall.budget.dailyBudgetCents) : '未设上限' }}
                    </small>
                  </strong>
                </div>
              </div>

              <p v-if="admall?.lastError" class="app-error">最近同步错误：{{ admall.lastError }}</p>

              <div class="pause-bar">
                <div>
                  <strong>自动向供货端派单总闸门</strong>
                  <p>暂停后客户已付款订单会保留在本地排队，不会调用 <code>POST /openapi/dealer/order/create</code> 扣减钱包余额。</p>
                </div>
                <button type="button" class="app-btn sm" :class="{ secondary: !admall?.spendingPaused }" :disabled="busy" @click="togglePause">
                  {{ admall?.spendingPaused ? '恢复自动派单' : '暂停自动派单' }}
                </button>
              </div>

              <div class="pause-bar" style="margin-top: 10px">
                <div>
                  <strong>支付宝 / 微信分流通道（16688 店铺对接）</strong>
                  <p>
                    状态：<strong>{{ cnyChannel.effective ? '已启用（前台生效中）' : cnyChannel.enabled ? '开关已开（待填店铺或商品链接）' : '未启用（已预留开关与配置项）' }}</strong>
                    · 已配专属链接商品 {{ cnyChannel.linkedProductCount }} 款
                  </p>
                </div>
                <button type="button" class="app-btn secondary sm" @click="active = '收款核对'">
                  <CreditCard :size="13" />前往配置 16688 通道
                </button>
              </div>
            </div>

            <!-- Production Readiness Checklist -->
            <div v-if="readiness" class="app-panel">
              <div class="panel-split-head" style="margin-bottom: 12px">
                <div>
                  <h2>生产环境上线安全自检清单</h2>
                  <p>开启 <code>NODE_ENV=production</code> 与 <code>live</code> 真实收款/扣款前，服务端会强制校验以下条件。</p>
                </div>
                <span class="app-badge" :class="readiness.ready ? 'positive' : 'warn'">
                  {{ readiness.ready ? '全部就绪' : '当前为本地/灰度配置' }}
                </span>
              </div>

              <div class="readiness-grid">
                <div v-for="item in readiness.checks" :key="item.id" class="readiness-item">
                  <CheckCircle2 v-if="item.passed" :size="16" style="color: var(--positive-ink); flex-shrink: 0; margin-top: 2px" />
                  <ShieldCheck v-else :size="16" style="color: var(--muted); flex-shrink: 0; margin-top: 2px" />
                  <div style="flex: 1">
                    <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
                      <strong>{{ item.label }}</strong>
                      <span class="app-badge" :class="item.passed ? 'positive' : item.recommended ? 'warn' : ''">{{ item.passed ? '已通过' : item.recommended ? '建议配置' : '待配置' }}</span>
                    </div>
                    <small v-if="!item.passed">{{ item.hint }}</small>
                  </div>
                </div>
              </div>
            </div>

            <!-- Operator Notifications -->
            <div class="app-panel">
              <div class="panel-split-head">
                <div>
                  <h2>Telegram 运营告警推送</h2>
                  <p>
                    新付款订单、派单失败/超时、余额不足、预算熔断、售后工单（含超 24 小时未回复）、退款申请、代理审核与备份异常将实时推送。
                    <template v-if="notifyStatus?.enabled">当前渠道：<strong>{{ notifyStatus.channels.join(' + ') }}</strong></template>
                    <template v-else>尚未配置：用 <code>@BotFather</code> 创建机器人后运行 <code>npm run telegram:setup</code> 获取 chat_id，再设置 <code>NOTIFY_TELEGRAM_BOT_TOKEN</code> 与 <code>NOTIFY_TELEGRAM_CHAT_ID</code>。</template>
                  </p>
                  <p class="tabular">
                    每日经营日报：
                    <strong v-if="notifyStatus?.dailyReportHour != null">每天 {{ notifyStatus.dailyReportHour }}:00（UTC{{ (notifyStatus.reportTzOffset ?? 8) >= 0 ? '+' : '' }}{{ notifyStatus.reportTzOffset ?? 8 }}）推送前一日数据</strong>
                    <template v-else>已关闭（NOTIFY_DAILY_REPORT_HOUR=off）</template>
                  </p>
                  <p v-if="notifyStatus?.lastError" style="color: var(--danger-ink)">最近一次发送失败：{{ notifyStatus.lastError }}</p>
                  <p v-else-if="notifyStatus?.lastSuccessAt" class="tabular">最近一次成功推送：{{ date(new Date(notifyStatus.lastSuccessAt).toISOString()) }}</p>
                </div>
                <div class="inline-btns">
                  <button type="button" class="app-btn secondary sm" :disabled="busy || !notifyStatus?.enabled" @click="sendNotifyTest">
                    发送测试消息
                  </button>
                  <button type="button" class="app-btn secondary sm" :disabled="busy || !notifyStatus?.enabled" @click="sendTodayReport">
                    推送今日快报
                  </button>
                </div>
              </div>
            </div>
          </section>

          <!-- 4. Products & SKU Pricing -->
          <template v-else-if="active === '商品与定价'">
          <section class="app-panel prod-toolbar-panel">
            <div class="panel-split-head">
              <div>
                <h2 style="margin: 0 0 4px; font-size: 16px">商品发布与自营库存管理</h2>
                <p style="margin: 0; font-size: 12.5px; color: var(--muted)">
                  当前共 <strong>{{ products.length }}</strong> 款商品（自营 <strong>{{ manualProductCount }}</strong> 款 · 本地可用卡密 <strong>{{ totalCdkAvailable }}</strong> 条）。支持发布多规格 AI 订阅、配置买家充值资料表单及本地卡密自动秒发。
                </p>
              </div>
              <div class="inline-btns">
                <button type="button" class="app-btn secondary sm" :disabled="!products.length" @click="openCdkPool()">
                  <KeyRound :size="14" />管理卡密库存池
                </button>
                <button type="button" class="app-btn sm" @click="openCreateProduct('chatgpt')">
                  <Plus :size="14" />发布新商品
                </button>
              </div>
            </div>
          </section>

          <section class="app-panel pricing-panel">
            <div class="panel-split-head">
              <div>
                <h2>批量定价规则</h2>
                <p>按「经销成本 × (1 + 加价比例)」与「成本 + 最低利润」取较高者，再向上取整。零售价与代理价永远不会低于成本，代理价不会高于零售价。</p>
              </div>
              <span v-if="pricingRule.saved" class="app-badge positive">已保存规则</span>
            </div>

            <div class="pricing-grid">
              <label>
                <span>零售加价比例 (%)</span>
                <NInputNumber v-model:value="pricingRule.retailMarkupPercent" :min="0" :max="500" :precision="1" />
              </label>
              <label>
                <span>零售最低利润 (元)</span>
                <NInputNumber v-model:value="pricingRule.retailMinProfitYuan" :min="0" :precision="2" />
              </label>
              <label>
                <span>代理加价比例 (%)</span>
                <NInputNumber v-model:value="pricingRule.agentMarkupPercent" :min="0" :max="500" :precision="1" />
              </label>
              <label>
                <span>代理最低利润 (元)</span>
                <NInputNumber v-model:value="pricingRule.agentMinProfitYuan" :min="0" :precision="2" />
              </label>
            </div>

            <div class="pricing-options">
              <div class="pricing-option">
                <span>取整方式</span>
                <div class="sw-segmented">
                  <button type="button" :class="{ active: pricingRule.rounding === 'yuan' }" @click="pricingRule.rounding = 'yuan'">整元</button>
                  <button type="button" :class="{ active: pricingRule.rounding === 'ninety' }" @click="pricingRule.rounding = 'ninety'">x.90</button>
                  <button type="button" :class="{ active: pricingRule.rounding === 'none' }" @click="pricingRule.rounding = 'none'">到分</button>
                </div>
              </div>
              <div class="pricing-option">
                <span>应用范围</span>
                <div class="sw-segmented">
                  <button type="button" :class="{ active: pricingScope === 'unpriced' }" @click="pricingScope = 'unpriced'">仅未定价</button>
                  <button type="button" :class="{ active: pricingScope === 'inverted' }" @click="pricingScope = 'inverted'">仅成本倒挂</button>
                  <button type="button" :class="{ active: pricingScope === 'all' }" @click="pricingScope = 'all'">全部覆盖</button>
                </div>
              </div>
              <label class="switch-line pricing-switch">
                <span>定价完整的商品同时上架</span>
                <NSwitch v-model:value="pricingActivate" />
              </label>
              <label class="switch-line pricing-switch">
                <span>上游涨价时按规则自动重定价</span>
                <NSwitch v-model:value="pricingRule.autoRepriceInverted" />
              </label>
            </div>

            <div class="inline-btns">
              <button type="button" class="app-btn secondary sm" :disabled="busy" @click="previewPricing">预览变更</button>
              <button type="button" class="app-btn sm" :disabled="busy" @click="applyPricing">
                保存并应用规则{{ pricingPreview ? `（调整 ${pricingPreview.changed} 个规格）` : `（${pricingScope === 'all' ? '全部覆盖' : pricingScope === 'inverted' ? '仅成本倒挂' : '仅未定价'}）` }}
              </button>
            </div>

            <div v-if="pricingPreview" class="pricing-preview">
              <p class="tabular">
                预览：将调整 <strong>{{ pricingPreview.changed }}</strong> 个规格
                <template v-if="pricingPreview.activated.length">，上架 <strong>{{ pricingPreview.activated.length }}</strong> 款商品</template>
                <template v-if="pricingPreview.skipped.length">，跳过 {{ pricingPreview.skipped.length }} 个缺少成本的规格</template>
              </p>
              <div v-if="pricingPreview.changes.length" class="audit-scroll">
                <table class="clean-table tabular">
                  <thead>
                    <tr><th>商品 / 规格</th><th>经销成本</th><th>零售价</th><th>零售毛利</th><th>代理价</th></tr>
                  </thead>
                  <tbody>
                    <tr v-for="c in pricingPreview.changes.slice(0, 60)" :key="c.productId + c.sku">
                      <td>{{ c.productName }}<template v-if="c.sku && c.sku !== c.productName"> · {{ c.sku }}</template></td>
                      <td>¥{{ money(c.costCents) }}</td>
                      <td>
                        <span class="old-price">{{ c.oldPrice != null ? '¥' + money(c.oldPrice) : '待定' }}</span>
                        → <strong>{{ c.newPrice != null ? '¥' + money(c.newPrice) : '待定' }}</strong>
                      </td>
                      <td>{{ marginText(c.newPrice, c.costCents) }}</td>
                      <td>
                        <span class="old-price">{{ c.oldAgentPrice != null ? '¥' + money(c.oldAgentPrice) : '待定' }}</span>
                        → <strong>{{ c.newAgentPrice != null ? '¥' + money(c.newAgentPrice) : '待定' }}</strong>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </section>

          <section class="prod-admin-grid">
            <article v-for="p in products" :key="p.id" class="app-panel prod-admin-card">
              <div class="prod-admin-head">
                <img :src="p.logo" :alt="p.name" referrerpolicy="no-referrer" />
                <div style="flex: 1">
                  <h3>{{ p.name }}</h3>
                  <small class="tabular">
                    <template v-if="p.source === 'manual'">
                      自营 #{{ p.upstreamProductId || p.id }} · {{ p.category }} · {{ p.fulfillmentMode === 'cdk' ? '卡密自动秒发' : '人工代充交付' }}
                    </template>
                    <template v-else>
                      编号 #{{ p.upstreamProductId || '—' }} · {{ p.category }} · 状态 {{ p.upstreamStatus }}
                    </template>
                  </small>
                </div>
                <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap">
                  <span v-if="p.source === 'manual'" class="app-badge info">
                    {{ p.fulfillmentMode === 'cdk' ? '自营 · 卡密池' : '自营 · 人工' }}
                  </span>
                  <span v-if="p.externalShopUrl || p.packages.some(k => k.externalShopUrl)" class="app-badge info">
                    16688 专属链接
                  </span>
                  <span
                    class="app-badge"
                    :class="{
                      positive: p.active && !p.listingOnly && p.upstreamStatus === 'on_sale',
                      warn: p.active && !p.listingOnly && p.upstreamStatus !== 'on_sale',
                    }"
                  >
                    {{
                      !p.active
                        ? '已隐藏'
                        : p.listingOnly
                          ? '仅浏览'
                          : p.upstreamStatus === 'on_sale'
                            ? '在售'
                            : `暂停 (${p.upstreamStatus})`
                    }}
                  </span>
                </div>
              </div>

              <div class="sku-table">
                <div v-for="k in p.packages" :key="k.id" class="sku-admin-row tabular">
                  <span class="sku-name">
                    {{ k.name }}
                    <small v-if="p.source === 'manual' && p.fulfillmentMode === 'cdk'">
                      (卡密库存 {{ k.cdkPoolAvailable ?? 0 }} · 已发 {{ k.cdkPoolUsed ?? 0 }})
                    </small>
                    <small v-else-if="p.source === 'manual'">
                      (库存 {{ k.stock }}<template v-if="(k.cdkPoolAvailable ?? 0) > 0"> · 备货卡密 {{ k.cdkPoolAvailable }}</template>)
                    </small>
                    <small v-else>
                      {{ p.upstreamStatus === 'on_sale' ? `(库存 ${k.stock})` : `(暂停 · 缓存 ${k.stock})` }}
                    </small>
                  </span>
                  <span>成本 ¥{{ money(k.dealerPriceCents) }}</span>
                  <span>零售 {{ k.price != null ? '¥' + money(k.price) : '待定' }}</span>
                  <span>代理 {{ k.agentPrice != null ? '¥' + money(k.agentPrice) : '待定' }}</span>
                </div>
              </div>

              <div style="display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; margin-top: 10px">
                <button type="button" class="app-btn secondary sm" @click="openCdkPool(p)">
                  <KeyRound :size="13" />管理卡密
                </button>
                <button type="button" class="app-btn secondary sm" @click="openEditProduct(p)">
                  {{ p.source === 'manual' ? '编辑商品与规格' : '编辑定价与服务规则' }}
                </button>
                <button
                  v-if="p.source === 'manual' || (p.id === 'p-2001' && p.listingOnly)"
                  type="button"
                  class="app-btn danger-ghost sm"
                  :disabled="busy"
                  @click="deleteProduct(p)"
                >
                  <Trash2 :size="13" />删除
                </button>
              </div>
            </article>
          </section>
          </template>

          <!-- 5. Native Alipay, 16688 WeChat Channel & USDT Payments Reconciliation -->
          <section v-else-if="active === '收款核对'" class="stack-panels">
            <div class="app-panel">
              <div class="panel-split-head">
                <div>
                  <h2 style="margin: 0 0 4px; font-size: 16px">站内原生支付宝付款码（当面付 / 易支付直连）</h2>
                  <p style="margin: 0; font-size: 12.5px; color: var(--muted)">
                    手机支付宝扫一扫直接拉起输密码界面，回调验签或主动轮询到账后自动发卡。当前模式：<strong>{{ paymentsData?.alipay?.mode || 'disabled' }}</strong>
                  </p>
                </div>
                <span class="app-badge" :class="paymentsData?.alipay?.isLive ? 'positive' : paymentsData?.alipay?.enabled ? 'warn' : ''">
                  {{
                    paymentsData?.alipay?.mode === 'f2f'
                      ? '官方当面付 · 运行中'
                      : paymentsData?.alipay?.mode === 'epay'
                        ? '易支付网关 · 运行中'
                        : paymentsData?.alipay?.mode === 'mock'
                          ? '本地仿真模式'
                          : '待填密钥启用'
                  }}
                </span>
              </div>

              <div class="cny-guide-details" style="margin-top: 12px">
                <div style="display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap">
                  <span style="font-size: 12.5px">
                    异步通知回调地址：<code class="tabular">{{ paymentsData?.alipay?.webhookUrl || '/api/webhooks/alipay' }}</code>
                  </span>
                  <small style="color: var(--muted)">同时内置 15 秒主动查单轮询兜底，无需担心漏回调</small>
                </div>
                <p v-if="!paymentsData?.alipay?.isLive" style="margin: 8px 0 0; font-size: 12px; color: var(--muted); line-height: 1.6">
                  <strong>启用方式（二选一写入服务器环境变量重启即可）：</strong><br />
                  ① <strong>支付宝官方当面付</strong>（推荐，0.38%–0.6%）：设 <code>ALIPAY_MODE=f2f</code>，填入 <code>ALIPAY_APP_ID</code>、<code>ALIPAY_PRIVATE_KEY</code>、<code>ALIPAY_PUBLIC_KEY</code>；<br />
                  ② <strong>三方彩虹易支付网关</strong>（免执照 1%–3%）：设 <code>ALIPAY_MODE=epay</code>，填入 <code>EPAY_BASE_URL</code>、<code>EPAY_PID</code>、<code>EPAY_KEY</code>。
                </p>
              </div>

              <div v-if="paymentsData?.alipay?.invoices?.length" class="stack-rows" style="margin-top: 12px">
                <div v-for="inv in paymentsData.alipay.invoices.slice(0, 8)" :key="inv.id" class="transfer-row tabular">
                  <div>
                    <strong>订单 {{ inv.orderId }} · ¥{{ money(inv.amountCents) }}</strong>
                    <span class="app-badge" :class="{ positive: inv.status === 'paid' }" style="margin-left: 8px">{{ inv.status }}</span>
                    <div style="font-size: 12px; color: var(--muted); margin-top: 3px">
                      商户单号：{{ inv.outTradeNo }}<template v-if="inv.tradeNo"> · 通道流水：{{ inv.tradeNo }}</template>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div class="app-panel">
              <div class="panel-split-head">
                <div>
                  <h2 style="margin: 0 0 4px; font-size: 16px">微信 / 16688 弹框扫码通道（店铺对接）</h2>
                  <p style="margin: 0; font-size: 12.5px; color: var(--muted)">
                    在前台商品详情页与待付款收银区并列展示支付宝/微信购买入口。链接优先级：<strong>规格专属链接 &gt; 单商品专属链接 &gt; 全站默认 16688 店铺链接</strong>（代理独立分店自动隐藏）。
                  </p>
                </div>
                <span class="app-badge" :class="cnyChannel.effective ? 'positive' : cnyChannel.enabled ? 'warn' : ''">
                  {{ cnyChannel.effective ? '生效中 · 前台已展示' : cnyChannel.enabled ? '开关已开 · 待填链接' : '未启用 · 预留状态' }}
                </span>
              </div>

              <div class="cny-admin-form">
                <label class="switch-line">
                  <span>开启前台「支付宝 / 微信（前往 16688 店铺下单）」分流入口</span>
                  <NSwitch v-model:value="cnyChannel.enabled" />
                </label>

                <div class="cny-field-row">
                  <small>全站默认 16688 店铺链接（选填，未单独设置专属链接的商品默认跳转至此）</small>
                  <NInput
                    v-model:value="cnyChannel.shopUrl"
                    clearable
                    :placeholder="SHOP_URL_PLACEHOLDER"
                  />
                </div>

                <div class="cny-grid-2">
                  <div class="cny-field-row">
                    <small>前台支付方式标题</small>
                    <NInput v-model:value="cnyChannel.label" placeholder="支付宝 / 微信支付" maxlength="40" />
                  </div>
                  <div class="cny-field-row">
                    <small>收银区引导说明</small>
                    <NInput v-model:value="cnyChannel.hint" placeholder="前往 16688 认证店铺人民币下单，支持支付宝/微信自动发货" maxlength="120" />
                  </div>
                </div>

                <div class="cny-admin-actions">
                  <div class="inline-btns">
                    <button type="button" class="app-btn sm" :disabled="busy" @click="saveCnyChannel">
                      {{ busy ? '保存中…' : '保存 16688 通道配置' }}
                    </button>
                    <button type="button" class="app-btn secondary sm" @click="active = '商品与定价'">
                      配置单商品专属链接（已配 {{ cnyChannel.linkedProductCount }} 款）<ArrowRight :size="12" />
                    </button>
                  </div>
                  <small v-if="cnyChannel.updatedAt" class="tabular" style="color: var(--muted)">
                    最近更新：{{ date(cnyChannel.updatedAt) }}
                  </small>
                </div>
              </div>
            </div>

            <div class="app-panel">
              <h2 style="margin: 0 0 6px; font-size: 16px">链上转账待核对队列</h2>
              <p style="margin: 0 0 14px; font-size: 12.5px; color: var(--muted)">收款模式：{{ paymentsData?.mode }} · 当前参考汇率：{{ paymentsData?.rate || '—' }}</p>
              <p v-if="!paymentsData?.transfers?.length" class="empty-tip">暂无链上转账记录。</p>
              <div v-else class="stack-rows">
                <div v-for="t in paymentsData.transfers" :key="t.key" class="transfer-row">
                  <div class="tabular" style="min-width: 0; flex: 1">
                    <strong>{{ t.network.toUpperCase() }} · {{ t.amount }} {{ t.asset || 'USDT' }}</strong>
                    <span class="app-badge" :class="{ warn: ['unmatched', 'late', 'duplicate'].includes(t.status), positive: t.status === 'matched' || t.status === 'resolved' }" style="margin-left: 8px">{{ t.status }}</span>
                    <span v-if="t.status === 'unmatched' && t.suggestedOrderId" class="app-badge info" style="margin-left: 6px">智能匹配：{{ t.suggestedOrderId }}</span>
                    <div style="font-size: 12px; color: var(--muted); margin-top: 4px; word-break: break-all">
                      Tx: {{ t.txHash }} · 关联单号: {{ t.orderId || t.suggestedOrderId || '未关联' }}
                      <span v-if="t.note"> · {{ t.note }}</span>
                    </div>
                  </div>
                  <div v-if="['unmatched', 'late', 'duplicate'].includes(t.status)" class="resolve-controls" style="display: flex; flex-wrap: wrap; gap: 8px; align-items: center">
                    <NSelect
                      v-if="t.status !== 'duplicate'"
                      v-model:value="transferBindOrder[t.key]"
                      filterable
                      tag
                      clearable
                      placeholder="点选待付订单或粘贴 XB 单号"
                      :options="unpaidOrderOptions"
                      style="width: 310px"
                    />
                    <NInput v-model:value="transferResolveNote[t.key]" placeholder="核对说明" style="width: 210px" />
                    <button v-if="t.status !== 'duplicate'" type="button" class="app-btn sm" :disabled="busy || !transferBindOrder[t.key]" @click="resolveTransfer(t.key, 'bind')">绑定入账</button>
                    <button type="button" class="app-btn secondary sm" :disabled="busy" @click="resolveTransfer(t.key, 'ignore')">标记已线下处理</button>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <!-- 6. Agents -->
          <section v-else-if="active === '代理管理'" class="app-panel">
            <div class="panel-split-head" style="margin-bottom: 12px">
              <div>
                <h2 style="margin: 0 0 4px; font-size: 16px">一级代理申请与资格管理（开通费 5 USDT）</h2>
                <p>用户注册登录前台后访问 <code>/agent</code> 提交申请并支付 <strong>5 USDT</strong> 开通费，链上到账将<strong>自动秒开一级代理</strong>；管理员也可在此直接手动审核通过或停用。</p>
              </div>
              <RouterLink to="/agent" class="app-btn secondary sm">查看前台申请页 <ArrowUpRight :size="12" /></RouterLink>
            </div>
            <div v-if="!agents.length" class="empty-tip" style="line-height: 1.7">
              暂无代理申请记录。<br />
              <strong>开通流程：</strong>打开浏览器无痕窗口访问 <code>/login</code> 注册一个测试账号 → 进入 <code>/agent</code> 提交代理申请（生成 <strong>5 USDT</strong> 开通订单）→ 链上支付 5 USDT 自动秒开，或回到本页点击「通过 / 启用」免付一键开通。
            </div>
            <div v-else class="stack-rows">
              <div v-for="a in agents" :key="a.id" class="transfer-row">
                <div>
                  <strong>{{ a.name }}</strong> <small>({{ a.email }})</small>
                  <span class="app-badge" :class="{ positive: a.agent_status === 'approved', warn: a.agent_status === 'pending' }" style="margin-left: 8px">{{ a.agent_status }}</span>
                  <span
                    class="app-badge tabular"
                    :class="{ positive: a.feePaid, warn: !a.feePaid }"
                    style="margin-left: 6px"
                  >
                    {{ a.feePaid ? `已付 ${a.feeUsdt ?? 5} USDT` : `待付 ${a.feeUsdt ?? 5} USDT` }}
                  </span>
                  <small v-if="a.feeOrderId" class="tabular" style="margin-left: 6px; color: var(--muted)">单号 {{ a.feeOrderId }}</small>
                  <p style="margin: 4px 0 0; font-size: 12.5px; color: var(--muted)">说明：{{ a.reason || '体验代理' }}</p>
                </div>
                <div class="inline-btns">
                  <button
                    v-if="!a.feePaid && unmatchedTransfersCount > 0"
                    type="button"
                    class="app-btn sm"
                    @click="jumpToReconcileOrder(a.feeOrderId)"
                  >
                    <Wallet :size="13" />去收款核对绑定 ({{ unmatchedTransfersCount }})
                  </button>
                  <button v-if="a.agent_status !== 'approved'" type="button" class="app-btn sm" :disabled="busy" @click="reviewAgent(a.id, 'approved')">通过 / 启用</button>
                  <button v-if="a.agent_status === 'approved'" type="button" class="app-btn secondary sm" :disabled="busy" @click="reviewAgent(a.id, 'disabled')">停用</button>
                  <button v-if="a.agent_status === 'pending'" type="button" class="app-btn secondary sm" :disabled="busy" @click="reviewAgent(a.id, 'rejected')">驳回</button>
                </div>
              </div>
            </div>
          </section>

          <!-- 7. Sub-shops & Earnings Settlement -->
          <section v-else-if="active === '分店管理'" class="stack-panels">
            <div class="app-panel">
              <div class="panel-split-head" style="margin-bottom: 12px">
                <div>
                  <h2 style="margin: 0 0 4px; font-size: 16px">代理分店审核、收益核算与结算登记</h2>
                  <p>已通过的一级代理在 <code>/agent/shop</code> 提交开店申请，在此核准营业后即可通过 <code>/s/分店标识</code> 独立售卖并自动核算差价收益。</p>
                </div>
                <RouterLink to="/help#agent-guide" class="app-btn secondary sm">分店完整教程 <ArrowUpRight :size="12" /></RouterLink>
              </div>
              <div v-if="!shopsList.length" class="empty-tip" style="line-height: 1.7">
                暂无分店申请。<br />
                <strong>开通流程：</strong>先在「代理管理」审核通过一级代理 → 代理登录前台访问 <code>/agent/shop</code> 填写店铺名称与标识（如 <code>/s/myshop</code>）提交 → 回到本页点击「核准营业」→ 代理在工作台勾选上架商品并设好分店售价即可对外营业。
              </div>
              <div v-else class="stack-rows">
                <div v-for="s in shopsList" :key="s.shop.id" class="refund-admin-card">
                  <div class="panel-split-head">
                    <div>
                      <strong>{{ s.shop.name }}</strong> <code style="font-size: 12px">/s/{{ s.shop.slug }}</code>
                      <span class="app-badge" style="margin-left: 8px">{{ s.shop.status }}</span>
                      <p class="tabular" style="margin: 4px 0 0; font-size: 12px; color: var(--muted)">
                        店主：{{ s.owner?.name }} ({{ s.owner?.email }}) · 待解冻 ¥{{ money(s.totals.pending) }} · 可提现 ¥{{ money(s.totals.ready) }}
                        <template v-if="s.totals.withdrawing"> · <strong style="color: var(--warn-ink)">提现待打款 ¥{{ money(s.totals.withdrawing) }}</strong></template>
                        · 已结算 ¥{{ money(s.totals.paid) }}
                      </p>
                      <p style="margin: 3px 0 0; font-size: 12px; color: var(--ink-2)">
                        提现账户：
                        <template v-if="s.shop.payout?.configured">
                          <span v-if="s.shop.payout.method === 'usdt'" class="tabular">
                            {{ s.shop.payout.usdtNetworkLabel }} · <code>{{ s.shop.payout.usdtAddress }}</code>
                            <button type="button" class="app-btn secondary sm" style="margin-left: 6px; min-height: 24px; padding: 0 8px; font-size: 11px" @click="copyAdminText(s.shop.payout.usdtAddress)">
                              {{ copiedCode === s.shop.payout.usdtAddress ? '已复制地址' : '复制地址' }}
                            </button>
                          </span>
                          <span v-else class="tabular">
                            支付宝 · <code>{{ s.shop.payout.alipayAccount }}</code> ({{ s.shop.payout.alipayName }})
                            <button type="button" class="app-btn secondary sm" style="margin-left: 6px; min-height: 24px; padding: 0 8px; font-size: 11px" @click="copyAdminText(s.shop.payout.alipayAccount)">
                              {{ copiedCode === s.shop.payout.alipayAccount ? '已复制账号' : '复制账号' }}
                            </button>
                          </span>
                        </template>
                        <span v-else style="color: var(--muted)">店主尚未绑定提现收款账户</span>
                      </p>
                      <p style="margin: 3px 0 0; font-size: 12px; color: var(--ink-2)">
                        分店客服：
                        <template v-if="s.shop.contacts?.telegram || s.shop.contacts?.wechat || s.shop.contacts?.qq || s.shop.contacts?.x">
                          <span v-if="s.shop.contacts.telegram" style="margin-right: 10px">TG {{ s.shop.contacts.telegram }}</span>
                          <span v-if="s.shop.contacts.wechat" style="margin-right: 10px">微信 {{ s.shop.contacts.wechat }}</span>
                          <span v-if="s.shop.contacts.qq" style="margin-right: 10px">QQ {{ s.shop.contacts.qq }}</span>
                          <span v-if="s.shop.contacts.x">X {{ s.shop.contacts.x }}</span>
                        </template>
                        <span v-else style="color: var(--muted)">店主尚未填写社交客服账号</span>
                      </p>
                    </div>
                    <div class="inline-btns">
                      <button v-if="s.shop.status !== 'approved'" type="button" class="app-btn sm" :disabled="busy" @click="reviewShop(s.shop.id, 'approved')">核准营业</button>
                      <button v-if="s.shop.status === 'approved'" type="button" class="app-btn secondary sm" :disabled="busy" @click="reviewShop(s.shop.id, 'suspended')">暂停营业</button>
                    </div>
                  </div>

                  <!-- Pending Withdrawal Requests (Primary Payout Workflow) -->
                  <div
                    v-for="w in (s.withdrawals || []).filter((x: any) => x.status === 'pending')"
                    :key="w.id"
                    class="sub-action-bar"
                    style="border-color: var(--positive-border); background: color-mix(in srgb, var(--positive-bg) 42%, var(--card))"
                  >
                    <div class="tabular" style="font-size: 12.5px; line-height: 1.6">
                      <div>
                        <span class="app-badge warn" style="margin-right: 6px">待打款提现</span>
                        <strong>{{ w.id }}</strong> · 应付 <strong>¥{{ money(w.netAmount) }}</strong>
                        <strong v-if="w.estimatedUsdt" style="color: var(--accent)">（≈ {{ w.estimatedUsdt }} USDT）</strong>
                        · 含 {{ w.itemCount }} 笔订单
                      </div>
                      <div style="color: var(--ink-2)">
                        收款：{{ w.method === 'usdt' ? w.networkLabel : '支付宝' }} · <code>{{ w.account }}</code>{{ w.accountName ? ` (${w.accountName})` : '' }}
                        <button type="button" class="app-btn secondary sm" style="margin-left: 6px; min-height: 24px; padding: 0 8px; font-size: 11px" @click="copyAdminText(w.account)">
                          {{ copiedCode === w.account ? '已复制收款号' : '复制收款号' }}
                        </button>
                        <button v-if="w.estimatedUsdt" type="button" class="app-btn secondary sm" style="margin-left: 6px; min-height: 24px; padding: 0 8px; font-size: 11px" @click="copyAdminText(w.estimatedUsdt)">
                          {{ copiedCode === w.estimatedUsdt ? '已复制U数' : '复制 ' + w.estimatedUsdt }}
                        </button>
                      </div>
                      <div v-if="w.note" style="color: var(--muted)">店主备注：{{ w.note }}</div>
                    </div>
                    <div v-if="shopWithdrawDraft[w.id]" class="resolve-controls">
                      <input v-model="shopWithdrawDraft[w.id].reference" type="text" style="width: 190px; min-height: 32px" placeholder="填入 TxHash 或转账流水号 *" />
                      <input v-model="shopWithdrawDraft[w.id].note" type="text" style="width: 150px; min-height: 32px" placeholder="打款备注 / 驳回原因" />
                      <button type="button" class="app-btn sm" :disabled="busy" @click="reviewShopWithdrawal(s.shop.id, w.id, 'paid')">确认已打款</button>
                      <button type="button" class="app-btn secondary sm" :disabled="busy" @click="reviewShopWithdrawal(s.shop.id, w.id, 'rejected')">驳回退回</button>
                    </div>
                  </div>

                  <!-- Processed Withdrawal History (Collapsible) -->
                  <details v-if="(s.withdrawals || []).some((x: any) => x.status !== 'pending')" style="margin-top: 8px; font-size: 12px">
                    <summary style="cursor: pointer; color: var(--muted)">
                      查看历史提现记录（{{ (s.withdrawals || []).filter((x: any) => x.status !== 'pending').length }} 笔）
                    </summary>
                    <div style="margin-top: 6px; display: flex; flex-direction: column; gap: 6px">
                      <div v-for="hw in (s.withdrawals || []).filter((x: any) => x.status !== 'pending').slice(0, 15)" :key="hw.id" class="sub-action-bar tabular">
                        <span>
                          <strong>{{ hw.id }}</strong> · ¥{{ money(hw.netAmount) }}{{ hw.estimatedUsdt ? ` (≈ ${hw.estimatedUsdt} U)` : '' }}
                          · {{ hw.status === 'paid' ? `已打款（凭据：${hw.payoutReference}）` : `已驳回（${hw.reviewNote}）` }}
                        </span>
                        <span style="color: var(--muted)">{{ date(hw.updatedAt) }}</span>
                      </div>
                    </div>
                  </details>

                  <!-- Per-order Manual Early Settlement / Adjustment Fallback -->
                  <details v-if="(s.orders || []).some((x: any) => x.canSettle || x.canPayout)" style="margin-top: 8px; font-size: 12px">
                    <summary style="cursor: pointer; color: var(--muted)">
                      按单手动提前核算 / 单独调账兜底（{{ (s.orders || []).filter((x: any) => x.canSettle || x.canPayout).length }} 笔；常规满 24h 会自动解冻）
                    </summary>
                    <div style="margin-top: 6px; display: flex; flex-direction: column; gap: 6px">
                      <div v-for="so in (s.orders || []).filter((x: any) => x.canSettle || x.canPayout)" :key="so.id" class="sub-action-bar">
                        <span class="tabular" style="font-size: 12px">
                          订单 <strong>{{ so.id }}</strong> · 剩余毛利 ¥{{ money(so.earningRemaining) }}（{{ so.settlementHint }}）
                        </span>
                        <div v-if="so.canSettle && shopSettleDraft[so.id]" class="resolve-controls">
                          <input v-model="shopSettleDraft[so.id].feeYuan" type="number" step="0.01" style="width: 90px; min-height: 32px" placeholder="手续费(元)" />
                          <input v-model="shopSettleDraft[so.id].deductionYuan" type="number" step="0.01" style="width: 90px; min-height: 32px" placeholder="扣减(元)" />
                          <input v-model="shopSettleDraft[so.id].note" type="text" style="width: 160px; min-height: 32px" placeholder="核算说明" />
                          <button type="button" class="app-btn sm" :disabled="busy" @click="settleShopOrder(s.shop.id, so.id, 'settlement')">提前核算</button>
                        </div>
                        <div v-else-if="so.canPayout && shopSettleDraft[so.id]" class="resolve-controls">
                          <input v-model="shopSettleDraft[so.id].note" type="text" style="width: 180px; min-height: 32px" placeholder="结算打款凭据说明" />
                          <button type="button" class="app-btn sm" :disabled="busy" @click="settleShopOrder(s.shop.id, so.id, 'payout')">单笔登记已打款</button>
                        </div>
                      </div>
                    </div>
                  </details>

                  <!-- Recovery Adjustments -->
                  <div v-for="adj in (s.ledger || []).filter((l: any) => l.kind === 'refund_adjustment' && l.canRecover)" :key="adj.id" class="sub-action-bar">
                    <span class="tabular" style="font-size: 12px; color: var(--warn-ink)">
                      待追回已结算冲减：订单 {{ adj.order_id }} · ¥{{ money(-adj.amount) }}
                    </span>
                    <div class="resolve-controls">
                      <input v-model="shopRecoveryDraft[adj.refundId]" type="text" style="width: 160px; min-height: 32px" placeholder="返还凭据号" />
                      <button type="button" class="app-btn secondary sm" :disabled="busy" @click="recoverShopAdjustment(s.shop.id, adj.refundId)">登记追回凭据</button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <!-- 8. Support Tickets -->
          <section v-else-if="active === '售后工单'" class="app-panel">
            <h2 style="margin: 0 0 12px; font-size: 16px">待处理订单售后工单 ({{ openTickets.length }})</h2>
            <p v-if="!openTickets.length" class="empty-tip">当前没有未回复的售后工单。</p>
            <div v-else class="stack-rows">
              <div v-for="t in openTickets" :key="t.id" class="transfer-row">
                <div>
                  <strong>{{ t.order.snapshot.name }} · {{ t.order.id }}</strong>
                  <p style="margin: 4px 0 0; font-size: 13px">{{ t.message }}</p>
                </div>
                <button type="button" class="app-btn sm" @click="openOrder(t.order)">打开订单回复</button>
              </div>
            </div>
          </section>

          <!-- 9. Refunds & Finance (Simulator + Live Manual On-Chain USDT Receipt Verification) -->
          <section v-else-if="active === '退款对账'" class="stack-panels">
            <div v-if="finance" class="kpi-grid">
              <article class="app-panel kpi-card">
                <span>累计收款</span>
                <strong class="tabular">¥{{ money(finance.received) }}</strong>
                <small class="tabular">{{ finance.paymentCount }} 笔</small>
              </article>
              <article class="app-panel kpi-card">
                <span>累计已退</span>
                <strong class="tabular">¥{{ money(finance.refunded) }}</strong>
                <small class="tabular">{{ finance.refundCount }} 笔</small>
              </article>
              <article class="app-panel kpi-card">
                <span>净收款</span>
                <strong class="tabular">¥{{ money(finance.netReceived) }}</strong>
                <small>扣除已执行退款</small>
              </article>
              <article class="app-panel kpi-card">
                <span>待处理退款</span>
                <strong class="tabular">{{ finance.pending }}</strong>
                <small>待审核或待核验链上凭据</small>
              </article>
            </div>

            <div class="app-panel">
              <h2 style="margin: 0 0 12px; font-size: 16px">退款申请审核与链上核验</h2>
              <p v-if="!refundsData.items.length" class="empty-tip">暂无退款申请。</p>
              <div v-else class="stack-rows">
                <div v-for="r in refundsData.items" :key="r.id" class="refund-admin-card">
                  <div class="panel-split-head">
                    <div>
                      <strong class="tabular">订单 {{ r.orderId }} · 申请 ¥{{ money(r.requestedAmount) }}</strong>
                      <span v-if="r.amount != null" class="tabular" style="font-size: 12.5px">（核准 ¥{{ money(r.amount) }}）</span>
                      <span class="app-badge" style="margin-left: 8px">{{ r.status }}</span>
                      <span v-if="r.paymentChannel" class="app-badge info" style="margin-left: 6px">{{ r.paymentChannel }}</span>
                      <p style="margin: 4px 0 0; font-size: 12.5px; color: var(--muted)">原因：{{ r.reason }}</p>
                      <p v-if="r.blockReason" style="margin: 4px 0 0; font-size: 12px; color: var(--warn-ink)">拦截提示：{{ r.blockReason }}</p>
                    </div>
                  </div>

                  <!-- Step 1: Review Requested Refund -->
                  <div v-if="r.status === 'requested' && refundReviewDraft[r.id]" class="resolve-controls" style="margin-top: 10px">
                    <input v-model="refundReviewDraft[r.id].amountYuan" type="number" step="0.01" style="width: 105px; min-height: 34px" placeholder="核准元" />
                    <input v-if="r.agentAvailable > 0" v-model="refundReviewDraft[r.id].agentDeductionYuan" type="number" step="0.01" style="width: 110px; min-height: 34px" placeholder="冲减代理元" />
                    <select v-model="refundReviewDraft[r.id].deliveryAction" style="width: 130px; min-height: 34px">
                      <option value="stop">停止后续交付</option>
                      <option value="continue">继续原交付</option>
                    </select>
                    <input v-model="refundReviewDraft[r.id].note" type="text" style="width: 180px; min-height: 34px" placeholder="审核说明" />
                    <button type="button" class="app-btn sm" :disabled="busy || !r.canReview" @click="reviewRefund(r, 'approved')">核准通过</button>
                    <button type="button" class="app-btn secondary sm" :disabled="busy" @click="reviewRefund(r, 'rejected')">驳回</button>
                  </div>

                  <!-- Step 2A: Simulator Execution (Local Test Mode) -->
                  <div v-if="r.status === 'approved' && session.testMode && (!r.paymentChannel?.startsWith('usdt:') || !r.manualReceiptEnabled) && refundReviewDraft[r.id]" class="sub-action-bar">
                    <span style="font-size: 12px; color: var(--muted)">本地模拟付款订单：登记模拟退款流水号</span>
                    <div class="resolve-controls">
                      <input v-model="refundReviewDraft[r.id].simRef" type="text" style="width: 180px; min-height: 34px" placeholder="模拟退款流水号" />
                      <button type="button" class="app-btn sm" :disabled="busy || !r.canExecute" @click="executeSimRefund(r)">执行模拟退款登记</button>
                    </div>
                  </div>

                  <!-- Step 2B: Live On-Chain USDT Manual Refund Plan & TxHash Receipt Verification -->
                  <div v-if="r.status === 'approved' && r.paymentChannel?.startsWith('usdt:') && refundReviewDraft[r.id]" class="sub-action-bar" style="flex-direction: column; align-items: stretch">
                    <template v-if="!r.manualPayout">
                      <strong style="font-size: 12.5px">第 1 步：锁定人工链上 USDT 退币计划（系统不保存钱包私钥，仅只读核验链上回执）</strong>
                      <span v-if="r.originalPayerAddress" style="font-size: 11.5px; color: var(--muted); margin-top: 2px">
                        已默认回填链上原付款地址（可修改；若客户经交易所热钱包提币，请先核实其本人收款地址）
                      </span>
                      <div class="resolve-controls" style="margin-top: 6px">
                        <input v-model="refundReviewDraft[r.id].manualAddress" type="text" style="flex: 1; min-width: 220px; min-height: 34px" placeholder="客户确认的原网络收款地址 (0x... 或 T...)" />
                        <input v-model="refundReviewDraft[r.id].manualConfirm" type="text" style="width: 210px; min-height: 34px" placeholder="地址核验记录说明" />
                        <button type="button" class="app-btn sm" :disabled="busy || !r.canExecute" @click="planManualUsdtRefund(r)">锁定退币计划</button>
                      </div>
                    </template>
                    <template v-else>
                      <div class="tabular" style="font-size: 12.5px">
                        <strong>第 2 步：请用自控钱包向 <code>{{ r.manualPayout.address }}</code>（{{ r.manualPayout.network.toUpperCase() }}）精确转出 <code>{{ formatMicroUsdt(r.manualPayout.amountMicro) }} USDT</code>，确认区块后填入交易哈希核验：</strong>
                      </div>
                      <div class="resolve-controls" style="margin-top: 6px">
                        <input v-model="refundReviewDraft[r.id].manualTxHash" type="text" style="flex: 1; min-width: 260px; min-height: 34px" placeholder="链上交易哈希 TxHash (0x... 或 64 位 hex)" />
                        <button type="button" class="app-btn sm" :disabled="busy || !r.manualReceiptEnabled" @click="verifyManualUsdtRefund(r)">
                          {{ r.manualReceiptEnabled ? '只读核验链上转账' : '需开启 MANUAL_REFUND_RECEIPTS_ENABLED' }}
                        </button>
                      </div>
                    </template>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <!-- 10. Security & Audit -->
          <section v-else class="stack-panels">
            <div class="app-panel">
              <h2 style="margin: 0 0 12px; font-size: 16px">业务操作审计日志（最近 100 条）</h2>
              <div class="audit-scroll">
                <table class="clean-table">
                  <thead><tr><th>时间</th><th>动作</th><th>目标对象</th><th>操作者</th></tr></thead>
                  <tbody>
                    <tr v-for="a in auditRows" :key="a.id">
                      <td class="tabular">{{ date(a.created_at) }}</td>
                      <td><code>{{ a.action }}</code></td>
                      <td class="tabular">{{ a.target }}</td>
                      <td>{{ a.actor }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <div class="app-panel">
              <h2 style="margin: 0 0 12px; font-size: 16px">Turnstile 安全挑战事件（模式：{{ securityData.mode }}）</h2>
              <div class="audit-scroll">
                <table class="clean-table">
                  <thead><tr><th>时间</th><th>结果</th><th>操作类型</th><th>账户</th></tr></thead>
                  <tbody>
                    <tr v-for="ev in securityData.events" :key="ev.id">
                      <td class="tabular">{{ date(ev.created_at) }}</td>
                      <td>{{ ev.kind }}</td>
                      <td>{{ ev.action }}</td>
                      <td>{{ ev.actor }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </template>
      </main>
    </div>

    <!-- Order Detail Drawer -->
    <NDrawer v-model:show="orderDrawer" :width="'min(520px, 100vw)'" placement="right">
      <NDrawerContent title="订单与上游履约详情" closable>
        <template v-if="selectedOrder">
          <div style="margin-bottom: 14px">
            <small class="tabular" style="color: var(--muted)">{{ selectedOrder.id }}</small>
            <h2 style="margin: 4px 0 6px; font-size: 18px">{{ selectedOrder.snapshot.name }} · {{ selectedOrder.snapshot.packageName }}</h2>
            <NTag size="small" :bordered="false" :type="selectedOrder.progress.tone">{{ orderLabel(selectedOrder) }}</NTag>
          </div>

          <NDescriptions :column="1" label-placement="left" bordered size="small">
            <NDescriptionsItem label="联系邮箱">{{ selectedOrder.contact }}</NDescriptionsItem>
            <NDescriptionsItem label="选购数量">{{ selectedOrder.snapshot.quantity || 1 }} {{ selectedOrder.snapshot.unitName }}</NDescriptionsItem>
            <NDescriptionsItem label="实收金额">¥{{ money(selectedOrder.amount) }}（{{ selectedOrder.snapshot.priceType }}）</NDescriptionsItem>
            <NDescriptionsItem label="付款状态">{{ paymentLabel(selectedOrder.payment) }} · {{ selectedOrder.paymentChannel || '—' }}</NDescriptionsItem>
            <NDescriptionsItem label="客户备注">{{ selectedOrder.note || '无' }}</NDescriptionsItem>
          </NDescriptions>

          <!-- Admall Upstream Panel -->
          <div v-if="selectedOrder.supplier" class="drawer-box">
            <div class="panel-split-head">
              <strong>上游供货状态：{{ selectedOrder.supplier.label }}</strong>
              <span class="app-badge tabular">{{ selectedOrder.supplier.state }}</span>
            </div>
            <div class="sup-kv tabular">
              <div>下游幂等单号：<code>{{ selectedOrder.supplier.outOrderSn }}</code></div>
              <div v-if="selectedOrder.supplier.groupOrderSn">上游总单号：<code>{{ selectedOrder.supplier.groupOrderSn }}</code>（扣款 {{ selectedOrder.supplier.payPrice }}）</div>
              <div v-if="selectedOrder.supplier.verifyCode">核销/兑换码：<code>{{ selectedOrder.supplier.verifyCode }}</code></div>
              <div v-if="selectedOrder.supplier.deliverySummary">交付备注：{{ selectedOrder.supplier.deliverySummary }}</div>
              <div v-if="selectedOrder.supplier.lastError" style="color: var(--danger-ink)">异常原因：{{ selectedOrder.supplier.lastError }}</div>
            </div>
            <div v-if="selectedOrder.payment === 'paid'" class="inline-btns" style="margin-top: 10px">
              <button
                v-if="['pending', 'failed', 'blocked'].includes(selectedOrder.supplier.state)"
                type="button"
                class="app-btn sm"
                :disabled="busy"
                @click="supplierOp('submit')"
              >
                立即向供货端派单
              </button>
              <button type="button" class="app-btn secondary sm" :disabled="busy" @click="supplierOp('poll')">
                同步渠道最新状态
              </button>
            </div>
          </div>

          <!-- Manual Fallback -->
          <div v-if="selectedOrder.payment === 'paid' && selectedOrder.fulfillment !== 'delivered'" class="drawer-box">
            <strong>人工兜底操作</strong>
            <div v-if="!selectedOrder.supplier || ['failed', 'blocked', 'pending', 'refunded', 'cancelled'].includes(selectedOrder.supplier.state)" style="margin-top: 8px; display: flex; flex-direction: column; gap: 8px">
              <p v-if="selectedOrder.supplier && ['refunded', 'cancelled'].includes(selectedOrder.supplier.state)" style="margin: 0; font-size: 12px; color: var(--muted)">
                供货端已退回/取消本单（上游余额已退回），您可在此填写兑换码直接人工补发，或为客户办理退款。
              </p>
              <textarea v-model="taskNote" rows="2" placeholder="填写对客户可见的交付结果（如兑换码/卡密）或需补充资料说明" />
              <div class="inline-btns">
                <button type="button" class="app-btn secondary sm" :disabled="busy" @click="orderTask('claim')">接手跟进</button>
                <button type="button" class="app-btn sm" :disabled="busy || !taskNote.trim()" @click="orderTask('complete')">人工确认交付</button>
                <button type="button" class="app-btn secondary sm" :disabled="busy || !taskNote.trim()" @click="orderTask('needs-info')">要求补充资料</button>
              </div>
            </div>
            <p v-else style="margin: 6px 0 0; font-size: 12px; color: var(--muted)">供货渠道正在自动处理中，请优先通过「同步渠道最新状态」更新。</p>
          </div>

          <!-- Tickets Reply -->
          <div v-for="t in selectedOrder.tickets" :key="t.id" class="drawer-box">
            <div class="panel-split-head">
              <strong>售后工单（{{ t.status === 'open' ? (t.reply ? '处理中 · 已回复' : '待回复') : '已结单' }}）</strong>
              <button
                v-if="t.status !== 'open'"
                type="button"
                class="app-btn secondary sm"
                :disabled="busy"
                @click="orderTask('reopen-ticket', t.id)"
              >
                重新打开
              </button>
            </div>
            <p style="margin: 6px 0; font-size: 13px; white-space: pre-line">{{ t.message }}</p>
            <div v-if="t.reply" style="margin: 6px 0; padding: 8px 10px; border-radius: 8px; background: var(--surface-alt, #f6f8fa); font-size: 12.5px; color: var(--accent); white-space: pre-line">
              <strong style="display: block; margin-bottom: 2px; color: var(--ink)">已发送回复：</strong>{{ t.reply }}
            </div>
            <div v-if="t.status === 'open'" style="display: flex; flex-direction: column; gap: 8px; margin-top: 8px">
              <textarea v-model="ticketReply" rows="2" placeholder="输入对客户可见的回复（可多次追加回复，确认解决后再点结单）…" />
              <div class="inline-btns">
                <button type="button" class="app-btn sm" :disabled="busy || !ticketReply.trim()" @click="orderTask('reply', t.id)">发送回复</button>
                <button type="button" class="app-btn secondary sm" :disabled="busy" @click="orderTask('close-ticket', t.id)">结单</button>
              </div>
            </div>
          </div>

          <p v-if="drawerError" class="app-error" role="alert">{{ drawerError }}</p>

          <h3 style="font-size: 14px; margin: 16px 0 10px">处理时间线</h3>
          <NTimeline>
            <NTimelineItem v-for="(ev, i) in selectedOrder.events" :key="i" :title="ev.title" :content="ev.body" :time="date(ev.created_at)" type="success" />
          </NTimeline>
        </template>
      </NDrawerContent>
    </NDrawer>

    <!-- Product Create / Edit Drawer -->
    <NDrawer v-model:show="prodDrawer" :width="'min(620px, 100vw)'" placement="right">
      <NDrawerContent :title="prodDrawerMode === 'create' ? '发布新商品' : isEditingManual ? '编辑自营商品与规格' : '商品规格定价与服务规则'" closable>
        <template v-if="editingProd">
          <div style="display: flex; flex-direction: column; gap: 12px">
            <!-- Quick AI Templates (Create Mode) -->
            <div v-if="prodDrawerMode === 'create'" class="drawer-box">
              <small style="display: block; margin-bottom: 6px; color: var(--muted)">快速套用 AI 订阅模板（可任意修改）</small>
              <div class="preset-chip-row">
                <button type="button" class="preset-chip" @click="applyProductPreset('chatgpt')">ChatGPT</button>
                <button type="button" class="preset-chip" @click="applyProductPreset('claude')">Claude</button>
                <button type="button" class="preset-chip" @click="applyProductPreset('gemini')">Gemini</button>
                <button type="button" class="preset-chip" @click="applyProductPreset('grok')">Grok</button>
                <button type="button" class="preset-chip" @click="applyProductPreset('blank')">空白自定义</button>
              </div>
            </div>

            <label class="switch-line">
              <span>在商城公开展示</span>
              <NSwitch v-model:value="editingProd.active" />
            </label>
            <label class="switch-line">
              <span>仅浏览模式（暂停下单）</span>
              <NSwitch v-model:value="editingProd.listingOnly" />
            </label>

            <div class="drawer-box" style="display: grid; grid-template-columns: 1fr 140px; gap: 10px">
              <div>
                <small style="display: block; margin-bottom: 4px">商城展示名称 *</small>
                <NInput v-model:value="editingProd.name" placeholder="如：ChatGPT Plus / Pro 官方会员直充" />
              </div>
              <div>
                <small style="display: block; margin-bottom: 4px">排序权重（小靠前）</small>
                <NInputNumber
                  :value="editingProd.displayOrder ?? null"
                  :min="-9999"
                  :max="99999"
                  :precision="0"
                  placeholder="自动热门"
                  clearable
                  @update:value="v => editingProd!.displayOrder = v == null ? null : Math.round(v)"
                />
              </div>
            </div>

            <!-- Manual-only Product Details -->
            <template v-if="isEditingManual">
              <div class="drawer-box" style="display: flex; flex-direction: column; gap: 10px">
                <strong>商品基础信息与交付模式</strong>
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px">
                  <div>
                    <small style="display: block; margin-bottom: 4px">商品分类 *</small>
                    <NInput v-model:value="editingProd.category" placeholder="输入或点选下方分类" />
                    <div class="preset-chip-row" style="margin-top: 6px">
                      <button
                        v-for="cat in existingCategoryOptions.slice(0, 6)"
                        :key="cat"
                        type="button"
                        class="preset-chip sm"
                        :class="{ active: editingProd.category === cat }"
                        @click="editingProd!.category = cat"
                      >
                        {{ cat }}
                      </button>
                    </div>
                  </div>
                  <div>
                    <small style="display: block; margin-bottom: 4px">品牌 / 服务商</small>
                    <NInput v-model:value="editingProd.provider" placeholder="如：OpenAI / Anthropic" />
                    <small style="display: block; margin: 8px 0 4px">计量单位 / 起购 / 限购</small>
                    <div style="display: grid; grid-template-columns: 64px 1fr 1fr; gap: 6px">
                      <NInput v-model:value="editingProd.unitName" placeholder="份" />
                      <NInputNumber v-model:value="editingProd.onceMinCount" :min="1" :max="99" :precision="0" placeholder="起购" />
                      <NInputNumber v-model:value="editingProd.onceMaxCount" :min="0" :max="99" :precision="0" placeholder="限购" />
                    </div>
                  </div>
                </div>

                <div>
                  <small style="display: block; margin-bottom: 4px">商品图标（点选内置或填 HTTPS 图片链接）</small>
                  <div class="logo-picker-row">
                    <button
                      v-for="item in BRAND_LOGO_PRESETS"
                      :key="item.value"
                      type="button"
                      class="logo-pick-btn"
                      :class="{ active: editingProd.logo === item.value }"
                      :title="item.label"
                      @click="editingProd!.logo = item.value"
                    >
                      <img :src="item.value" :alt="item.label" />
                      <span>{{ item.label.split(' ')[0] }}</span>
                    </button>
                  </div>
                  <NInput v-model:value="editingProd.logo" style="margin-top: 6px" placeholder="/brands/openai.svg 或 https://..." />
                </div>

                <div>
                  <small style="display: block; margin-bottom: 4px">商品副标题 / 卖点一句话</small>
                  <NInput v-model:value="editingProd.subtitle" placeholder="简短介绍交付方式与优势" />
                </div>

                <div>
                  <small style="display: block; margin-bottom: 4px">商品详情说明</small>
                  <NInput v-model:value="editingProd.description" type="textarea" :rows="3" placeholder="详细介绍商品权益、使用说明及注意事项…" />
                </div>

                <div>
                  <small style="display: block; margin-bottom: 6px">发货方式</small>
                  <div class="sw-segmented">
                    <button
                      type="button"
                      :class="{ active: editingProd.fulfillmentMode === 'cdk' }"
                      @click="editingProd!.fulfillmentMode = 'cdk'"
                    >
                      本地卡密自动秒发 (CDK)
                    </button>
                    <button
                      type="button"
                      :class="{ active: editingProd.fulfillmentMode !== 'cdk' }"
                      @click="editingProd!.fulfillmentMode = 'manual'"
                    >
                      人工代充 / 手动发货
                    </button>
                  </div>
                  <small style="display: block; margin-top: 4px; color: var(--muted)">
                    {{
                      editingProd.fulfillmentMode === 'cdk'
                        ? '可售库存自动同步本地卡密池剩余数量；买家付款后系统秒发卡密并发送发货邮件。'
                        : '可售库存按下方规格库存数控制；买家付款后订单进入后台待处理列表，处理完点「确认交付」。'
                    }}
                  </small>
                </div>
              </div>

              <!-- Dynamic Buyer Info Fields -->
              <div class="drawer-box">
                <div class="panel-split-head" style="margin-bottom: 8px">
                  <div>
                    <strong>买家下单需填写的充值资料</strong>
                    <small style="display: block; color: var(--muted)">如发卡密可保持关闭；如代充需收集邮箱或凭证可添加字段</small>
                  </div>
                  <NSwitch v-model:value="editingProd.needBuyerInfo" />
                </div>
                <template v-if="editingProd.needBuyerInfo">
                  <div class="preset-chip-row" style="margin-bottom: 8px">
                    <button type="button" class="preset-chip sm" @click="addBuyerField('email')">+ 账号邮箱</button>
                    <button type="button" class="preset-chip sm" @click="addBuyerField('session')">+ Session 凭证</button>
                    <button type="button" class="preset-chip sm" @click="addBuyerField('text')">+ 自定义字段</button>
                  </div>
                  <div v-if="!editingProd.buyerInfoConfig?.length" style="font-size: 12px; color: var(--muted)">
                    尚未添加资料字段，点击上方按钮添加。
                  </div>
                  <div v-for="(f, idx) in editingProd.buyerInfoConfig" :key="idx" class="buyer-field-row">
                    <NInput v-model:value="f.field_name" placeholder="字段名称（如：账号邮箱）" />
                    <NSelect
                      v-model:value="f.field_type"
                      :options="[
                        { label: '文本', value: 'text' },
                        { label: '邮箱', value: 'email' },
                        { label: '链接', value: 'link' },
                        { label: '数字', value: 'number' },
                      ]"
                    />
                    <NInput v-model:value="f.placeholder" placeholder="输入提示文案" />
                    <button type="button" class="app-btn danger-ghost sm" @click="removeBuyerField(idx)">删</button>
                  </div>
                </template>
              </div>
            </template>

            <div class="drawer-box">
              <div class="panel-split-head" style="margin-bottom: 6px">
                <strong>外部店铺跳转链接与同步售价（选填）</strong>
                <small style="color: var(--muted)">留空则走本站直接收款</small>
              </div>
              <div style="display: grid; grid-template-columns: 1fr 140px; gap: 10px">
                <div>
                  <small style="display: block; margin-bottom: 4px">商品专属跳转链接</small>
                  <NInput
                    :value="editingProd!.externalShopUrl ?? ''"
                    clearable
                    :placeholder="ITEM_URL_PLACEHOLDER"
                    @update:value="(v: string) => (editingProd!.externalShopUrl = v)"
                  />
                </div>
                <div>
                  <small style="display: block; margin-bottom: 4px">同步售价（元）</small>
                  <NInputNumber
                    :value="editingProd!.externalShopPrice == null ? null : editingProd!.externalShopPrice / 100"
                    :min="0.01"
                    :precision="2"
                    clearable
                    placeholder="店内标价"
                    @update:value="v => editingProd!.externalShopPrice = v == null ? null : Math.round(v * 100)"
                  />
                </div>
              </div>
            </div>

            <!-- Multi-SKU List -->
            <div class="panel-split-head" style="margin-top: 2px">
              <strong>商品规格与定价（共 {{ editingProd!.packages.length }} 个）</strong>
              <button v-if="isEditingManual" type="button" class="app-btn secondary sm" @click="addManualSku">
                <Plus :size="13" />添加规格
              </button>
            </div>

            <div v-for="(k, idx) in editingProd!.packages" :key="k.id || idx" class="drawer-box">
              <div class="panel-split-head">
                <template v-if="isEditingManual">
                  <NInput v-model:value="k.name" style="flex: 1; margin-right: 8px" placeholder="规格名称（如：Plus 月度会员）" />
                  <button
                    v-if="editingProd!.packages.length > 1"
                    type="button"
                    class="app-btn danger-ghost sm"
                    @click="removeManualSku(idx)"
                  >
                    <Trash2 :size="13" />
                  </button>
                </template>
                <template v-else>
                  <strong>{{ k.name }}</strong>
                  <small class="tabular" style="color: var(--accent)">进货底价 ¥{{ money(k.dealerPriceCents) }}</small>
                </template>
              </div>
              <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 10px">
                <div v-if="isEditingManual">
                  <small style="display: block; margin-bottom: 4px">进货成本价（元，可填 0）</small>
                  <NInputNumber
                    :value="(k.dealerPriceCents ?? 0) / 100"
                    :min="0"
                    :precision="2"
                    @update:value="v => k.dealerPriceCents = v == null ? 0 : Math.round(v * 100)"
                  />
                </div>
                <div v-if="isEditingManual">
                  <small style="display: block; margin-bottom: 4px">
                    {{ editingProd!.fulfillmentMode === 'cdk' ? '卡密池实时库存' : '可售库存数' }}
                  </small>
                  <NInputNumber
                    v-if="editingProd!.fulfillmentMode !== 'cdk'"
                    :value="k.stock ?? 0"
                    :min="0"
                    :max="999999"
                    :precision="0"
                    @update:value="v => k.stock = v == null ? 0 : Math.round(v)"
                  />
                  <div v-else class="cdk-stock-pill tabular">
                    当前可用 {{ k.cdkPoolAvailable ?? 0 }} 条（发布后点「管理卡密」导入）
                  </div>
                </div>
                <div>
                  <small style="display: block; margin-bottom: 4px">零售价（元）*</small>
                  <NInputNumber
                    :value="k.price == null ? null : k.price / 100"
                    :min="0.01"
                    :precision="2"
                    placeholder="待定"
                    @update:value="v => k.price = v == null ? null : Math.round(v * 100)"
                  />
                </div>
                <div>
                  <small style="display: block; margin-bottom: 4px">代理供货价（元，选填）</small>
                  <NInputNumber
                    :value="k.agentPrice == null ? null : k.agentPrice / 100"
                    :min="0.01"
                    :precision="2"
                    clearable
                    placeholder="待定"
                    @update:value="v => k.agentPrice = v == null ? null : Math.round(v * 100)"
                  />
                </div>
                <div>
                  <small style="display: block; margin-bottom: 4px">服务周期文案</small>
                  <NInput v-model:value="k.duration" placeholder="如：1 个月" />
                </div>
                <div>
                  <small style="display: block; margin-bottom: 4px">适用地区</small>
                  <NInput v-model:value="k.region" placeholder="如：全球通用" />
                </div>
                <div style="grid-column: 1 / -1; display: grid; grid-template-columns: 1fr 140px; gap: 10px">
                  <div>
                    <small style="display: block; margin-bottom: 4px">规格专属外部链接（选填）</small>
                    <NInput
                      :value="k.externalShopUrl ?? ''"
                      clearable
                      :placeholder="ITEM_URL_PLACEHOLDER"
                      @update:value="(v: string) => (k.externalShopUrl = v)"
                    />
                  </div>
                  <div>
                    <small style="display: block; margin-bottom: 4px">外部同步售价（元）</small>
                    <NInputNumber
                      :value="k.externalShopPrice == null ? null : k.externalShopPrice / 100"
                      :min="0.01"
                      :precision="2"
                      clearable
                      placeholder="同商品"
                      @update:value="v => k.externalShopPrice = v == null ? null : Math.round(v * 100)"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div v-if="editingProd!.salesPolicy" class="drawer-box">
              <strong>购买须知与质保文案</strong>
              <div style="display: flex; flex-direction: column; gap: 8px; margin-top: 8px">
                <NInput v-model:value="editingProd!.salesPolicy.accountRequirements" type="textarea" :rows="2" placeholder="账号与资料要求" />
                <NInput v-model:value="editingProd!.salesPolicy.warrantySummary" type="textarea" :rows="2" placeholder="售后与退换规则" />
                <NInput v-model:value="editingProd!.salesPolicy.deliverySla" placeholder="交付时效说明" />
              </div>
            </div>

            <p v-if="drawerError" class="app-error" role="alert">{{ drawerError }}</p>
            <button type="button" class="app-btn full-width" :disabled="busy" @click="saveProduct">
              {{ busy ? '正在保存…' : prodDrawerMode === 'create' ? '核验身份并发布商品' : '核验身份并保存商品配置' }}
            </button>
          </div>
        </template>
      </NDrawerContent>
    </NDrawer>

    <!-- Local CDK Inventory Pool Drawer -->
    <NDrawer v-model:show="cdkDrawer" :width="'min(620px, 100vw)'" placement="right">
      <NDrawerContent title="本地卡密库存池管理" closable>
        <div style="display: flex; flex-direction: column; gap: 12px">
          <div class="drawer-box" style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px">
            <div>
              <small style="display: block; margin-bottom: 4px">选择商品</small>
              <NSelect
                :value="cdkProductId"
                :options="products.map(p => ({ label: p.name, value: p.id }))"
                placeholder="请选择商品"
                @update:value="onCdkProductChange"
              />
            </div>
            <div>
              <small style="display: block; margin-bottom: 4px">选择规格 (SKU)</small>
              <NSelect
                :value="cdkSkuKey"
                :options="cdkSkuOptions"
                placeholder="请选择规格"
                @update:value="(v: string) => { cdkSkuKey = v; loadCdkPool() }"
              />
            </div>
          </div>

          <div class="drawer-box" style="display: flex; flex-direction: column; gap: 8px">
            <div class="panel-split-head">
              <strong>批量导入卡密（每行一条，自动去重）</strong>
              <small style="color: var(--muted)">单次最多 2000 条</small>
            </div>
            <NInput
              v-model:value="cdkCodesText"
              type="textarea"
              :rows="5"
              placeholder="一行粘贴一条卡密 / 兑换码 / 账号信息，例如：&#10;CDK-XXXX-YYYY-0001&#10;CDK-XXXX-YYYY-0002"
            />
            <div style="display: grid; grid-template-columns: 1fr auto; gap: 8px; align-items: center">
              <NInput v-model:value="cdkNote" placeholder="批次备注（选填，如：12月补货）" />
              <button
                type="button"
                class="app-btn sm"
                :disabled="busy || !cdkProductId || !cdkSkuKey || !cdkCodesText.trim()"
                @click="importCdks"
              >
                <Plus :size="13" />{{ busy ? '导入中…' : '核验身份并导入' }}
              </button>
            </div>
          </div>

          <p v-if="cdkError" class="app-error" role="alert">{{ cdkError }}</p>

          <div v-if="cdkSummary.length" class="drawer-box">
            <strong style="display: block; margin-bottom: 8px">库存汇总</strong>
            <div class="cdk-summary-grid tabular">
              <div v-for="s in cdkSummary" :key="s.productId + s.skuKey" class="cdk-summary-item">
                <span>{{ s.productName }} · {{ s.skuName }}</span>
                <span>可用 <strong style="color: var(--positive-ink)">{{ s.available }}</strong> / 已发 {{ s.used }}</span>
              </div>
            </div>
          </div>

          <div class="drawer-box">
            <div class="panel-split-head" style="margin-bottom: 8px">
              <strong>卡密明细（{{ cdkItems.length }} 条）</strong>
              <button type="button" class="app-btn secondary sm" :disabled="cdkLoading" @click="loadCdkPool">
                <RefreshCw :size="12" />刷新
              </button>
            </div>
            <p v-if="cdkLoading" style="font-size: 12.5px; color: var(--muted); margin: 0">正在加载…</p>
            <p v-else-if="!cdkItems.length" style="font-size: 12.5px; color: var(--muted); margin: 0">当前筛选条件下暂无卡密，可在上方批量粘贴导入。</p>
            <div v-else class="cdk-list">
              <div v-for="item in cdkItems" :key="item.id" class="cdk-row tabular">
                <div style="min-width: 0; flex: 1">
                  <div class="cdk-code-line">
                    <span class="app-badge" :class="item.status === 'available' ? 'positive' : ''">
                      {{ item.status === 'available' ? '可用' : '已发放' }}
                    </span>
                    <code class="cdk-code-val">{{ item.code }}</code>
                  </div>
                  <small style="color: var(--muted)">
                    {{ item.skuName }}
                    <template v-if="item.note"> · {{ item.note }}</template>
                    <template v-if="item.orderId"> · 订单 {{ item.orderId }}</template>
                    · {{ date(item.usedAt || item.createdAt) }}
                  </small>
                </div>
                <div style="display: flex; gap: 6px; align-items: center">
                  <button type="button" class="app-btn secondary sm" @click="copyAdminText(item.code)">
                    <Copy :size="12" />
                  </button>
                  <button
                    v-if="item.status === 'available'"
                    type="button"
                    class="app-btn danger-ghost sm"
                    :disabled="busy"
                    @click="removeCdkCode(item)"
                  >
                    <Trash2 :size="12" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </NDrawerContent>
    </NDrawer>
  </div>
</template>

<style scoped>
.admin-shell {
  min-height: 100dvh;
  display: grid;
  grid-template-columns: 248px minmax(0, 1fr);
  background: var(--bg);
}

.admin-sidebar {
  background: var(--card-subtle);
  border-right: 1px solid var(--border);
  padding: 14px 12px 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  position: sticky;
  top: 0;
  height: 100dvh;
}

.sidebar-workspace {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 11px;
  background: var(--card);
  border: 1px solid var(--border);
  box-shadow: var(--btn-shadow);
  transition: border-color 0.14s ease;
}
.sidebar-workspace:hover {
  border-color: var(--border-strong);
}
.ws-copy {
  min-width: 0;
  flex: 1;
}
.ws-copy strong {
  display: block;
  font-size: 14px;
  font-weight: 720;
  color: var(--ink);
  line-height: 1.2;
}
.ws-copy small {
  display: block;
  font-size: 11px;
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ws-chev {
  color: var(--muted);
  flex-shrink: 0;
}

.sidebar-quick {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.sidebar-search {
  display: flex;
  align-items: center;
  gap: 7px;
  height: 33px;
  padding: 0 8px 0 10px;
  border-radius: 8px;
  background: var(--card);
  border: 1px solid var(--border);
}
.sidebar-search:focus-within {
  border-color: var(--accent-border);
  box-shadow: 0 0 0 3px var(--focus-ring);
}
.sb-s-ico {
  color: var(--muted);
  flex-shrink: 0;
}
.sidebar-search input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: none;
  background: transparent;
  font-size: 12px;
  color: var(--ink);
}
.sidebar-search input::placeholder {
  color: var(--muted);
}
.sidebar-search kbd {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--surface);
  border: 1px solid var(--border);
  font-size: 10px;
  font-family: inherit;
  color: var(--muted);
}

.sidebar-inbox-btn {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 7.5px 10px;
  border-radius: 8px;
  color: var(--ink-2);
  font-size: 12.5px;
  font-weight: 560;
}
.sidebar-inbox-btn:hover {
  background: var(--surface);
  color: var(--ink);
}
.sidebar-inbox-btn.active {
  background: var(--card);
  color: var(--accent);
  font-weight: 660;
  box-shadow: var(--seg-active-shadow);
}
.sb-count {
  margin-left: auto;
  font-size: 11px;
  font-weight: 650;
  color: var(--muted);
}
.sb-count.has-todo {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--warn-bg);
  color: var(--warn-ink);
}

.sidebar-nav {
  display: flex;
  flex-direction: column;
  gap: 2px;
  overflow-y: auto;
  flex: 1;
  min-height: 0;
}
.sidebar-section-label {
  margin: 10px 10px 4px;
  font-size: 10.5px;
  font-weight: 680;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--muted);
}
.sidebar-nav button {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 7.5px 10px;
  border-radius: 8px;
  color: var(--ink-2);
  font-size: 12.5px;
  font-weight: 550;
  text-align: left;
  transition: background-color 0.14s ease, color 0.14s ease;
}
.sidebar-nav button:hover {
  background: var(--surface);
  color: var(--ink);
}
.sidebar-nav button.active {
  background: var(--card);
  border: 1px solid var(--border);
  box-shadow: var(--btn-shadow);
  color: var(--ink);
  font-weight: 660;
}
.sidebar-nav button.active svg {
  color: var(--accent);
}
.sb-nav-badge {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  font-weight: 580;
  color: var(--muted);
}
.sb-nav-badge.is-alert {
  color: var(--danger-ink);
  font-weight: 700;
}
.sb-nav-badge.is-alert i {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--danger-ink);
}

/* Ledgerly-style Bottom Operational Assistant Card */
.sidebar-ops-card {
  padding: 11px 12px;
  border-radius: 12px;
  background: var(--card);
  border: 1px solid var(--border);
  box-shadow: var(--btn-shadow);
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.ops-card-head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.ops-spark-box {
  width: 26px;
  height: 26px;
  border-radius: 7px;
  background: #ecfccb;
  color: #3f6212;
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
}
[data-theme="dark"] .ops-spark-box {
  background: rgba(16, 185, 129, 0.18);
  color: #6ee7b7;
}
.ops-card-head strong {
  display: block;
  font-size: 12.5px;
  font-weight: 680;
  color: var(--ink);
  line-height: 1.2;
}
.ops-card-head small {
  display: block;
  font-size: 10.5px;
  color: var(--muted);
}
.sidebar-ops-card p {
  margin: 0;
  font-size: 11px;
  line-height: 1.45;
  color: var(--muted);
}
.ops-run-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  height: 31px;
  padding: 0 10px;
  border-radius: 8px;
  background: #111827;
  color: #ffffff;
  font-size: 11.5px;
  font-weight: 620;
}
[data-theme="dark"] .ops-run-btn {
  background: #f4f4f6;
  color: #0c0c0e;
}
.ops-run-btn span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.ops-run-btn:hover:not(:disabled) {
  opacity: 0.9;
}

.sidebar-foot {
  padding-top: 8px;
  border-top: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.foot-links-inline {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 4px;
}
.foot-mini-link {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 11.5px;
  color: var(--muted);
}
.foot-mini-link:hover {
  color: var(--ink);
}

.admin-profile-row {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 6px 8px;
  border-radius: 9px;
  transition: background-color 0.14s ease;
}
.admin-profile-row:hover {
  background: var(--surface);
}
.avatar-dot {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: linear-gradient(145deg, #167c63, #0f4c3c);
  color: #ffffff;
  font-size: 12px;
  font-weight: 700;
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
}
.prof-copy strong {
  display: block;
  font-size: 12px;
  font-weight: 660;
  color: var(--ink);
  line-height: 1.2;
}
.prof-copy small {
  display: block;
  font-size: 10.5px;
  color: var(--muted);
}

.admin-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.admin-topbar {
  height: 54px;
  padding: 0 24px;
  background: var(--header-bg);
  backdrop-filter: blur(16px);
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  position: sticky;
  top: 0;
  z-index: 20;
}
.topbar-left {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 13px;
}
.crumb-muted {
  color: var(--muted);
}
.crumb-sep {
  color: var(--border-strong);
}
.topbar-right {
  display: flex;
  align-items: center;
  gap: 8px;
}
.topbar-insight-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 31px;
  padding: 0 10px 0 6px;
  border-radius: 999px;
  border: 1px solid var(--border-strong);
  background: var(--card);
  font-size: 11.5px;
  font-weight: 560;
  color: var(--ink-2);
  box-shadow: var(--btn-shadow);
}
.topbar-insight-pill:hover {
  border-color: var(--accent-border);
  color: var(--ink);
}
.topbar-insight-pill b {
  min-width: 19px;
  height: 19px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--surface);
  color: var(--ink);
  font-size: 11px;
  font-weight: 700;
  display: inline-grid;
  place-items: center;
}

.topbar-icon-btn {
  position: relative;
  width: 31px;
  height: 31px;
  border-radius: 8px;
  border: 1px solid var(--border-strong);
  background: var(--card);
  color: var(--ink-2);
  display: inline-grid;
  place-items: center;
  box-shadow: var(--btn-shadow);
}
.topbar-icon-btn:hover {
  color: var(--ink);
}
.bell-dot {
  position: absolute;
  top: 5px;
  right: 5px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--danger-ink);
}

.admin-mode-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 31px;
  padding: 0 10px;
  border-radius: var(--r-md);
  border: 1px solid var(--border-strong);
  background: var(--card);
  color: var(--ink-2);
  font-size: 12px;
  font-weight: 560;
  box-shadow: var(--btn-shadow);
}
.admin-mode-pill i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--muted);
}
.admin-mode-pill.is-live {
  color: var(--positive-ink);
  border-color: var(--positive-border);
  background: var(--positive-bg);
}
.admin-mode-pill.is-live i {
  background: var(--accent-bar);
}

.admin-body {
  padding: 20px 24px 28px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.body-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.body-head h1 {
  margin: 0 0 4px;
  font-size: 22px;
  font-weight: 680;
}
.body-head p {
  margin: 0;
  font-size: 12.5px;
  color: var(--muted);
}
.head-btns,
.inline-btns {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.alerts-box {
  padding: 11px 14px;
  border-radius: var(--r-md);
  background: var(--warn-bg);
  border: 1px solid var(--warn-border);
  color: var(--warn-ink);
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12.5px;
}
.alert-row {
  display: flex;
  align-items: center;
  gap: 7px;
}

.kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}
.kpi-card span,
.mini-stat span {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: var(--muted);
  margin-bottom: 8px;
}
.kpi-card span :deep(svg) {
  color: var(--muted);
  opacity: 0.8;
}
.kpi-card strong,
.mini-stat strong {
  display: block;
  font-size: 22px;
  font-weight: 700;
  letter-spacing: -0.025em;
  color: var(--price-ink);
}
.kpi-card small {
  display: block;
  margin-top: 4px;
  font-size: 11.5px;
  color: var(--muted);
}
.mini-stat {
  padding: 12px 14px;
  border-radius: var(--r-md);
  background: var(--card-subtle);
  border: 1px solid var(--border);
}

.readiness-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.readiness-item {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 11px 13px;
  border-radius: var(--r-md);
  border: 1px solid var(--border);
  background: var(--card-subtle);
}
.readiness-item strong {
  font-size: 12.5px;
  font-weight: 600;
}
.readiness-item small {
  display: block;
  margin-top: 4px;
  font-size: 11.5px;
  color: var(--muted);
}

.table-card {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.filter-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

:deep(.cell-stack) {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
:deep(.cell-stack small) {
  color: var(--muted);
  font-size: 11.5px;
}

.stack-panels,
.stack-rows {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.panel-split-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.panel-split-head h2 {
  margin: 0;
  font-size: 16px;
}
.panel-split-head p {
  margin: 4px 0 0;
  font-size: 12.5px;
  color: var(--muted);
}

.pause-bar {
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.pause-bar p {
  margin: 3px 0 0;
  font-size: 12px;
  color: var(--muted);
}

.prod-admin-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}

.mfa-gate {
  display: flex;
  align-items: center;
  gap: 16px;
  color: var(--accent);
  flex-wrap: wrap;
}
.mfa-gate > div {
  flex: 1;
  min-width: 240px;
}
.mfa-gate h2 {
  margin: 0 0 4px;
  font-size: 16px;
  color: var(--ink);
}
.mfa-gate p {
  margin: 0;
  font-size: 12.5px;
  color: var(--muted);
  line-height: 1.6;
}

.pricing-panel {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.pricing-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}
.pricing-grid label {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.pricing-grid label > span,
.pricing-option > span {
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-2);
}
.pricing-options {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 14px 22px;
}
.pricing-option {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.pricing-switch {
  gap: 10px;
  font-size: 12.5px;
  font-weight: 550;
  min-height: 35px;
}
.pricing-preview {
  padding-top: 12px;
  border-top: 1px solid var(--border);
}
.pricing-preview > p {
  margin: 0 0 10px;
  font-size: 12.5px;
  color: var(--ink-2);
}
.old-price {
  color: var(--muted);
  text-decoration: line-through;
}

@media (max-width: 980px) {
  .pricing-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.prod-admin-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.prod-admin-head {
  display: flex;
  align-items: center;
  gap: 11px;
}
.prod-admin-head img {
  width: 36px;
  height: 36px;
  object-fit: contain;
}
.prod-admin-head h3 {
  margin: 0;
  font-size: 14.5px;
}
.prod-admin-head small {
  color: var(--muted);
  font-size: 11.5px;
}
.sku-table {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.sku-admin-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  border-radius: 6px;
  background: var(--card-subtle);
  border: 1px solid var(--border);
  font-size: 12px;
  flex-wrap: wrap;
}
.sku-name {
  font-weight: 600;
}
.sku-name small {
  color: var(--muted);
  font-weight: 450;
}

.transfer-row,
.refund-admin-card {
  padding: 12px 14px;
  border-radius: var(--r-md);
  border: 1px solid var(--border);
  background: var(--card-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.refund-admin-card {
  flex-direction: column;
  align-items: stretch;
}
.sub-action-bar {
  margin-top: 8px;
  padding-top: 10px;
  border-top: 1px dashed var(--border-strong);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.resolve-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.drawer-box {
  margin-top: 14px;
  padding: 12px 14px;
  border-radius: var(--r-md);
  border: 1px solid var(--border);
  background: var(--card-subtle);
}
.sup-kv {
  margin-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--ink-2);
}
.switch-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  font-weight: 600;
}

.audit-scroll {
  overflow-x: auto;
}
.clean-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
}
.clean-table th,
.clean-table td {
  text-align: left;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
}
.clean-table th {
  color: var(--muted);
  font-weight: 600;
}
.empty-tip {
  margin: 0;
  color: var(--muted);
  font-size: 13px;
}

.cny-admin-form {
  margin-top: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.cny-field-row {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.cny-field-row small {
  font-size: 12px;
  font-weight: 560;
  color: var(--ink-2);
}
.cny-grid-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.cny-admin-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.cny-guide-details {
  padding: 11px 14px;
  border-radius: var(--r-md);
  background: var(--card-subtle);
  border: 1px solid var(--border);
  font-size: 12.5px;
}
.cny-guide-details summary {
  cursor: pointer;
  font-weight: 640;
  color: var(--ink-2);
}
.cny-guide-steps {
  margin: 10px 0 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 7px;
  color: var(--muted);
  line-height: 1.65;
}
.cny-guide-steps strong {
  color: var(--ink);
}
.cny-guide-steps a {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--accent);
  font-weight: 600;
}
.mini-copy-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin: 0 4px;
  padding: 2px 8px;
  border-radius: 6px;
  border: 1px solid var(--border-strong);
  background: var(--card);
  font-size: 11.5px;
  font-weight: 600;
  color: var(--ink-2);
}
.mini-copy-btn:hover {
  border-color: var(--accent-border);
  color: var(--ink);
}
.prod-toolbar-panel {
  margin-bottom: 14px;
}
.preset-chip-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.preset-chip {
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid var(--border-strong);
  background: var(--card);
  color: var(--ink-2);
  font-size: 12px;
  font-weight: 560;
  cursor: pointer;
  transition: border-color 0.14s ease, background-color 0.14s ease, color 0.14s ease;
}
.preset-chip.sm {
  padding: 2px 8px;
  font-size: 11.5px;
}
.preset-chip:hover,
.preset-chip.active {
  border-color: var(--accent-border);
  background: var(--accent-tint);
  color: var(--accent);
}
.logo-picker-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.logo-pick-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 9px;
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--ink-2);
  font-size: 12px;
  cursor: pointer;
}
.logo-pick-btn img {
  width: 16px;
  height: 16px;
  object-fit: contain;
}
.logo-pick-btn.active,
.logo-pick-btn:hover {
  border-color: var(--accent-border);
  background: var(--accent-tint);
  color: var(--accent);
}
.buyer-field-row {
  display: grid;
  grid-template-columns: 1fr 90px 1fr auto;
  gap: 6px;
  align-items: center;
  margin-top: 6px;
}
.cdk-stock-pill {
  padding: 7px 10px;
  border-radius: 8px;
  background: var(--surface);
  border: 1px dashed var(--border-strong);
  font-size: 12px;
  color: var(--muted);
}
.cdk-summary-grid {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.cdk-summary-item {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 10px;
  border-radius: 8px;
  background: var(--surface);
  font-size: 12.5px;
}
.cdk-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 360px;
  overflow-y: auto;
}
.cdk-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 9px;
  border: 1px solid var(--border);
  background: var(--card-subtle);
}
.cdk-code-line {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 3px;
}
.cdk-code-val {
  font-size: 12.5px;
  color: var(--ink);
  word-break: break-all;
}
.app-btn.danger-ghost {
  background: transparent;
  border: 1px solid var(--border);
  color: var(--danger-ink, #c93b3b);
}
.app-btn.danger-ghost:hover {
  border-color: rgba(201, 59, 59, 0.45);
  background: rgba(201, 59, 59, 0.08);
}

@media (max-width: 980px) {
  .admin-shell {
    grid-template-columns: 1fr;
  }
  .admin-sidebar {
    position: static;
    height: auto;
    border-right: 0;
    border-bottom: 1px solid var(--border);
  }
  .sidebar-nav {
    flex-direction: row;
    overflow-x: auto;
  }
  .sidebar-nav button {
    flex-shrink: 0;
  }
  .sidebar-section-label,
  .sidebar-ops-card,
  .topbar-insight-pill {
    display: none;
  }
  .kpi-grid,
  .prod-admin-grid,
  .readiness-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 560px) {
  .kpi-grid,
  .prod-admin-grid,
  .readiness-grid,
  .cny-grid-2 {
    grid-template-columns: 1fr;
  }
}
</style>
