<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  ArrowLeft, ArrowUpRight, Check, Copy, ExternalLink, MessageCircle,
  PackageCheck, RefreshCw, ShieldCheck, Sparkles, Store, Wallet, X, Zap,
} from '@lucide/vue'
import BrandMark from './BrandMark.vue'
import AsyncState from './AsyncState.vue'
import { api, date, money } from '../../lib/api'

interface ShopCatalogPack {
  id: string
  name: string
  duration: string
  stock: number
  inStock?: boolean
  supply: number | null
  retailPrice?: number | null
  price: number | null
  listed: boolean
  eligible: boolean
  sellable: boolean
  purchasable?: boolean
}

interface ShopPayoutProfile {
  method: '' | 'usdt' | 'alipay'
  usdtNetwork: string
  usdtNetworkLabel: string
  usdtAddress: string
  alipayAccount: string
  alipayName: string
  configured: boolean
}

interface ShopWithdrawal {
  id: string
  amount: number
  fee: number
  netAmount: number
  method: 'usdt' | 'alipay'
  network: string
  networkLabel: string
  account: string
  accountName: string
  rate: number | null
  estimatedUsdt: string | null
  status: 'pending' | 'paid' | 'rejected'
  note: string
  payoutReference: string | null
  reviewNote: string
  itemCount: number
  orderIds: string[]
  createdAt: string
  updatedAt: string
}

interface SettlementPolicy {
  holdHours: number
  minWithdrawCents: number
  feeBps: number
  feePercent: number
  usdtRate: number
  readyEstimatedUsdt: string | null
  networks: { key: string; label: string; kind: string }[]
}

export interface ShopWorkspaceData {
  shop: {
    id: string
    slug: string
    name: string
    description: string
    logoUrl: string
    theme: string
    support: string
    contacts?: {
      telegram: string
      qq: string
      wechat: string
      x: string
    }
    payout?: ShopPayoutProfile
    available: boolean
    status: string
    reviewNote: string
  } | null
  canEdit?: boolean
  catalog: { id: string; name: string; logo?: string; packages: ShopCatalogPack[] }[]
  orders: {
    id: string
    name: string
    packageName: string
    retail: number
    supply: number
    gross: number
    earningRemaining: number
    payment: string
    progress: { label: string }
    created_at: string
    contact: string
    tickets: { id: string; message: string; reply: string | null; status: string }[]
    settlement?: string
    settlementHint: string
  }[]
  ledger: { id: string; order_id: string; kind: string; amount: number; note: string; created_at: string }[]
  withdrawals?: ShopWithdrawal[]
  totals: { pending: number; ready: number; withdrawing?: number; paid: number }
  settlementPolicy?: SettlementPolicy
}

const props = defineProps<{ embedded?: boolean; inlineInShop?: boolean }>()
const emit = defineEmits<{
  (e: 'saved', data: ShopWorkspaceData): void
  (e: 'close'): void
}>()
const route = useRoute()
const router = useRouter()
const inShopManageRoute = computed(() => Boolean(typeof route.params.slug === 'string' && route.params.slug))

const ws = ref<ShopWorkspaceData>()
const loading = ref(true)
const error = ref('')
const actionError = ref('')
const notice = ref('')
const busy = ref(false)
const copiedLink = ref(false)
const copiedRef = ref('')
const searchQ = ref('')

const activeTab = ref<'pricing' | 'overview' | 'withdraw' | 'settings'>('pricing')

const form = ref({
  slug: '',
  name: '',
  description: '',
  logoUrl: '',
  theme: 'pine',
  support: '',
  contactTelegram: '',
  contactWechat: '',
  contactQq: '',
  contactX: '',
})
const payoutForm = ref({
  method: 'usdt' as '' | 'usdt' | 'alipay',
  usdtNetwork: 'arb',
  usdtAddress: '',
  alipayAccount: '',
  alipayName: '',
})
const withdrawNote = ref('')
const priceDraft = ref<Record<string, { priceYuan: string; active: boolean }>>({})
const replyDraft = ref<Record<string, string>>({})

const missingPayoutAccount = computed(() => Boolean(ws.value?.shop && !ws.value.shop.payout?.configured))
const openWithdrawal = computed(() => (ws.value?.withdrawals || []).find(w => w.status === 'pending') || null)
const minWithdrawCents = computed(() => ws.value?.settlementPolicy?.minWithdrawCents ?? 5000)
const holdHours = computed(() => ws.value?.settlementPolicy?.holdHours ?? 24)
const canSubmitWithdraw = computed(() => {
  const s = ws.value
  if (!s?.shop || !s.canEdit) return false
  if (!s.shop.payout?.configured) return false
  if (openWithdrawal.value) return false
  return (s.totals.ready || 0) >= minWithdrawCents.value
})
const withdrawButtonLabel = computed(() => {
  const s = ws.value
  if (!s?.shop) return '申请提现'
  if (openWithdrawal.value) return '提现申请打款中…'
  if (!s.shop.payout?.configured) return '请先在右侧保存收款账户'
  const ready = s.totals.ready || 0
  if (ready < minWithdrawCents.value) {
    return `满 ¥${money(minWithdrawCents.value)} 起提（还差 ¥${money(minWithdrawCents.value - ready)}）`
  }
  return `申请全额提现 ¥${money(ready)}`
})
const ledgerKindLabel: Record<string, string> = {
  accrual: '差价入账（待解冻）',
  settlement: '转入可提现余额',
  payout: '提现已打款',
  refund_adjustment: '退款收益冲减',
  recovery: '冲减返还入账',
}

const shopFullUrl = computed(() => {
  if (!ws.value?.shop) return ''
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://www.bxkaishop.com'
  return `${origin}/s/${ws.value.shop.slug}`
})

const missingContactChannels = computed(() => {
  const c = ws.value?.shop?.contacts
  return Boolean(ws.value?.shop && !c?.telegram && !c?.wechat && !c?.qq && !c?.x)
})

const allPackages = computed(() => (ws.value?.catalog || []).flatMap(p => p.packages))
const eligibleCount = computed(() => allPackages.value.filter(k => k.eligible).length)
const draftListedCount = computed(() =>
  allPackages.value.filter(k => k.eligible && priceDraft.value[k.id]?.active).length
)
const savedListedCount = computed(() => allPackages.value.filter(k => k.sellable).length)
const hasUnsavedPricing = computed(() => {
  if (!ws.value) return false
  for (const p of ws.value.catalog) {
    for (const k of p.packages) {
      const d = priceDraft.value[k.id]
      if (!d || k.supply == null) continue
      const expectedCents = k.price != null ? k.price : mainReferenceCents(k)
      const parsed = Number(d.priceYuan)
      const draftCents = Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 100) : expectedCents
      if (Boolean(k.eligible && d.active) !== Boolean(k.sellable)) return true
      if (draftCents !== expectedCents) return true
    }
  }
  return false
})

const filteredCatalog = computed(() => {
  const list = ws.value?.catalog || []
  const q = searchQ.value.trim().toLowerCase()
  if (!q) return list.filter(p => p.packages.some(k => k.supply != null))
  return list
    .filter(p => p.packages.some(k => k.supply != null))
    .filter(p => `${p.name} ${p.packages.map(k => k.name).join(' ')}`.toLowerCase().includes(q))
})

function mainReferenceCents(k: ShopCatalogPack): number {
  const sup = k.supply ?? 0
  const ret = k.retailPrice ?? null
  if (ret != null && ret >= sup) return ret
  return sup + 1000
}

function syncDrafts(data: ShopWorkspaceData) {
  if (data.shop) {
    form.value = {
      slug: data.shop.slug,
      name: data.shop.name,
      description: data.shop.description,
      logoUrl: data.shop.logoUrl,
      theme: data.shop.theme || 'pine',
      support: data.shop.support,
      contactTelegram: data.shop.contacts?.telegram || '',
      contactWechat: data.shop.contacts?.wechat || '',
      contactQq: data.shop.contacts?.qq || '',
      contactX: data.shop.contacts?.x || '',
    }
    const p = data.shop.payout
    payoutForm.value = {
      method: (p?.method as '' | 'usdt' | 'alipay') || 'usdt',
      usdtNetwork: p?.usdtNetwork || 'arb',
      usdtAddress: p?.usdtAddress || '',
      alipayAccount: p?.alipayAccount || '',
      alipayName: p?.alipayName || '',
    }
  }
  const map: Record<string, { priceYuan: string; active: boolean }> = {}
  for (const p of data.catalog) {
    for (const k of p.packages) {
      const defaultCents = k.price != null ? k.price : mainReferenceCents(k)
      map[k.id] = {
        priceYuan: k.supply != null ? (defaultCents / 100).toFixed(2) : '',
        active: k.listed,
      }
    }
  }
  priceDraft.value = map
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const res = await api<ShopWorkspaceData>('/agent/shop')
    ws.value = res
    syncDrafts(res)
    if (inShopManageRoute.value && res.shop && res.shop.slug !== route.params.slug) {
      void router.replace({ path: `/s/${encodeURIComponent(res.shop.slug)}/manage`, query: route.query })
    }
    if (route.query.tab === 'orders') activeTab.value = 'overview'
    else if (route.query.tab === 'withdraw') activeTab.value = 'withdraw'
    else if (route.query.tab === 'settings') activeTab.value = 'settings'
    else if (route.query.tab === 'pricing') activeTab.value = 'pricing'
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    loading.value = false
  }
}

watch(() => route.query.tab, tab => {
  if (tab === 'orders') activeTab.value = 'overview'
  else if (tab === 'withdraw') activeTab.value = 'withdraw'
  else if (tab === 'settings') activeTab.value = 'settings'
  else if (tab === 'pricing') activeTab.value = 'pricing'
})

async function copyShopUrl() {
  if (!shopFullUrl.value) return
  try {
    await navigator.clipboard.writeText(shopFullUrl.value)
    copiedLink.value = true
    setTimeout(() => { copiedLink.value = false }, 2200)
  } catch {}
}

async function createShop() {
  busy.value = true
  actionError.value = ''
  notice.value = ''
  try {
    const res = await api<ShopWorkspaceData>('/agent/shop', form.value)
    ws.value = res
    syncDrafts(res)
    emit('saved', res)
    activeTab.value = 'pricing'
    notice.value = '分店申请已提交，且已自动为您同步主站全部可售商品与参考零售价！等待管理员审核通过后即可对外营业。'
  } catch (e) {
    actionError.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

async function saveSettings() {
  busy.value = true
  actionError.value = ''
  notice.value = ''
  try {
    const { slug: _slug, ...rest } = form.value
    const res = await api<ShopWorkspaceData>('/agent/shop/settings', rest)
    ws.value = res
    syncDrafts(res)
    emit('saved', res)
    notice.value = '店铺资料与专属客服联系方式已保存。'
  } catch (e) {
    actionError.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

async function savePayoutSettings() {
  busy.value = true
  actionError.value = ''
  notice.value = ''
  try {
    const res = await api<ShopWorkspaceData>('/agent/shop/payout', payoutForm.value)
    ws.value = res
    syncDrafts(res)
    emit('saved', res)
    notice.value = '提现收款账户已保存，可提现余额满额后即可一键发起提现。'
  } catch (e) {
    actionError.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

async function submitWithdrawal() {
  if (!canSubmitWithdraw.value || busy.value) return
  busy.value = true
  actionError.value = ''
  notice.value = ''
  try {
    const res = await api<ShopWorkspaceData>('/agent/shop/withdrawals', {
      method: ws.value?.shop?.payout?.method || payoutForm.value.method,
      note: withdrawNote.value.trim(),
    })
    ws.value = res
    syncDrafts(res)
    withdrawNote.value = ''
    notice.value = '提现申请已提交并通知总部运营，审核打款后将在此展示转账凭据。'
  } catch (e) {
    actionError.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

async function copyPayoutRef(val: string) {
  try {
    await navigator.clipboard.writeText(val)
    copiedRef.value = val
    setTimeout(() => { if (copiedRef.value === val) copiedRef.value = '' }, 2000)
  } catch {}
}

async function savePricing(customNotice?: string) {
  if (!ws.value) return
  busy.value = true
  actionError.value = ''
  notice.value = ''
  try {
    const items = ws.value.catalog.flatMap(p =>
      p.packages
        .filter(k => k.supply != null)
        .map(k => {
          const parsed = Number(priceDraft.value[k.id]?.priceYuan)
          const fallbackCents = k.price != null ? k.price : mainReferenceCents(k)
          const rawCents = Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 100) : fallbackCents
          const safePrice = k.supply != null ? Math.max(k.supply, rawCents) : rawCents
          return {
            packageId: k.id,
            price: safePrice,
            active: Boolean(k.eligible && priceDraft.value[k.id]?.active),
          }
        })
    )
    const res = await api<ShopWorkspaceData>('/agent/shop/products', { items })
    ws.value = res
    syncDrafts(res)
    emit('saved', res)
    const listedPkgs = res.catalog.flatMap(p => p.packages).filter(k => k.sellable)
    const inStockPkgs = listedPkgs.filter(k => k.inStock !== false && k.stock > 0)
    notice.value = customNotice || `保存成功！分店当前已同步上架 ${listedPkgs.length} 款规格（现货可拍 ${inStockPkgs.length} 款，缺货规格自动展示为「暂时缺货」并在补货后自动恢复可售）。`
  } catch (e) {
    actionError.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

async function syncMainAndPublishAll() {
  if (!ws.value || busy.value || !ws.value.canEdit) return
  let count = 0
  for (const p of ws.value.catalog) {
    for (const k of p.packages) {
      if (!priceDraft.value[k.id] || k.supply == null) continue
      const targetCents = mainReferenceCents(k)
      priceDraft.value[k.id].priceYuan = (targetCents / 100).toFixed(2)
      priceDraft.value[k.id].active = k.eligible
      if (k.eligible) count++
    }
  }
  await savePricing(`已一键同步主站全部 ${count} 款商品规格与零售价，并实时应用至您的分店！`)
}

function applyBatchMarkup(mode: 'main' | 'pct10' | 'plus10' | 'off') {
  if (!ws.value) return
  for (const p of ws.value.catalog) {
    for (const k of p.packages) {
      const d = priceDraft.value[k.id]
      if (!d || k.supply == null) continue
      if (mode === 'off') {
        d.active = false
        continue
      }
      let nextCents = mainReferenceCents(k)
      if (mode === 'pct10') {
        nextCents = Math.ceil((k.supply * 1.1) / 100) * 100
      } else if (mode === 'plus10') {
        nextCents = k.supply + 1000
      }
      d.priceYuan = (Math.max(k.supply, nextCents) / 100).toFixed(2)
      if (k.eligible) d.active = true
    }
  }
  const labelMap = {
    main: '同步主站零售价',
    pct10: '代理价 +10% 全选',
    plus10: '代理价 +¥10 全选',
    off: '全部取消勾选',
  }
  notice.value = `已按「${labelMap[mode]}」填入草稿，请点击底部「保存上架与售价设置」使更改在分店生效。`
}

function calcProfitYuan(k: ShopCatalogPack): string | null {
  if (k.supply == null) return null
  const val = Number(priceDraft.value[k.id]?.priceYuan || 0)
  if (!Number.isFinite(val) || val <= 0) return null
  const diff = Math.round(val * 100) - k.supply
  return (diff / 100).toFixed(2)
}

async function replyTicket(orderId: string, ticketId: string) {
  const msg = (replyDraft.value[ticketId] || '').trim()
  if (!msg || busy.value) return
  busy.value = true
  actionError.value = ''
  try {
    ws.value = await api<ShopWorkspaceData>(`/agent/shop/orders/${orderId}/reply`, { ticketId, message: msg })
    replyDraft.value[ticketId] = ''
  } catch (e) {
    actionError.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="shop-ws" :class="{ 'is-embedded': props.embedded }">
    <header class="ws-head">
      <div class="ws-title-row">
        <BrandMark :size="36" />
        <div>
          <span class="app-eyebrow"><Store :size="11" />MY SUB-SHOP & LISTINGS</span>
          <h1>{{ ws?.shop ? `${ws.shop.name} · 我的分店与商品上架` : '免费开设我的专属代充分店' }}</h1>
        </div>
      </div>

      <div v-if="ws?.shop" class="ws-actions">
        <button type="button" class="ws-pill-btn" @click="copyShopUrl">
          <component :is="copiedLink ? Check : Copy" :size="13" />
          {{ copiedLink ? '已复制分店链接' : '复制分店链接' }}
        </button>
        <button v-if="props.inlineInShop" type="button" class="ws-pill-btn is-primary" @click="emit('close')">
          <X :size="13" />收起管理面板
        </button>
        <RouterLink v-else-if="inShopManageRoute" :to="'/s/' + ws.shop.slug" class="ws-pill-btn is-primary">
          <ArrowLeft :size="13" />返回本店商品页
        </RouterLink>
        <RouterLink v-else :to="'/s/' + ws.shop.slug" class="ws-pill-btn is-primary">
          进入我的分店 <ArrowUpRight :size="13" />
        </RouterLink>
        <button type="button" class="ws-pill-btn" :disabled="loading || busy" @click="load">
          <RefreshCw :size="13" />
        </button>
      </div>
    </header>

    <AsyncState :loading="loading" :error="error" @retry="load" />
    <p v-if="notice" class="app-notice ws-toast" role="status">{{ notice }}</p>
    <p v-if="actionError" class="app-error ws-toast" role="alert">{{ actionError }}</p>

    <!-- Create Shop Form (When agent hasn't created a shop yet) -->
    <section v-if="ws && !ws.shop && !loading" class="app-panel form-panel">
      <div class="create-banner">
        <div>
          <h2>1 分钟创建您的独立品牌分店（自动同步主站全部商品）</h2>
          <p>创建后系统会自动为您同步主站全部在售商品与零售价，后台核准后您的专属链接 <code>/s/店铺标识</code> 即刻对外营业。</p>
        </div>
      </div>

      <form class="ws-form" @submit.prevent="createShop">
        <div class="grid-2">
          <div>
            <label>分店专属路径标识（如 zmdl）*</label>
            <input v-model="form.slug" type="text" required maxlength="32" placeholder="3–32 位小写字母、数字或连字符" />
          </div>
          <div>
            <label>分店名称 *</label>
            <input v-model="form.name" type="text" required maxlength="30" placeholder="展示在导航栏的店铺名称" />
          </div>
        </div>
        <div class="grid-2">
          <div>
            <label>店铺主题配色</label>
            <select v-model="form.theme">
              <option value="pine">松林深绿（Pine Emerald）</option>
              <option value="ocean">深海石板蓝（Ocean Slate）</option>
              <option value="terracotta">暖砂赤陶（Terracotta）</option>
            </select>
          </div>
          <div>
            <label>店铺一句话简介</label>
            <input v-model="form.description" type="text" maxlength="180" placeholder="例如：ChatGPT / Claude 官方正规秒充，自动发货" />
          </div>
        </div>
        <div class="grid-2">
          <div>
            <label>Telegram 客服账号（推荐填写）</label>
            <input v-model="form.contactTelegram" type="text" maxlength="60" placeholder="如 @your_tg" />
          </div>
          <div>
            <label>客服微信号（选填）</label>
            <input v-model="form.contactWechat" type="text" maxlength="40" placeholder="展示在分店顶栏供客户复制" />
          </div>
        </div>
        <div class="grid-2">
          <div>
            <label>客服 QQ 号（选填）</label>
            <input v-model="form.contactQq" type="text" maxlength="20" placeholder="5–15 位纯数字 QQ 号" />
          </div>
          <div>
            <label>售后说明（选填）</label>
            <input v-model="form.support" type="text" maxlength="180" placeholder="例如：下单后如有问题请联系本店客服处理" />
          </div>
        </div>
        <div style="display: flex; justify-content: flex-end">
          <button type="submit" class="ws-pill-btn is-primary lg" :disabled="busy">
            <Sparkles :size="14" />{{ busy ? '正在创建并同步商品…' : '立即创建分店并同步主站商品' }}
          </button>
        </div>
      </form>
    </section>

    <!-- Active Shop Workspace -->
    <template v-else-if="ws?.shop && !loading">
      <!-- Compact 2x2 / 4-Col Metrics Bar -->
      <div class="stats-row tabular">
        <article class="app-panel stat-card">
          <span>营业与上架状态</span>
          <strong>
            {{ { pending: '待总部核准', approved: '营业中', rejected: '未通过', suspended: '已暂停' }[ws.shop.status] || ws.shop.status }}
            <small class="stat-sub">· 已上架 {{ savedListedCount }}/{{ eligibleCount }} 款</small>
          </strong>
        </article>
        <article class="app-panel stat-card">
          <span>待解冻差价收益</span>
          <strong>¥{{ money(ws.totals.pending) }} <small class="stat-sub">· 满 {{ holdHours }}h 解冻</small></strong>
        </article>
        <article class="app-panel stat-card" style="cursor: pointer" @click="activeTab = 'withdraw'">
          <span>可提现余额</span>
          <strong style="color: var(--price-ink)">
            ¥{{ money(ws.totals.ready) }}
            <small v-if="ws.totals.withdrawing" class="stat-sub">· 打款中 ¥{{ money(ws.totals.withdrawing) }}</small>
          </strong>
        </article>
        <article class="app-panel stat-card" style="cursor: pointer" @click="activeTab = 'withdraw'">
          <span>累计已提现收益</span>
          <strong>¥{{ money(ws.totals.paid) }}</strong>
        </article>
      </div>

      <!-- Alert if 0 items are listed! -->
      <div v-if="savedListedCount === 0 && ws.canEdit" class="zero-listed-callout">
        <div class="zl-copy">
          <strong>您的分店当前还没有上架任何商品！</strong>
          <span>点击右侧按钮即可一键同步主站全部在售商品与零售价并立即上架对外销售。</span>
        </div>
        <button type="button" class="ws-pill-btn is-primary" :disabled="busy" @click="syncMainAndPublishAll">
          <Zap :size="14" />一键同步主站商品并上架
        </button>
      </div>

      <div v-if="missingPayoutAccount && (ws.totals.pending > 0 || ws.totals.ready > 0) && activeTab !== 'withdraw'" class="contact-nudge">
        <span>
          <Wallet :size="14" />
          分店无需配置收款接口（客户直接走总部收银台）；请绑定您的 USDT 或支付宝提现收款账户，满 ¥{{ money(minWithdrawCents) }} 即可提现。
        </span>
        <button type="button" class="ws-pill-btn sm" @click="activeTab = 'withdraw'">绑定提现账户</button>
      </div>
      <div v-else-if="missingContactChannels && activeTab !== 'settings'" class="contact-nudge">
        <span>
          <MessageCircle :size="14" />
          尚未配置分店专属客服（TG / 微信 / QQ），填写后客户在分店点「支持」将直接联系您。
        </span>
        <button type="button" class="ws-pill-btn sm" @click="activeTab = 'settings'">去设置客服</button>
      </div>

      <!-- Primary Workspace Segmented Tabs (Product Listing FIRST!) -->
      <div class="ws-tabs-row">
        <div class="sw-segmented capsule-seg" role="tablist" aria-label="分店管理模块">
          <button type="button" :class="{ active: activeTab === 'pricing' }" @click="activeTab = 'pricing'">
            商品上架与改价 <span class="seg-count">{{ savedListedCount }}/{{ eligibleCount }}</span>
          </button>
          <button type="button" :class="{ active: activeTab === 'overview' }" @click="activeTab = 'overview'">
            分店订单与售后 <span class="seg-count">{{ ws.orders.length }}</span>
          </button>
          <button type="button" :class="{ active: activeTab === 'withdraw' }" @click="activeTab = 'withdraw'">
            收益提现与收款 <span v-if="ws.totals.ready >= minWithdrawCents" class="seg-count" style="color: var(--positive-ink)">可提</span>
          </button>
          <button type="button" :class="{ active: activeTab === 'settings' }" @click="activeTab = 'settings'">
            店铺资料与客服
          </button>
        </div>

        <RouterLink v-if="ws.shop && !props.inlineInShop" :to="'/s/' + ws.shop.slug" class="shop-url-chip tabular">
          <span>www.bxkaishop.com/s/{{ ws.shop.slug }}</span>
          <ExternalLink :size="12" />
        </RouterLink>
      </div>

      <!-- TAB 1: Product Listing, 1-Click Sync & Custom Pricing -->
      <section v-if="activeTab === 'pricing'" class="app-panel pricing-panel">
        <div class="pricing-toolbar">
          <div class="pt-left">
            <h2>分店商品上架与零售定价</h2>
            <p>勾选即上架；售价不得低于您的「代理拿货价」，差价（<code>本店售价 - 代理拿货价</code>）每单自动计入分店收益。</p>
          </div>

          <div class="pt-actions">
            <button
              type="button"
              class="ws-pill-btn is-primary"
              :disabled="busy || !ws.canEdit"
              @click="syncMainAndPublishAll"
            >
              <Zap :size="14" />{{ busy ? '同步保存中…' : '一键同步主站并全量上架' }}
            </button>
          </div>
        </div>

        <!-- Quick Batch Pricing Presets + Search -->
        <div class="batch-bar">
          <div class="batch-chips">
            <span class="batch-label">快捷调价：</span>
            <button type="button" class="batch-chip" :disabled="!ws.canEdit" @click="applyBatchMarkup('main')">同步主站零售价</button>
            <button type="button" class="batch-chip" :disabled="!ws.canEdit" @click="applyBatchMarkup('pct10')">代理价 +10% 全选</button>
            <button type="button" class="batch-chip" :disabled="!ws.canEdit" @click="applyBatchMarkup('plus10')">代理价 +¥10 全选</button>
            <button type="button" class="batch-chip is-muted" :disabled="!ws.canEdit" @click="applyBatchMarkup('off')">全部取消勾选</button>
          </div>

          <input
            v-model="searchQ"
            type="search"
            class="ws-search-input"
            placeholder="搜索 ChatGPT、Claude、Grok…"
          />
        </div>

        <div class="pricing-groups">
          <div v-for="p in filteredCatalog" :key="p.id" class="pricing-prod">
            <div class="prod-title-bar">
              <img v-if="p.logo" :src="p.logo" alt="" width="20" height="20" referrerpolicy="no-referrer" />
              <h3>{{ p.name }}</h3>
            </div>

            <div v-for="k in p.packages" :key="k.id" class="pricing-sku-row" :class="{ 'is-disabled': !k.eligible }">
              <label class="sku-toggle">
                <input v-if="priceDraft[k.id]" v-model="priceDraft[k.id].active" type="checkbox" :disabled="!k.eligible || !ws.canEdit" />
                <div class="sku-name-col">
                  <strong>{{ k.name }}</strong>
                  <small class="tabular">
                    {{ k.inStock !== false && k.stock > 0 ? `现货 ${k.stock}` : k.eligible ? '暂时缺货（上架后补货自动可售）' : '暂未开放供货' }}
                    <template v-if="k.supply != null"> · 拿货底价 <b>¥{{ money(k.supply) }}</b></template>
                    <template v-if="k.retailPrice != null"> · 主站价 ¥{{ money(k.retailPrice) }}</template>
                  </small>
                </div>
              </label>

              <div v-if="priceDraft[k.id] && k.supply != null" class="price-edit-right tabular">
                <span
                  v-if="calcProfitYuan(k) != null"
                  class="earn-pill"
                  :class="{ 'is-neg': Number(calcProfitYuan(k)) < 0 }"
                >
                  {{ Number(calcProfitYuan(k)) >= 0 ? `单笔赚 ¥${calcProfitYuan(k)}` : '低于拿货价' }}
                </span>

                <div class="price-input-cell">
                  <span>售价 ¥</span>
                  <input
                    v-model="priceDraft[k.id].priceYuan"
                    type="number"
                    step="0.01"
                    class="sku-price-input"
                    :disabled="!k.eligible || !ws.canEdit"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Sticky Bottom Save Bar so mobile/desktop users never lose the Save button -->
        <div class="sticky-save-bar" :class="{ 'is-dirty': hasUnsavedPricing }">
          <span class="tabular">
            已勾选上架 <strong>{{ draftListedCount }}</strong> / {{ eligibleCount }} 款规格
            <em v-if="hasUnsavedPricing" class="dirty-hint">· 有未保存修改，请点击右侧保存生效</em>
          </span>
          <button type="button" class="ws-pill-btn is-primary lg" :disabled="busy || !ws.canEdit" @click="savePricing()">
            <PackageCheck :size="15" />{{ busy ? '正在保存…' : hasUnsavedPricing ? '立即保存上架与改价' : '保存上架与售价设置' }}
          </button>
        </div>
      </section>

      <!-- TAB 2: Orders & Tickets -->
      <section v-else-if="activeTab === 'overview'" class="app-panel">
        <h2 style="margin: 0 0 12px; font-size: 16px">本店销售订单与客户工单（隐私脱敏）</h2>
        <p v-if="!ws.orders.length" style="color: var(--muted); font-size: 13px; margin: 0">
          暂无分店订单。把您的专属分店链接 <code>{{ shopFullUrl }}</code> 分享给客户下单，收益差价将自动在此结算。
        </p>
        <div v-else class="sales-list">
          <article v-for="o in ws.orders" :key="o.id" class="sale-card">
            <div class="sale-top">
              <div>
                <strong>{{ o.name }} · {{ o.packageName }}</strong>
                <small class="tabular"> {{ o.id }} · 客户 {{ o.contact }} · {{ date(o.created_at) }}</small>
              </div>
              <span class="app-badge">{{ o.progress.label }}</span>
            </div>
            <div class="sale-nums tabular">
              <span>零售实收：¥{{ money(o.retail) }}</span>
              <span>拿货成本：¥{{ money(o.supply) }}</span>
              <span style="color: var(--positive-ink); font-weight: 650">本店佣金：¥{{ money(o.earningRemaining) }}</span>
              <small>{{ o.settlementHint }}</small>
            </div>
            <div v-for="t in o.tickets.filter(x => x.status === 'open')" :key="t.id" class="shop-ticket">
              <p><strong>客户工单：</strong>{{ t.message }}</p>
              <div class="reply-inline">
                <input v-model="replyDraft[t.id]" type="text" placeholder="填写分店回复内容…" />
                <button type="button" class="ws-pill-btn is-primary sm" :disabled="busy" @click="replyTicket(o.id, t.id)">回复</button>
              </div>
            </div>
          </article>
        </div>
      </section>

      <!-- TAB 2.5: Withdrawals & Payout Account Settings -->
      <div v-else-if="activeTab === 'withdraw'" class="sales-list" style="gap: 14px">
        <div class="payout-split-grid">
          <section class="app-panel" style="display: flex; flex-direction: column; gap: 12px">
            <div class="sale-top" style="align-items: center">
              <h2 style="margin: 0; font-size: 16px">发起差价收益提现</h2>
              <span class="app-badge positive tabular">满 ¥{{ money(minWithdrawCents) }} 起提</span>
            </div>
            <p style="margin: 0; font-size: 12.5px; color: var(--muted); line-height: 1.55">
              <ShieldCheck :size="14" style="vertical-align: -2px; margin-right: 4px; color: var(--accent)" />
              买家下单共享总部支付宝与多链 USDT 收银台（您无需申请支付接口）。订单交付无售后满 <strong>{{ holdHours }} 小时</strong>自动解冻至可提现余额。
            </p>
            <div class="zero-listed-callout tabular" style="padding: 12px 15px">
              <div>
                <span style="font-size: 11.5px; color: var(--muted)">当前可提现余额</span>
                <strong style="display: block; font-size: 23px; color: var(--positive-ink); margin: 2px 0">¥{{ money(ws.totals.ready) }}</strong>
                <span v-if="ws.shop.payout?.method === 'usdt' && ws.settlementPolicy?.readyEstimatedUsdt" style="font-size: 12px; color: var(--ink-2)">
                  折合 ≈ {{ ws.settlementPolicy.readyEstimatedUsdt }} USDT（汇率 {{ ws.settlementPolicy.usdtRate }}）
                </span>
                <span v-else style="font-size: 12px; color: var(--ink-2)">0 提现手续费 · 总部核验打款</span>
              </div>
              <span v-if="ws.totals.withdrawing" class="app-badge warn">打款处理中 ¥{{ money(ws.totals.withdrawing) }}</span>
            </div>
            <div class="contact-nudge" style="word-break: break-all">
              <span>
                提现账户：
                <template v-if="ws.shop.payout?.configured">
                  <strong v-if="ws.shop.payout.method === 'usdt'" class="tabular">{{ ws.shop.payout.usdtNetworkLabel }} · {{ ws.shop.payout.usdtAddress }}</strong>
                  <strong v-else class="tabular">支付宝 · {{ ws.shop.payout.alipayAccount }}（{{ ws.shop.payout.alipayName }}）</strong>
                </template>
                <span v-else style="color: var(--warn-ink)">尚未绑定，请先在右侧填写并保存您的收款账户</span>
              </span>
            </div>
            <form class="ws-form" @submit.prevent="submitWithdrawal">
              <div>
                <label>提现备注（选填）</label>
                <input v-model="withdrawNote" type="text" maxlength="200" placeholder="如：请转 Arbitrum USDT，谢谢" :disabled="!canSubmitWithdraw || busy" />
              </div>
              <button type="submit" class="ws-pill-btn is-primary lg" :disabled="!canSubmitWithdraw || busy">
                <Wallet :size="15" />{{ busy ? '正在提交…' : withdrawButtonLabel }}
              </button>
            </form>
          </section>

          <section class="app-panel" style="display: flex; flex-direction: column; gap: 12px">
            <div class="sale-top" style="align-items: center">
              <h2 style="margin: 0; font-size: 16px">提现收款账户绑定</h2>
              <span class="app-badge" :class="{ positive: ws.shop.payout?.configured }">
                {{ ws.shop.payout?.configured ? '已绑定' : '未绑定' }}
              </span>
            </div>
            <p style="margin: 0; font-size: 12.5px; color: var(--muted); line-height: 1.55">
              推荐使用 <strong>USDT（Arbitrum / BEP20 / TRC20）</strong> 结算；也可选择支付宝收款。此信息仅总部打款核验可见，绝不对外展示。
            </p>
            <form class="ws-form" @submit.prevent="savePayoutSettings">
              <div>
                <label>默认提现收款方式 *</label>
                <select v-model="payoutForm.method">
                  <option value="usdt">USDT 链上钱包收款（推荐 · 实时汇率折算）</option>
                  <option value="alipay">支付宝转账收款（需核对实名）</option>
                </select>
              </div>
              <template v-if="payoutForm.method === 'usdt'">
                <div>
                  <label>USDT 收款网络 *</label>
                  <select v-model="payoutForm.usdtNetwork">
                    <option v-for="net in ws.settlementPolicy?.networks || []" :key="net.key" :value="net.key">{{ net.label }}</option>
                  </select>
                </div>
                <div>
                  <label>USDT 钱包收款地址 *</label>
                  <input
                    v-model="payoutForm.usdtAddress"
                    type="text"
                    maxlength="80"
                    :placeholder="payoutForm.usdtNetwork === 'trc20' ? 'T 开头的 34 位 TRON 地址' : '0x 开头的 42 位 EVM 链地址'"
                  />
                </div>
              </template>
              <template v-else>
                <div class="grid-2">
                  <div>
                    <label>支付宝账号（手机号/邮箱）*</label>
                    <input v-model="payoutForm.alipayAccount" type="text" maxlength="100" placeholder="如 13800138000" />
                  </div>
                  <div>
                    <label>支付宝实名姓名 *</label>
                    <input v-model="payoutForm.alipayName" type="text" maxlength="40" placeholder="转账核对实名" />
                  </div>
                </div>
              </template>
              <div style="display: flex; justify-content: flex-end">
                <button type="submit" class="ws-pill-btn lg" :disabled="busy || !ws.canEdit">保存提现收款账户</button>
              </div>
            </form>
          </section>
        </div>

        <section class="app-panel">
          <h2 style="margin: 0 0 12px; font-size: 16px">提现申请与打款凭据 ({{ ws.withdrawals?.length || 0 }})</h2>
          <p v-if="!ws.withdrawals?.length" style="margin: 0; font-size: 13px; color: var(--muted)">暂无提现记录。</p>
          <div v-else class="sales-list">
            <article v-for="w in ws.withdrawals" :key="w.id" class="sale-card">
              <div class="sale-top">
                <div>
                  <strong class="tabular">
                    提现 ¥{{ money(w.netAmount) }}
                    <span v-if="w.estimatedUsdt" style="color: var(--accent)">（≈ {{ w.estimatedUsdt }} USDT）</span>
                  </strong>
                  <small class="tabular"> {{ w.id }} · 关联 {{ w.itemCount }} 笔订单 · {{ date(w.createdAt) }}</small>
                </div>
                <span class="app-badge" :class="{ positive: w.status === 'paid', warn: w.status === 'pending', danger: w.status === 'rejected' }">
                  {{ { pending: '待总部打款', paid: '已打款完成', rejected: '已驳回（余额已退回）' }[w.status] || w.status }}
                </span>
              </div>
              <div class="sale-nums tabular">
                <span>方式：{{ w.method === 'usdt' ? w.networkLabel : '支付宝' }}</span>
                <span>收款号：{{ w.account }}{{ w.accountName ? ` (${w.accountName})` : '' }}</span>
              </div>
              <div v-if="w.payoutReference" class="shop-ticket tabular" style="display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap">
                <span style="font-size: 12px">打款凭据（TxHash / 流水号）：<code>{{ w.payoutReference }}</code></span>
                <button type="button" class="ws-pill-btn sm" @click="copyPayoutRef(w.payoutReference)">
                  <component :is="copiedRef === w.payoutReference ? Check : Copy" :size="12" />
                  {{ copiedRef === w.payoutReference ? '已复制' : '复制凭据' }}
                </button>
              </div>
              <p v-if="w.reviewNote" style="margin: 6px 0 0; font-size: 12px; color: var(--muted)">总部说明：{{ w.reviewNote }}</p>
            </article>
          </div>
        </section>

        <section v-if="ws.ledger?.length" class="app-panel">
          <h2 style="margin: 0 0 12px; font-size: 16px">差价账本变动明细</h2>
          <div class="sales-list">
            <div v-for="l in ws.ledger.slice(0, 30)" :key="l.id" class="sale-card tabular" style="display: flex; align-items: center; justify-content: space-between; gap: 12px">
              <div>
                <strong>{{ ledgerKindLabel[l.kind] || l.kind }}</strong>
                <small style="color: var(--muted)"> · {{ l.order_id }} · {{ date(l.created_at) }}</small>
                <div style="font-size: 12px; color: var(--muted); margin-top: 2px">{{ l.note }}</div>
              </div>
              <strong :style="{ color: l.amount < 0 ? 'var(--danger-ink)' : l.kind === 'payout' ? 'var(--positive-ink)' : 'var(--ink)' }">
                {{ l.amount < 0 ? `-¥${money(-l.amount)}` : `¥${money(l.amount)}` }}
              </strong>
            </div>
          </div>
        </section>
      </div>

      <!-- TAB 3: Shop Settings & Contacts -->
      <section v-else class="app-panel form-panel">
        <h2 style="margin: 0 0 6px; font-size: 16px">修改店铺外观与专属联系方式</h2>
        <p style="margin: 0 0 14px; font-size: 12.5px; color: var(--muted)">
          填写的客服账号将直接展示在您的分店店招旁、侧边栏以及顶部「支持」弹窗内，不会展示总部联系方式。
        </p>
        <form class="ws-form" @submit.prevent="saveSettings">
          <div class="grid-2">
            <div>
              <label>分店名称 *</label>
              <input v-model="form.name" type="text" required maxlength="30" />
            </div>
            <div>
              <label>主题配色</label>
              <select v-model="form.theme">
                <option value="pine">松林深绿（Pine Emerald）</option>
                <option value="ocean">深海石板蓝（Ocean Slate）</option>
                <option value="terracotta">暖砂赤陶（Terracotta）</option>
              </select>
            </div>
          </div>
          <div>
            <label>自定义店铺 Logo HTTPS 图片地址（选填，留空默认使用专属 X 徽标）</label>
            <input v-model="form.logoUrl" type="url" maxlength="500" placeholder="https://..." />
          </div>
          <div>
            <label>店铺简介</label>
            <input v-model="form.description" type="text" maxlength="180" />
          </div>
          <div class="grid-2">
            <div>
              <label>Telegram 客服账号（选填）</label>
              <input v-model="form.contactTelegram" type="text" maxlength="60" placeholder="如 @your_tg 或 https://t.me/your_tg" />
            </div>
            <div>
              <label>客服微信号（选填）</label>
              <input v-model="form.contactWechat" type="text" maxlength="40" placeholder="客户点击可一键复制微信号" />
            </div>
          </div>
          <div class="grid-2">
            <div>
              <label>客服 QQ 号（选填）</label>
              <input v-model="form.contactQq" type="text" maxlength="20" placeholder="5–15 位纯数字 QQ 号" />
            </div>
            <div>
              <label>X (Twitter) 客服账号（选填）</label>
              <input v-model="form.contactX" type="text" maxlength="60" placeholder="如 @your_handle" />
            </div>
          </div>
          <div>
            <label>售后与客服说明</label>
            <input v-model="form.support" type="text" maxlength="180" placeholder="如在线时间、订单咨询须知等" />
          </div>
          <div style="display: flex; justify-content: flex-end">
            <button type="submit" class="ws-pill-btn is-primary lg" :disabled="busy || !ws.canEdit">保存店铺资料与联系方式</button>
          </div>
        </form>
      </section>
    </template>
  </div>
</template>

<style scoped>
.shop-ws {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.ws-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.ws-title-row {
  display: flex;
  align-items: center;
  gap: 11px;
}
.ws-head h1 {
  margin: 2px 0 0;
  font-size: clamp(18px, 2.2vw, 22px);
  font-weight: 720;
  letter-spacing: -0.025em;
}
.ws-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.ws-pill-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 34px;
  padding: 0 14px;
  border-radius: 999px;
  border: 1px solid var(--border-strong);
  background: var(--card);
  color: var(--ink-2);
  font-size: 12.5px;
  font-weight: 620;
  box-shadow: var(--btn-shadow);
  white-space: nowrap;
  transition: transform 0.14s ease, border-color 0.14s ease, background-color 0.14s ease, filter 0.14s ease;
}
.ws-pill-btn:hover:not(:disabled) {
  background: var(--surface);
  color: var(--ink);
}
.ws-pill-btn:active:not(:disabled) {
  transform: scale(0.97);
}
.ws-pill-btn.is-primary {
  background: linear-gradient(180deg, color-mix(in srgb, var(--accent-solid) 88%, #10b981) 0%, var(--accent-solid) 100%);
  border-color: transparent;
  color: var(--accent-ink);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.25), 0 2px 8px rgba(19, 104, 79, 0.22);
}
.ws-pill-btn.is-primary:hover:not(:disabled) {
  filter: brightness(1.06);
  background: linear-gradient(180deg, color-mix(in srgb, var(--accent-solid) 88%, #10b981) 0%, var(--accent-solid) 100%);
  color: var(--accent-ink);
}
.ws-pill-btn.sm {
  height: 29px;
  padding: 0 11px;
  font-size: 11.5px;
}
.ws-pill-btn.lg {
  height: 38px;
  padding: 0 18px;
  font-size: 13px;
}

.ws-toast {
  margin: 0;
}

.create-banner h2 {
  margin: 0 0 4px;
  font-size: 16.5px;
}
.create-banner p {
  margin: 0 0 14px;
  font-size: 12.5px;
  color: var(--muted);
}

.stats-row {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}
.stat-card {
  padding: 13px 15px;
}
.stat-card span {
  display: block;
  font-size: 11.5px;
  color: var(--muted);
  margin-bottom: 5px;
}
.stat-card strong {
  font-size: 18px;
  font-weight: 720;
}
.stat-sub {
  font-size: 11.5px;
  font-weight: 550;
  color: var(--muted);
}

.zero-listed-callout {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 13px 16px;
  border-radius: 14px;
  background: var(--positive-bg);
  border: 1px solid var(--positive-border);
}
.zl-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.zl-copy strong {
  font-size: 13.5px;
  color: var(--positive-ink);
}
.zl-copy span {
  font-size: 12px;
  color: var(--ink-2);
}

.contact-nudge {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 10px 14px;
  border-radius: 12px;
  background: var(--card-subtle);
  border: 1px solid var(--border-strong);
  font-size: 12px;
  color: var(--ink-2);
}
.contact-nudge > span {
  display: inline-flex;
  align-items: center;
  gap: 7px;
}

.ws-tabs-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.capsule-seg {
  border-radius: 999px;
  padding: 3px;
}
.capsule-seg > button {
  border-radius: 999px;
}
.shop-url-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 12px;
  border-radius: 999px;
  background: var(--card);
  border: 1px solid var(--border-strong);
  font-size: 12px;
  font-weight: 600;
  color: var(--accent);
}

.pricing-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.pricing-toolbar {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.pt-left h2 {
  margin: 0 0 4px;
  font-size: 16.5px;
  font-weight: 700;
}
.pt-left p {
  margin: 0;
  font-size: 12px;
  color: var(--muted);
}

.batch-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 9px 12px;
  border-radius: 12px;
  background: var(--card-subtle);
  border: 1px solid var(--border);
}
.batch-chips {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.batch-label {
  font-size: 11.5px;
  font-weight: 650;
  color: var(--muted);
}
.batch-chip {
  height: 27px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid var(--border-strong);
  background: var(--card);
  font-size: 11.5px;
  font-weight: 600;
  color: var(--ink-2);
  transition: all 0.14s ease;
}
.batch-chip:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--accent);
}
.batch-chip.is-muted {
  color: var(--muted);
}
.ws-search-input {
  width: 220px !important;
  min-height: 32px !important;
  border-radius: 999px !important;
  padding: 4px 12px !important;
  font-size: 12px !important;
}

.pricing-groups,
.sales-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.pricing-prod,
.sale-card {
  padding: 12px 14px;
  border-radius: 12px;
  border: 1px solid var(--border);
  background: var(--card-subtle);
}
.prod-title-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}
.prod-title-bar h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 680;
}
.pricing-sku-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 0;
  border-top: 1px solid var(--border);
  flex-wrap: wrap;
}
.pricing-sku-row.is-disabled {
  opacity: 0.55;
}
.sku-toggle {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  flex: 1;
  min-width: 190px;
  cursor: pointer;
}
.sku-toggle input {
  margin-top: 2px;
}
.sku-name-col {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.sku-name-col strong {
  font-size: 13px;
  font-weight: 640;
  line-height: 1.35;
}
.sku-name-col small {
  font-size: 11.5px;
  color: var(--muted);
}
.sku-name-col small b {
  color: var(--ink);
}

.price-edit-right {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}
.earn-pill {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--positive-bg);
  color: var(--positive-ink);
  font-size: 11px;
  font-weight: 660;
  white-space: nowrap;
}
.earn-pill.is-neg {
  background: var(--danger-bg);
  color: var(--danger-ink);
}
.price-input-cell {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 600;
}
.sku-price-input {
  width: 96px !important;
  min-height: 32px !important;
  padding: 4px 8px !important;
  border-radius: 8px !important;
  font-weight: 650;
  text-align: right;
}

.sticky-save-bar {
  position: sticky;
  bottom: 10px;
  z-index: 15;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 15px;
  border-radius: 999px;
  background: var(--glass-bg);
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  border: 1px solid var(--border-strong);
  box-shadow: var(--menu-shadow);
  font-size: 12.5px;
  transition: border-color 0.16s ease, box-shadow 0.16s ease;
}
.sticky-save-bar.is-dirty {
  border-color: color-mix(in srgb, var(--accent-solid) 42%, var(--border-strong));
}
.dirty-hint {
  font-style: normal;
  font-weight: 620;
  color: var(--warn-ink);
  margin-left: 4px;
}

.ws-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.ws-form label {
  display: block;
  font-size: 12.5px;
  font-weight: 600;
  margin-bottom: 5px;
}
.grid-2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
.payout-split-grid {
  display: grid;
  grid-template-columns: 1.05fr 1fr;
  gap: 14px;
  align-items: start;
}
@media (max-width: 860px) {
  .payout-split-grid {
    grid-template-columns: 1fr;
  }
}
.sale-top {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.sale-top small {
  color: var(--muted);
}
.sale-nums {
  margin-top: 8px;
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  font-size: 12px;
  color: var(--ink-2);
}
.shop-ticket {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--border);
}
.reply-inline {
  display: flex;
  gap: 8px;
}

@media (max-width: 680px) {
  .stats-row {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  .stat-card {
    padding: 10px 11px;
  }
  .stat-card strong {
    font-size: 15px;
  }
  .stat-sub {
    display: block;
    margin-top: 2px;
  }
  .grid-2 {
    grid-template-columns: 1fr;
  }
  .ws-search-input {
    width: 100% !important;
  }
  .sticky-save-bar {
    border-radius: 14px;
    padding: 10px 12px;
  }
}
</style>
