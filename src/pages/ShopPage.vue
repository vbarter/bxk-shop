<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import {
  ArrowRight, BookOpen, Check, ClipboardList, LayoutGrid,
  LifeBuoy, MessageCircle, Search, ShieldCheck, Sparkles, Store, X,
} from '@lucide/vue'
import StoreLayout from '../components/app/StoreLayout.vue'
import AsyncState from '../components/app/AsyncState.vue'
import BrandMark from '../components/app/BrandMark.vue'
import AgentShopWorkspace from '../components/app/AgentShopWorkspace.vue'
import { api, session, type Category, type Package, type Product, type Shop } from '../lib/api'
import { formatShortYuan, groupCatalogProducts, type ProductGroup } from '../lib/catalog-groups'
import { applySeoMeta } from '../lib/seo-head'
import { trackEvent } from '../lib/tracker'
import { primeShopCache } from '../lib/shop-context'

const route = useRoute()
const layoutRef = ref<InstanceType<typeof StoreLayout>>()
const shop = ref<Shop>()
const products = ref<Product[]>([])
const upstreamCategories = ref<Category[]>([])
const loading = ref(true)
const error = ref('')

const activeCate = ref<string | number>('all')
const onlyAvailable = ref(false)
const query = ref('')
const showManagePanel = ref(false)
const copiedKey = ref('')
let copyTimer: ReturnType<typeof setTimeout> | undefined

async function copyContactText(key: string, val: string, label: string) {
  clearTimeout(copyTimer)
  try {
    await navigator.clipboard.writeText(val)
    copiedKey.value = key
    trackEvent({
      eventType: 'support_click',
      eventName: `分店(${shop.value?.slug || ''})复制客服 ${label}`,
      category: 'agent',
    })
    copyTimer = setTimeout(() => { copiedKey.value = '' }, 2000)
  } catch {}
}

onUnmounted(() => clearTimeout(copyTimer))

const groups = computed(() => groupCatalogProducts(products.value))

const categoryNav = computed(() => {
  const counts = new Map<number, number>()
  const firstLogo = new Map<number, string>()
  for (const g of groups.value) {
    for (const cid of g.cateIds) {
      counts.set(cid, (counts.get(cid) || 0) + 1)
      if (!firstLogo.get(cid) && g.leadProduct.logo) {
        firstLogo.set(cid, g.leadProduct.logo)
      }
    }
  }

  const dynamic = upstreamCategories.value
    .filter(c => (counts.get(c.cateId) || 0) > 0)
    .map(c => ({
      id: c.cateId,
      label: c.name,
      logo: (c.pic && (c.pic.startsWith('/') || c.pic.startsWith('https://')) ? c.pic : '') || firstLogo.get(c.cateId) || '',
      count: counts.get(c.cateId) || 0,
    }))

  if (!dynamic.length) {
    const fallback = new Map<number, { id: number; label: string; logo: string; count: number }>()
    for (const g of groups.value) {
      const cid = g.leadProduct.cateId
      const cur = fallback.get(cid)
      if (cur) cur.count++
      else fallback.set(cid, { id: cid, label: g.leadProduct.category, logo: g.leadProduct.logo, count: 1 })
    }
    return [{ id: 'all' as const, label: '全部商品', logo: '', count: groups.value.length }, ...fallback.values()]
  }
  return [{ id: 'all' as const, label: '全部商品', logo: '', count: groups.value.length }, ...dynamic]
})

const inStockOption = (p: Product, k: Package) => !p.listingOnly && p.upstreamStatus === 'on_sale' && k.available !== false && k.price != null && k.stock > 0
const groupInStock = (g: ProductGroup) => g.options.some(o => inStockOption(o.product, o.pack))
const groupCanOrder = (g: ProductGroup) => Boolean(shop.value?.available && session.orderingOpen && groupInStock(g))
const groupAvailabilityText = (g: ProductGroup) => {
  if (!shop.value?.available) return '本店暂停接单'
  if (!groupInStock(g)) return '暂时缺货'
  return session.orderingOpen ? '可下单' : '即将开放下单'
}

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  return groups.value.filter(g => {
    const matchCate = activeCate.value === 'all' || g.cateIds.includes(Number(activeCate.value))
    const matchStock = !onlyAvailable.value || groupInStock(g)
    const matchQuery = !q || g.searchText.includes(q)
    return matchCate && matchStock && matchQuery
  })
})

const currentTitle = computed(() => categoryNav.value.find(c => c.id === activeCate.value)?.label || '全部商品')

function groupDetailLink(g: ProductGroup) {
  const target = (activeCate.value !== 'all' ? g.options.find(o => o.product.cateId === Number(activeCate.value)) : null) || g.options[0]
  return { path: `/s/${shop.value?.slug}/products/${target.product.id}`, query: { package: target.pack.id } }
}

function selectCategory(id: string | number) {
  activeCate.value = id
  const catalogEl = document.getElementById('shop-catalog')
  if (catalogEl && catalogEl.getBoundingClientRect().top < 60) {
    catalogEl.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
}

function brandWordmark(p: Product) {
  const s = `${p.provider} ${p.name}`.toLowerCase()
  if (s.includes('openai') || s.includes('chatgpt') || s.includes('gpt')) return 'ChatGPT'
  if (s.includes('anthropic') || s.includes('claude') || s.includes('cluade')) return 'Claude'
  if (s.includes('gemini')) return 'Gemini'
  if (s.includes('grok') || s.includes('xai') || p.provider.startsWith('X')) return 'Grok · X'
  if (!p.needBuyerInfo || s.includes('兑换') || s.includes('礼品卡')) return 'API 兑换卡'
  return p.provider.length <= 10 ? p.provider : 'AI 服务'
}

function coverTheme(p: Product) {
  const s = `${p.provider} ${p.name}`.toLowerCase()
  if (s.includes('openai') || s.includes('chatgpt') || s.includes('gpt')) return 'theme-pine'
  if (s.includes('anthropic') || s.includes('claude') || s.includes('cluade')) return 'theme-amber'
  if (s.includes('gemini')) return 'theme-ocean'
  if (s.includes('grok') || s.includes('xai') || p.provider.startsWith('X')) return 'theme-indigo'
  return 'theme-ocean'
}

const hasConfiguredContacts = computed(() => {
  const c = shop.value?.contacts
  return Boolean(c?.telegram || c?.wechat || c?.qq || c?.x)
})

const canManageThisShop = computed(() => Boolean(
  shop.value?.isOwner && session.user?.role === 'agent' && session.user?.agentStatus === 'approved'
))

async function refreshStorefrontQuietly() {
  const slug = String(route.params.slug || '')
  if (!slug) return
  try {
    const res = await api<{ shop: Shop; products: Product[] }>('/shops/' + encodeURIComponent(slug))
    shop.value = res.shop
    primeShopCache(res.shop)
    products.value = res.products
  } catch {}
}

async function load() {
  loading.value = true
  error.value = ''
  activeCate.value = 'all'
  try {
    const slug = String(route.params.slug || '')
    const [cats, res] = await Promise.all([
      api<Category[]>('/categories').catch(() => [] as Category[]),
      api<{ shop: Shop; products: Product[] }>('/shops/' + encodeURIComponent(slug)),
    ])
    upstreamCategories.value = cats
    shop.value = res.shop
    primeShopCache(res.shop)
    products.value = res.products
    if (route.query.manage === '1' && res.shop.isOwner) {
      showManagePanel.value = true
    }
    applySeoMeta({
      title: `${res.shop.name} · XBuding 认证分店`,
      description: res.shop.description || `${res.shop.name} 精选 AI 订阅代充与自动发卡商城`,
      canonicalPath: `/s/${encodeURIComponent(res.shop.slug)}`,
    })
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    loading.value = false
  }
}

onMounted(load)
watch(() => route.params.slug, load)
watch(() => session.user?.id, () => { void refreshStorefrontQuietly() })
</script>

<template>
  <StoreLayout ref="layoutRef" :shop="shop">
    <div class="app-container market-page">
      <AsyncState :loading="loading" :error="error" @retry="load" />

      <template v-if="shop && !loading && !error">
        <!-- Top Frosted Sub-Shop Intro Strip with Inline Contacts & Shortcuts -->
        <section class="market-intro">
          <div class="intro-left">
            <img v-if="shop.logoUrl" :src="shop.logoUrl" alt="" class="hero-logo" referrerpolicy="no-referrer" />
            <BrandMark v-else :size="44" class="hero-brand-mark" />

            <div class="intro-copy">
              <div class="intro-title-line">
                <h1>{{ shop.name }}</h1>
                <span v-if="shop.available" class="intro-pill">认证分店 · 自动派单</span>
                <span v-else class="sw-muted-pill">暂停接单</span>
              </div>

              <div class="intro-sub-row">
                <p>{{ shop.description || '官方正规渠道直充，全程零密码接触，自动发卡随时查单。' }}</p>
                <span class="intro-sep" aria-hidden="true" />

                <div class="intro-contacts" aria-label="本店客服">
                  <a
                    v-if="shop.contacts?.telegram"
                    :href="`https://t.me/${shop.contacts.telegram.replace(/^@+/, '')}`"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="contact-chip"
                    title="点击打开 Telegram 联系店主"
                  >
                    <img src="/brands/telegram.svg" alt="" width="13" height="13" />
                    <span>TG {{ shop.contacts.telegram }}</span>
                  </a>

                  <button
                    v-if="shop.contacts?.wechat"
                    type="button"
                    class="contact-chip"
                    :class="{ 'is-copied': copiedKey === 'wechat' }"
                    title="点击复制店主微信号"
                    @click="copyContactText('wechat', shop.contacts.wechat, '微信')"
                  >
                    <b class="wechat-dot">微</b>
                    <span class="tabular">{{ copiedKey === 'wechat' ? '已复制微信' : `微信 ${shop.contacts.wechat}` }}</span>
                    <Check v-if="copiedKey === 'wechat'" :size="11" />
                  </button>

                  <button
                    v-if="shop.contacts?.qq"
                    type="button"
                    class="contact-chip"
                    :class="{ 'is-copied': copiedKey === 'qq' }"
                    title="点击复制店主 QQ 号"
                    @click="copyContactText('qq', shop.contacts.qq, 'QQ')"
                  >
                    <img src="/brands/qq.svg" alt="" width="13" height="13" />
                    <span class="tabular">{{ copiedKey === 'qq' ? '已复制 QQ' : `QQ ${shop.contacts.qq}` }}</span>
                    <Check v-if="copiedKey === 'qq'" :size="11" />
                  </button>

                  <a
                    v-if="shop.contacts?.x"
                    :href="`https://x.com/${shop.contacts.x.replace(/^@+/, '')}`"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="contact-chip"
                    title="点击打开 X 联系店主"
                  >
                    <img src="/brands/x.svg" alt="" width="12" height="12" />
                    <span>{{ shop.contacts.x }}</span>
                  </a>

                  <button
                    v-if="!hasConfiguredContacts"
                    type="button"
                    class="contact-chip"
                    title="查看本店售后与客服说明"
                    @click="layoutRef?.openContact()"
                  >
                    <MessageCircle :size="12.5" />
                    <span>联系本店客服</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div class="market-shortcuts" :class="{ 'has-agent-manage': canManageThisShop }">
            <button
              v-if="canManageThisShop"
              type="button"
              class="shortcut-card is-agent"
              :class="{ 'is-open': showManagePanel }"
              @click="showManagePanel = !showManagePanel"
            >
              <span class="shortcut-icon"><Store :size="16" /></span>
              <span class="shortcut-copy">
                <strong>{{ showManagePanel ? '收起上架与改价' : '商品上架与改价' }}</strong>
                <small>{{ showManagePanel ? '保存后下方列表实时生效' : '一键同步主站 · 站内直接改价' }}</small>
              </span>
              <X v-if="showManagePanel" :size="14" class="shortcut-arrow" />
              <ArrowRight v-else :size="14" class="shortcut-arrow" />
            </button>
            <RouterLink :to="`/s/${encodeURIComponent(shop.slug)}/orders`" class="shortcut-card">
              <span class="shortcut-icon"><ClipboardList :size="16" /></span>
              <span class="shortcut-copy">
                <strong>订单查询</strong>
                <small>邮箱＋密码免登录查单</small>
              </span>
              <ArrowRight :size="14" class="shortcut-arrow" />
            </RouterLink>
            <RouterLink :to="`/s/${encodeURIComponent(shop.slug)}/help#guide`" class="shortcut-card">
              <span class="shortcut-icon"><BookOpen :size="16" /></span>
              <span class="shortcut-copy">
                <strong>充值教程</strong>
                <small>Session 秒充与使用说明</small>
              </span>
              <ArrowRight :size="14" class="shortcut-arrow" />
            </RouterLink>
          </div>
        </section>

        <!-- Inline Sub-Shop Management Drawer (Zero jump to Main Site; live-refreshes shop products on save!) -->
        <section v-if="canManageThisShop && showManagePanel" class="inline-shop-manage">
          <AgentShopWorkspace
            embedded
            inline-in-shop
            @saved="refreshStorefrontQuietly"
            @close="showManagePanel = false"
          />
        </section>

        <AsyncState v-if="!groups.length" empty="本店暂未上架可售规格，或正在休息调整中" />

        <!-- Full Left-Right Category Sidebar + Product Grid Layout -->
        <div v-else id="shop-catalog" class="market-catalog">
          <aside class="market-sidebar">
            <div class="sidebar-sticky">
              <h2>商品分类 <span /></h2>

              <nav aria-label="本店商品分类">
                <button
                  v-for="c in categoryNav"
                  :key="String(c.id)"
                  type="button"
                  :class="{ active: activeCate === c.id }"
                  :aria-pressed="activeCate === c.id"
                  @click="selectCategory(c.id)"
                >
                  <span class="category-icon">
                    <LayoutGrid v-if="!c.logo" :size="20" />
                    <img v-else :src="c.logo" alt="" width="19" height="19" decoding="async" referrerpolicy="no-referrer" />
                  </span>
                  <span class="category-label">{{ c.label }}</span>
                  <small class="tabular">{{ c.count }}</small>
                </button>
              </nav>

              <div class="sidebar-help">
                <ShieldCheck :size="20" />
                <strong>轻松购买，安心查询</strong>
                <p>{{ shop.support || '查询密码仅用于核对本笔订单，请勿填写邮箱或平台登录密码。' }}</p>
                <button type="button" class="sidebar-contact-btn" @click="layoutRef?.openContact()">
                  联系本店客服 <ArrowRight :size="13" />
                </button>
              </div>
            </div>
          </aside>

          <section class="market-list" aria-labelledby="shop-market-title">
            <header class="market-list-heading">
              <div class="heading-left">
                <h2 id="shop-market-title">{{ currentTitle }}</h2>
                <span class="sw-live-pill tabular" aria-live="polite">
                  {{ filtered.length }} 件商品
                </span>
              </div>

              <div class="heading-right">
                <div class="sw-segmented" role="group" aria-label="库存筛选">
                  <button type="button" :class="{ active: !onlyAvailable }" @click="onlyAvailable = false">全部</button>
                  <button type="button" :class="{ active: onlyAvailable }" @click="onlyAvailable = true">仅看现货</button>
                </div>

                <form class="market-search" role="search" @submit.prevent>
                  <Search :size="15" class="search-icon" />
                  <input
                    v-model="query"
                    type="search"
                    class="bare-input"
                    aria-label="搜索本店商品"
                    placeholder="搜索 ChatGPT、Claude、Grok…"
                  />
                  <button v-if="query" type="button" class="clear-btn" aria-label="清空搜索" @click="query = ''">
                    <X :size="14" />
                  </button>
                </form>
              </div>
            </header>

            <AsyncState
              v-if="!filtered.length"
              empty="没有找到匹配的商品规格"
            >
              <button type="button" class="app-btn secondary sm" @click="activeCate = 'all'; onlyAvailable = false; query = ''">
                查看本店全部商品
              </button>
            </AsyncState>

            <div v-else class="market-grid">
              <article
                v-for="(g, idx) in filtered"
                :key="g.key"
                class="market-card"
                :style="{ '--card-idx': Math.min(idx, 11) }"
              >
                <RouterLink
                  class="market-art"
                  :class="coverTheme(g.leadProduct)"
                  :to="groupDetailLink(g)"
                  :aria-label="'查看 ' + g.title"
                >
                  <span class="art-sheen" aria-hidden="true" />
                  <span v-if="g.savings" class="art-save-pill tabular">
                    <Sparkles :size="10" class="save-spark" />
                    <span class="save-txt-full">比官网省 ¥{{ formatShortYuan(g.savings.savedCents) }}</span>
                    <span class="save-txt-compact">省 ¥{{ formatShortYuan(g.savings.savedCents) }}</span>
                  </span>

                  <span class="art-glass-tile">
                    <img
                      :src="g.leadProduct.logo"
                      :alt="brandWordmark(g.leadProduct)"
                      width="34"
                      height="34"
                      :loading="idx < 6 ? 'eager' : 'lazy'"
                      decoding="async"
                      referrerpolicy="no-referrer"
                    />
                  </span>
                  <strong>{{ brandWordmark(g.leadProduct) }}</strong>
                  <span class="art-spec-pill">{{ g.coverBadge }}</span>
                </RouterLink>

                <div class="market-card-copy">
                  <h3>
                    <RouterLink :to="groupDetailLink(g)">{{ g.cardTitle }}</RouterLink>
                  </h3>
                  <p class="card-sub">{{ g.cardFeature }}</p>
                  <div class="card-badges">
                    <span class="sw-account-tag is-capsule" :class="`is-${g.accountTag.kind}`">{{ g.accountTag.label }}</span>
                    <span v-if="groupCanOrder(g)" class="sw-live-pill is-capsule">{{ g.deliveryBadge }}</span>
                    <span v-else class="sw-muted-pill is-capsule">补货暂停</span>
                    <span v-if="g.options.length > 1" class="sw-muted-pill is-capsule tabular">{{ g.options.length }} 款可选</span>
                  </div>
                </div>

                <footer class="market-card-footer">
                  <div class="price-stack">
                    <strong v-if="g.minPrice != null" class="market-price tabular">
                      <small>¥</small>{{ formatShortYuan(g.minPrice) }}<em v-if="g.minPrice !== g.maxPrice" class="price-from">起</em>
                    </strong>
                    <strong v-else class="market-pending">价格待确认</strong>

                    <div v-if="g.savings" class="official-compare tabular">
                      <s>{{ g.savings.officialLabel }}</s>
                      <b>省{{ g.savings.savedPct }}%</b>
                    </div>
                    <span v-else class="market-availability" :class="{ preview: !groupCanOrder(g) }">
                      <i />{{ groupAvailabilityText(g) }}
                    </span>
                  </div>

                  <RouterLink :to="groupDetailLink(g)" class="card-capsule-btn" :class="{ 'is-muted': !groupCanOrder(g) }">
                    <span class="cta-text-desktop">{{ groupCanOrder(g) ? (g.options.length > 1 ? '选择规格' : '立即下单') : '查看详情' }}</span>
                    <span class="cta-text-mobile">{{ groupCanOrder(g) ? (g.options.length > 1 ? '选规格' : '下单') : '详情' }}</span>
                    <ArrowRight :size="13" class="cta-arrow" />
                  </RouterLink>
                </footer>
              </article>
            </div>
          </section>
        </div>

        <!-- Bottom 3-Column Service Assurances -->
        <section class="market-assurances" aria-label="服务承诺">
          <div class="assurance-item">
            <ShieldCheck :size="20" />
            <span>
              <strong>无需注册，零密码接触</strong>
              <small>联系邮箱与独立查单密码即可创建订单</small>
            </span>
          </div>
          <div class="assurance-item">
            <ClipboardList :size="20" />
            <span>
              <strong>自动派单，进度留档</strong>
              <small>链上确认后自动推送供货网关，卡密随时可查</small>
            </span>
          </div>
          <button type="button" class="assurance-item is-link" style="text-align: left" @click="layoutRef?.openContact()">
            <LifeBuoy :size="20" />
            <span>
              <strong>本店专属售后与工单支持</strong>
              <small>{{ shop.support ? shop.support.slice(0, 32) : '点击查看店主联系方式或提交订单工单' }}</small>
            </span>
            <ArrowRight :size="15" style="margin-left: auto; flex-shrink: 0" />
          </button>
        </section>
      </template>
    </div>
  </StoreLayout>
</template>

<style scoped>
.market-page {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.market-intro {
  position: relative;
  overflow: hidden;
  isolation: isolate;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 20px;
  padding: 14px 20px;
  background:
    radial-gradient(360px 120px at 8% 0%, rgba(16, 185, 129, 0.09), transparent 72%),
    radial-gradient(320px 120px at 88% 100%, rgba(56, 189, 248, 0.08), transparent 72%),
    var(--card);
  border: 1px solid var(--border);
  border-radius: var(--r-xl);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.72), var(--panel-shadow);
}
[data-theme="dark"] .market-intro {
  background:
    radial-gradient(380px 130px at 8% 0%, rgba(16, 185, 129, 0.12), transparent 74%),
    radial-gradient(340px 130px at 88% 100%, rgba(56, 189, 248, 0.08), transparent 74%),
    var(--card);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06);
}

.intro-left {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}

.hero-logo,
.hero-fallback {
  width: 46px;
  height: 46px;
  border-radius: 12px;
  object-fit: contain;
  background: var(--accent-solid);
  color: var(--accent-ink);
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
}

.intro-copy {
  min-width: 0;
}

.intro-title-line {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.intro-copy h1 {
  margin: 0;
  font-size: clamp(18px, 1.9vw, 21px);
  font-weight: 720;
  letter-spacing: -0.03em;
  line-height: 1.25;
  color: var(--ink);
}

.intro-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--positive-bg);
  border: 1px solid var(--positive-border);
  color: var(--positive-ink);
  font-size: 11px;
  font-weight: 650;
}

.intro-sub-row {
  margin-top: 6px;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.intro-copy p {
  margin: 0;
  font-size: 12.5px;
  color: var(--muted);
  line-height: 1.5;
}
.intro-sep {
  width: 1px;
  height: 12px;
  background: var(--border-strong);
}
.intro-contacts {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.contact-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 8.5px;
  border-radius: 999px;
  background: var(--card-subtle);
  border: 1px solid var(--border-strong);
  color: var(--ink-2);
  font-size: 11.5px;
  font-weight: 580;
  transition: all 0.14s ease;
}
.contact-chip:hover,
.contact-chip.is-copied {
  border-color: var(--accent);
  background: var(--positive-bg);
  color: var(--positive-ink);
}
.wechat-dot {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #07c160;
  color: #ffffff;
  font-size: 9px;
  font-weight: 700;
  display: inline-grid;
  place-items: center;
}

.market-shortcuts {
  display: flex;
  gap: 9px;
  flex-shrink: 0;
}

.shortcut-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 13px;
  background: rgba(255, 255, 255, 0.68);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.85), var(--btn-shadow);
  transition: background-color 0.14s ease, border-color 0.14s ease, transform 0.14s ease;
}
[data-theme="dark"] .shortcut-card {
  background: rgba(255, 255, 255, 0.045);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06);
}
.shortcut-card:hover {
  background: var(--card);
  border-color: var(--accent-border);
  transform: translateY(-1px);
}
.shortcut-card.is-agent {
  border-color: var(--positive-border);
  background: color-mix(in srgb, var(--positive-bg) 52%, var(--card));
  text-align: left;
  cursor: pointer;
}
.shortcut-card.is-agent.is-open {
  border-color: var(--accent-solid);
  background: var(--card);
  box-shadow: var(--panel-shadow);
}
.inline-shop-manage {
  padding: 18px 20px;
  border-radius: var(--r-xl);
  background: var(--card);
  border: 1px solid color-mix(in srgb, var(--accent-solid) 22%, var(--border-strong));
  box-shadow: var(--panel-shadow);
}
[data-theme="dark"] .shortcut-card.is-agent {
  border-color: rgba(16, 185, 129, 0.35);
  background: rgba(16, 185, 129, 0.08);
}
.shortcut-icon {
  width: 32px;
  height: 32px;
  border-radius: 9px;
  background: var(--logo-medallion-bg);
  border: 1px solid var(--logo-medallion-border);
  box-shadow: var(--logo-medallion-sm-shadow);
  color: var(--positive-ink);
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
}
.shortcut-card strong {
  display: block;
  font-size: 12.5px;
  font-weight: 660;
  color: var(--ink);
  line-height: 1.2;
}
.shortcut-card small {
  display: block;
  font-size: 10.5px;
  color: var(--muted);
  margin-top: 2px;
}
.shortcut-arrow {
  color: var(--muted);
}

/* Left-Right Catalog Container */
.market-catalog {
  display: grid;
  grid-template-columns: 256px minmax(0, 1fr);
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--r-xl);
  box-shadow: var(--panel-shadow);
  min-height: 560px;
  scroll-margin-top: 76px;
}

.market-sidebar {
  padding: 22px 13px;
  border-right: 1px solid var(--border);
  border-radius: calc(var(--r-xl) - 1px) 0 0 calc(var(--r-xl) - 1px);
  background:
    radial-gradient(240px 180px at 0% 0%, color-mix(in srgb, var(--accent-solid) 3.2%, transparent), transparent 72%),
    linear-gradient(180deg, #fafcfe 0%, #f8fafc 56%, #f6f9fc 100%);
  box-shadow: inset 0 1px 0 #ffffff;
}

[data-theme="dark"] .market-sidebar {
  border-right-color: var(--border);
  background:
    radial-gradient(240px 180px at 0% 0%, color-mix(in srgb, var(--accent-solid) 12%, transparent), transparent 74%),
    linear-gradient(180deg, #111216 0%, #101014 56%, #0f0f13 100%);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.045);
}

.sidebar-sticky {
  position: sticky;
  top: 76px;
  display: flex;
  flex-direction: column;
  max-height: calc(100dvh - 96px);
  overflow-y: auto;
  scrollbar-width: thin;
}

.market-sidebar h2 {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 15.5px;
  font-weight: 680;
  margin: 2px 10px 16px;
  color: var(--ink);
}
.market-sidebar h2 > span {
  width: 15px;
  height: 3.5px;
  border-radius: 3px;
  background: var(--accent-solid);
}

.market-sidebar nav {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.market-sidebar nav button {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 46px;
  width: 100%;
  padding: 7px 10px;
  border-radius: 12px;
  border: 1px solid transparent;
  background: transparent;
  font-size: 12.5px;
  font-weight: 540;
  text-align: left;
  color: var(--ink-2);
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    color 0.16s ease,
    box-shadow 0.18s ease,
    transform 0.16s ease;
}
.market-sidebar nav button:hover {
  background: rgba(255, 255, 255, 0.94);
  border-color: rgba(15, 23, 42, 0.045);
  color: var(--ink);
  box-shadow:
    0 4px 12px -3px rgba(15, 23, 42, 0.055),
    0 1px 2px rgba(15, 23, 42, 0.03);
}
[data-theme="dark"] .market-sidebar nav button:hover {
  background: rgba(255, 255, 255, 0.045);
  border-color: rgba(255, 255, 255, 0.07);
  box-shadow: none;
}
.market-sidebar nav button.active {
  background: #ffffff;
  border-color: rgba(15, 23, 42, 0.065);
  color: var(--ink);
  font-weight: 660;
  box-shadow:
    0 8px 20px -6px rgba(15, 23, 42, 0.095),
    0 2px 5px -1px rgba(15, 23, 42, 0.045),
    inset 0 1px 0 #ffffff;
}
[data-theme="dark"] .market-sidebar nav button.active {
  background: var(--surface);
  border-color: color-mix(in srgb, var(--accent-solid) 32%, var(--border-strong));
  box-shadow:
    0 6px 16px rgba(0, 0, 0, 0.36),
    inset 0 1px 0 rgba(255, 255, 255, 0.06);
}

.category-icon {
  display: inline-grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 10px;
  background: #ffffff;
  border: 1px solid var(--logo-medallion-border);
  box-shadow: var(--logo-medallion-sm-shadow);
  color: var(--accent);
  flex-shrink: 0;
  transition: transform 0.16s ease, box-shadow 0.16s ease;
}
.market-sidebar nav button:hover .category-icon {
  transform: scale(1.05);
}
[data-theme="dark"] .category-icon {
  background: var(--logo-medallion-bg);
  border-color: var(--logo-medallion-border);
  box-shadow: var(--logo-medallion-sm-shadow);
}
.market-sidebar nav button.active .category-icon {
  background: linear-gradient(180deg, #ffffff 0%, color-mix(in srgb, var(--accent-solid) 8%, #ffffff) 100%);
  border-color: color-mix(in srgb, var(--accent-solid) 20%, var(--border));
  box-shadow: var(--logo-medallion-sm-shadow);
}
.category-icon img {
  width: 19px;
  height: 19px;
  object-fit: contain;
}
.category-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.market-sidebar nav button > small {
  margin-left: auto;
  padding: 1.5px 7px;
  min-width: 23px;
  border-radius: 999px;
  border: 1px solid rgba(15, 23, 42, 0.06);
  background: #ffffff;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.035);
  color: var(--muted);
  font-size: 11px;
  font-weight: 600;
  text-align: center;
}
[data-theme="dark"] .market-sidebar nav button > small {
  background: rgba(255, 255, 255, 0.05);
  border-color: rgba(255, 255, 255, 0.08);
  box-shadow: none;
}
.market-sidebar nav button.active > small {
  background: color-mix(in srgb, var(--accent-solid) 11%, var(--card));
  border-color: color-mix(in srgb, var(--accent-solid) 20%, transparent);
  box-shadow: none;
  color: var(--accent);
}

.sidebar-help {
  margin: 20px 2px 0;
  padding: 14px 13px;
  border-radius: 13px;
  background: #ffffff;
  border: 1px solid rgba(15, 23, 42, 0.055);
  box-shadow:
    0 6px 16px -6px rgba(15, 23, 42, 0.06),
    0 1px 3px rgba(15, 23, 42, 0.03),
    inset 0 1px 0 #ffffff;
  color: var(--accent);
}
[data-theme="dark"] .sidebar-help {
  background: rgba(255, 255, 255, 0.03);
  border-color: rgba(255, 255, 255, 0.07);
  box-shadow: none;
}
.sidebar-help strong {
  display: block;
  font-size: 12.5px;
  font-weight: 650;
  margin: 9px 0 5px;
  color: var(--ink);
}
.sidebar-help p {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.7;
  color: var(--muted);
}
.sidebar-contact-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 600;
  color: var(--accent);
  margin-top: 12px;
}
.sidebar-contact-btn:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}

/* Right Main Catalog List */
.market-list {
  min-width: 0;
  padding: 24px;
}
.market-list-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin: 0 0 20px;
  flex-wrap: wrap;
}
.heading-left {
  display: flex;
  align-items: center;
  gap: 10px;
}
.heading-left h2 {
  margin: 0;
  font-size: 19px;
  font-weight: 700;
  letter-spacing: -0.025em;
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--ink);
}
.heading-left h2::before {
  content: "";
  width: 4px;
  height: 18px;
  border-radius: 3px;
  background: var(--accent-solid);
}
.heading-right {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.heading-right :deep(.sw-segmented),
.heading-right .sw-segmented {
  border-radius: 999px;
  padding: 3px;
}
.heading-right .sw-segmented > button {
  border-radius: 999px;
  padding: 4px 14px;
}

.market-search {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 14px;
  border-radius: 999px;
  border: 1px solid var(--border-strong);
  background: var(--card-subtle);
  min-height: 35px;
  width: 268px;
  color: var(--muted);
  transition: border-color 180ms ease, box-shadow 180ms ease, background-color 180ms ease;
}
.market-search:focus-within {
  background: var(--card);
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--focus-ring);
}
.search-icon {
  flex-shrink: 0;
  color: var(--muted);
}
.market-search .bare-input {
  flex: 1;
  width: 100%;
  min-width: 0;
  min-height: 32px;
  border: 0;
  background: transparent;
  outline: 0;
  padding: 4px 0;
  font-family: inherit;
  font-size: 12.5px;
  color: var(--ink);
}
.clear-btn {
  width: 20px;
  height: 20px;
  border-radius: 999px;
  display: inline-grid;
  place-items: center;
  color: var(--muted);
}

/* 4-Column Product Grid */
.market-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
}

@keyframes card-rise-in {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.market-card {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: 17px;
  background: var(--card);
  box-shadow:
    0 2px 4px rgba(15, 23, 42, 0.03),
    0 10px 26px -8px rgba(15, 23, 42, 0.075);
  overflow: hidden;
  animation: card-rise-in 0.36s cubic-bezier(0.22, 1, 0.36, 1) backwards;
  animation-delay: calc(var(--card-idx, 0) * 32ms);
  transition:
    transform 0.26s cubic-bezier(0.22, 1, 0.36, 1),
    border-color 0.22s ease,
    box-shadow 0.26s cubic-bezier(0.22, 1, 0.36, 1);
}
.market-card:hover {
  transform: translateY(-4px);
  border-color: color-mix(in srgb, var(--accent-solid) 42%, var(--border-strong));
  box-shadow:
    0 14px 30px -10px rgba(15, 23, 42, 0.11),
    0 4px 10px -2px rgba(15, 23, 42, 0.05);
}
[data-theme="dark"] .market-card:hover {
  box-shadow: 0 16px 34px -10px rgba(0, 0, 0, 0.55);
}
@media (prefers-reduced-motion: reduce) {
  .market-card {
    animation: none;
    transition: border-color 0.16s ease;
  }
  .market-card:hover {
    transform: none;
  }
}

.market-art {
  --orb-1: rgba(148, 163, 184, 0.32);
  --orb-2: rgba(203, 213, 225, 0.36);
  --art-base: #f4f6f9;
  position: relative;
  overflow: hidden;
  isolation: isolate;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 160px;
  padding: 26px 12px 13px;
  text-align: center;
  border-bottom: 1px solid var(--border);
  background-color: var(--art-base);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.82);
  color: var(--ink);
}
.art-sheen {
  position: absolute;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  background: linear-gradient(112deg, transparent 24%, rgba(255, 255, 255, 0.42) 48%, transparent 72%);
  transform: translateX(-125%);
  transition: transform 0.65s cubic-bezier(0.22, 1, 0.36, 1);
}
[data-theme="dark"] .art-sheen {
  background: linear-gradient(112deg, transparent 24%, rgba(255, 255, 255, 0.07) 48%, transparent 72%);
}
.market-card:hover .art-sheen {
  transform: translateX(125%);
}
.art-save-pill {
  position: absolute;
  top: 9px;
  right: 9px;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  gap: 3.5px;
  padding: 2.5px 8.5px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.86);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  border: 1px solid rgba(16, 185, 129, 0.28);
  box-shadow: 0 2px 8px rgba(5, 150, 105, 0.1);
  color: #047857;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: -0.01em;
  line-height: 1.3;
}
[data-theme="dark"] .art-save-pill {
  background: rgba(16, 185, 129, 0.16);
  border-color: rgba(52, 211, 153, 0.32);
  color: #34d399;
}
.save-spark {
  flex-shrink: 0;
  color: #10b981;
}
.save-txt-compact {
  display: none;
}
.market-art::before {
  content: "";
  position: absolute;
  inset: -20%;
  z-index: -2;
  background:
    radial-gradient(circle at 18% 20%, var(--orb-1) 0%, transparent 56%),
    radial-gradient(circle at 84% 82%, var(--orb-2) 0%, transparent 58%);
  filter: blur(16px);
  transition: transform 0.36s ease;
}
.market-art::after {
  content: "";
  position: absolute;
  inset: 0;
  z-index: -1;
  background-image:
    linear-gradient(155deg, rgba(255, 255, 255, 0.56) 0%, rgba(255, 255, 255, 0.16) 52%, rgba(255, 255, 255, 0.44) 100%),
    url("data:image/svg+xml,%3Csvg viewBox='0 0 160 160' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.88' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.038'/%3E%3C/svg%3E");
  background-size: 100% 100%, 128px 128px;
}
.market-card:hover .market-art::before {
  transform: scale(1.08);
}
.market-art.theme-pine { --art-base: #ecf8f3; --orb-1: rgba(52, 211, 153, 0.42); --orb-2: rgba(56, 189, 248, 0.28); }
.market-art.theme-amber { --art-base: #fdf6ef; --orb-1: rgba(251, 146, 60, 0.34); --orb-2: rgba(251, 191, 36, 0.28); }
.market-art.theme-indigo { --art-base: #f2f4fd; --orb-1: rgba(129, 140, 248, 0.38); --orb-2: rgba(96, 165, 250, 0.3); }
.market-art.theme-ocean { --art-base: #eff5f9; --orb-1: rgba(56, 189, 248, 0.32); --orb-2: rgba(148, 163, 184, 0.34); }
[data-theme="dark"] .market-art { --art-base: #15161b; --orb-1: rgba(148, 163, 184, 0.14); --orb-2: rgba(100, 116, 139, 0.12); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06); }
[data-theme="dark"] .market-art::after {
  background-image:
    linear-gradient(155deg, rgba(255, 255, 255, 0.05) 0%, rgba(0, 0, 0, 0.18) 60%, rgba(255, 255, 255, 0.03) 100%),
    url("data:image/svg+xml,%3Csvg viewBox='0 0 160 160' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.88' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.055'/%3E%3C/svg%3E");
}
[data-theme="dark"] .market-art.theme-pine { --art-base: #111917; --orb-1: rgba(16, 185, 129, 0.24); --orb-2: rgba(14, 165, 233, 0.16); }
[data-theme="dark"] .market-art.theme-amber { --art-base: #191512; --orb-1: rgba(245, 158, 11, 0.22); --orb-2: rgba(234, 88, 12, 0.16); }
[data-theme="dark"] .market-art.theme-indigo { --art-base: #131520; --orb-1: rgba(99, 102, 241, 0.25); --orb-2: rgba(56, 189, 248, 0.16); }
[data-theme="dark"] .market-art.theme-ocean { --art-base: #12171c; --orb-1: rgba(56, 189, 248, 0.2); --orb-2: rgba(148, 163, 184, 0.16); }

.art-glass-tile {
  width: 52px;
  height: 52px;
  border-radius: 15px;
  margin-bottom: 8px;
  display: inline-grid;
  place-items: center;
  background: rgba(255, 255, 255, 0.66);
  backdrop-filter: blur(14px) saturate(165%);
  -webkit-backdrop-filter: blur(14px) saturate(165%);
  border: 1px solid rgba(255, 255, 255, 0.92);
  box-shadow: 0 8px 20px -6px rgba(15, 23, 42, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.96);
  transition: transform 0.24s ease;
}
[data-theme="dark"] .art-glass-tile {
  background: rgba(255, 255, 255, 0.075);
  border-color: rgba(255, 255, 255, 0.15);
  box-shadow: 0 10px 22px -6px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.14);
}
.market-art img {
  width: 30px;
  height: 30px;
  object-fit: contain;
}
.market-card:hover .art-glass-tile {
  transform: translateY(-3px) scale(1.05);
}
.market-art strong {
  position: relative;
  z-index: 1;
  font-size: 18.5px;
  font-weight: 750;
  letter-spacing: -0.035em;
  line-height: 1.15;
  color: var(--ink);
}
.art-spec-pill {
  position: relative;
  z-index: 1;
  margin-top: 5px;
  padding: 2px 10px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.65);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  border: 1px solid rgba(255, 255, 255, 0.88);
  font-size: 11px;
  font-weight: 640;
  color: var(--ink-2);
  max-width: calc(100% - 8px);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
[data-theme="dark"] .art-spec-pill {
  background: rgba(255, 255, 255, 0.075);
  border-color: rgba(255, 255, 255, 0.13);
}

.market-card-copy {
  flex: 1;
  padding: 13px 14px 12px;
  display: flex;
  flex-direction: column;
}
.market-card-copy h3 {
  margin: 0 0 4px;
  font-size: 14px;
  font-weight: 660;
  line-height: 1.4;
  height: 1.4em;
  letter-spacing: -0.015em;
  color: var(--ink);
  display: block;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.market-card-copy h3 a {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
}
.market-card-copy h3 a:hover {
  color: var(--accent);
}
.card-sub {
  margin: 0 0 10px;
  font-size: 11.5px;
  line-height: 1.45;
  height: 1.45em;
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.card-badges {
  margin-top: auto;
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  overflow: hidden;
  min-height: 22px;
  gap: 5px;
}
.card-badges .is-capsule {
  border-radius: 999px;
  padding: 2px 8px;
  font-size: 10.5px;
  white-space: nowrap;
  flex-shrink: 0;
}

.market-card-footer {
  padding: 11px 14px 12px;
  border-top: 1px solid var(--border);
  background: linear-gradient(180deg, var(--card-subtle) 0%, var(--card) 100%);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.price-stack {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  min-height: 39px;
  min-width: 0;
}
.market-price {
  display: inline-flex;
  align-items: baseline;
  font-size: 22px;
  font-weight: 760;
  letter-spacing: -0.035em;
  line-height: 1.1;
  color: var(--price-ink);
}
.market-price > small {
  font-size: 13.5px;
  font-weight: 650;
  margin-right: 1px;
}
.market-price > em.price-from {
  font-style: normal;
  font-size: 11.5px;
  font-weight: 550;
  color: var(--muted);
  margin-left: 2px;
}
.official-compare {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  line-height: 1.25;
  white-space: nowrap;
}
.official-compare s {
  color: var(--muted);
  text-decoration-color: color-mix(in srgb, var(--muted) 65%, transparent);
}
.official-compare b {
  color: var(--positive-ink);
  font-weight: 680;
}
.market-pending {
  display: block;
  font-size: 13.5px;
  color: var(--muted);
}
.market-availability {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  font-weight: 560;
  color: var(--positive-ink);
  white-space: nowrap;
}
.market-availability i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent-solid);
}
.market-availability.preview {
  color: var(--muted);
}
.market-availability.preview i {
  background: var(--muted);
}
.card-capsule-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 34px;
  padding: 0 15px;
  border-radius: 999px;
  background: linear-gradient(180deg, color-mix(in srgb, var(--accent-solid) 88%, #10b981) 0%, var(--accent-solid) 100%);
  color: var(--accent-ink);
  font-size: 12.5px;
  font-weight: 640;
  white-space: nowrap;
  flex-shrink: 0;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.26), 0 2px 6px rgba(15, 23, 42, 0.16);
  transition: transform 0.18s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.18s ease, filter 0.18s ease;
}
.card-capsule-btn:hover {
  filter: brightness(1.06);
}
.card-capsule-btn:active {
  transform: scale(0.96);
}
.card-capsule-btn .cta-arrow {
  transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1);
}
.market-card:hover .card-capsule-btn .cta-arrow {
  transform: translateX(2.5px);
}
.card-capsule-btn.is-muted {
  background: var(--surface);
  color: var(--ink-2);
  border: 1px solid var(--border-strong);
  box-shadow: var(--btn-shadow);
}

.market-assurances {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
}
.assurance-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 15px 18px;
  border-radius: var(--r-lg);
  border: 1px solid var(--border);
  background: var(--card);
  box-shadow: var(--panel-shadow);
  color: var(--accent);
}
.assurance-item.is-link:hover {
  border-color: var(--border-strong);
  background: var(--card-subtle);
}
.assurance-item strong {
  display: block;
  font-size: 13px;
  font-weight: 650;
  color: var(--ink);
}
.assurance-item small {
  display: block;
  margin-top: 3px;
  font-size: 11.5px;
  color: var(--muted);
}

.cta-text-mobile {
  display: none;
}

@media (max-width: 1240px) {
  .market-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .market-catalog {
    grid-template-columns: 210px minmax(0, 1fr);
  }
  .market-intro {
    flex-direction: column;
    align-items: stretch;
  }
}

@media (max-width: 920px) {
  .market-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .market-catalog {
    grid-template-columns: minmax(0, 1fr);
    min-height: 0;
  }
  .market-sidebar {
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
    border-right: 0;
    border-bottom: 1px solid var(--border);
    border-radius: calc(var(--r-xl) - 1px) calc(var(--r-xl) - 1px) 0 0;
    padding: 10px 12px;
    box-shadow: inset 0 1px 0 #ffffff;
  }
  [data-theme="dark"] .market-sidebar {
    border-bottom-color: var(--border);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }
  .sidebar-sticky {
    position: static;
    max-height: none;
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
  }
  .market-sidebar h2,
  .sidebar-help {
    display: none;
  }
  .market-sidebar nav {
    flex-direction: row;
    width: 100%;
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: none;
    gap: 6px;
  }
  .market-sidebar nav::-webkit-scrollbar {
    display: none;
  }
  .market-sidebar nav button {
    width: auto;
    min-height: 34px;
    flex-shrink: 0;
    padding: 5px 9px;
    gap: 6px;
    font-size: 12px;
  }
  .category-icon {
    width: 22px;
    height: 22px;
    border-radius: 6px;
  }
  .category-icon img {
    width: 14px;
    height: 14px;
  }
  .market-assurances {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 640px) {
  .market-page {
    gap: 8px;
  }
  .market-intro {
    padding: 9px 11px;
    gap: 7px;
  }
  .intro-left {
    align-items: center;
    gap: 10px;
  }
  .hero-logo,
  .hero-fallback {
    width: 34px;
    height: 34px;
    border-radius: 9px;
  }
  .hero-brand-mark {
    width: 34px !important;
    height: 34px !important;
  }
  .intro-title-line {
    gap: 7px;
  }
  .intro-copy h1 {
    font-size: 15.5px;
  }
  .intro-pill {
    font-size: 10px;
    padding: 1.5px 7px;
  }
  .intro-copy p,
  .intro-sep {
    display: none;
  }
  .intro-sub-row {
    margin-top: 4px;
  }
  .intro-contacts {
    display: flex;
    flex-wrap: nowrap;
    overflow-x: auto;
    max-width: 100%;
    scrollbar-width: none;
    gap: 5px;
  }
  .intro-contacts::-webkit-scrollbar {
    display: none;
  }
  .contact-chip {
    flex-shrink: 0;
    height: 22px;
    padding: 0 7.5px;
    font-size: 11px;
  }
  /* Hide duplicate Orders & Guide cards on mobile (already in sticky top nav) */
  .market-shortcuts {
    display: none;
  }
  .market-shortcuts.has-agent-manage {
    display: flex;
    width: 100%;
  }
  .market-shortcuts > :not(.is-agent) {
    display: none;
  }
  .shortcut-card.is-agent {
    width: 100%;
    padding: 6px 10px;
    gap: 8px;
    border-radius: 9px;
  }
  .shortcut-card.is-agent .shortcut-icon {
    width: 24px;
    height: 24px;
    border-radius: 6px;
  }
  .shortcut-card.is-agent .shortcut-copy {
    display: flex;
    align-items: baseline;
    gap: 6px;
    min-width: 0;
    flex: 1;
  }
  .shortcut-card.is-agent strong {
    font-size: 12px;
    white-space: nowrap;
  }
  .shortcut-card.is-agent small {
    margin-top: 0;
    font-size: 10.5px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .market-sidebar {
    padding: 7px 9px;
  }
  .market-sidebar nav button {
    min-height: 30px;
    padding: 4px 8px;
    font-size: 11.5px;
    gap: 5px;
  }
  .category-icon {
    width: 20px;
    height: 20px;
  }
  .market-list {
    padding: 9px 9px 12px;
  }
  .market-list-heading {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 7px 8px;
    margin-bottom: 9px;
  }
  .heading-left {
    gap: 6px;
    min-width: 0;
  }
  .heading-left h2 {
    font-size: 15px;
    gap: 6px;
    white-space: nowrap;
  }
  .heading-left h2::before {
    height: 14px;
  }
  .heading-right {
    display: contents;
  }
  .heading-right .sw-segmented > button {
    padding: 3px 10px;
    font-size: 11.5px;
  }
  .market-search {
    grid-column: 1 / -1;
    width: 100%;
    min-height: 32px;
    padding: 0 11px;
  }
  .market-search .bare-input {
    min-height: 28px;
    font-size: 12px;
  }
  .market-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  .market-card {
    border-radius: 13px;
  }
  .market-art {
    min-height: 92px;
    padding: 18px 8px 8px;
  }
  .art-save-pill {
    top: 5px;
    right: 5px;
    padding: 1.5px 6px;
    font-size: 9.5px;
    gap: 2px;
  }
  .save-spark,
  .save-txt-full {
    display: none;
  }
  .save-txt-compact {
    display: inline;
  }
  .art-glass-tile {
    width: 34px;
    height: 34px;
    border-radius: 10px;
    margin-bottom: 4px;
  }
  .market-art img {
    width: 20px;
    height: 20px;
  }
  .market-art strong {
    font-size: 13px;
  }
  .art-spec-pill {
    margin-top: 3px;
    font-size: 9.5px;
    padding: 1.5px 6px;
    max-width: calc(100% - 4px);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .market-card-copy {
    padding: 8px 9px 7px;
  }
  .market-card-copy h3 {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    white-space: normal;
    font-size: 12px;
    line-height: 1.35;
    height: 2.7em;
    margin-bottom: 3px;
  }
  .market-card-copy h3 a {
    display: inline;
  }
  .card-sub {
    font-size: 10.5px;
    line-height: 1.35;
    height: 1.35em;
    margin-bottom: 5px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .card-badges {
    gap: 4px;
    min-height: 19px;
    flex-wrap: nowrap;
    overflow: hidden;
  }
  .card-badges .is-capsule {
    font-size: 9.5px;
    padding: 1.5px 6px;
  }
  .card-badges > :nth-child(n + 3) {
    display: none;
  }
  .market-card-footer {
    padding: 7px 9px 8px;
    gap: 5px;
  }
  .price-stack {
    min-height: 30px;
  }
  .market-price {
    font-size: 16px;
    line-height: 1.1;
    white-space: nowrap;
  }
  .market-price > small {
    font-size: 11px;
  }
  .official-compare {
    font-size: 9.5px;
    gap: 3px;
  }
  .official-compare b {
    display: none;
  }
  .market-pending {
    font-size: 12px;
  }
  .market-availability {
    font-size: 9.5px;
  }
  .card-capsule-btn {
    height: 27px;
    padding: 0 10px;
    font-size: 11px;
    gap: 2px;
  }
  .card-capsule-btn .cta-arrow,
  .cta-text-desktop {
    display: none;
  }
  .cta-text-mobile {
    display: inline;
  }
}
</style>
