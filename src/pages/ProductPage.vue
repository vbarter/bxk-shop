<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  AlertTriangle, ArrowLeft, ArrowRight, BookOpen, Check, ChevronDown, Copy, CreditCard,
  ExternalLink, Link, ListChecks, LockKeyhole, Minus, Plus, QrCode, ShieldCheck, Store, Truck, Wallet,
} from '@lucide/vue'
import StoreLayout from '../components/app/StoreLayout.vue'
import SensitiveInput from '../components/app/SensitiveInput.vue'
import AsyncState from '../components/app/AsyncState.vue'
import PaymentNetworkIcon from '../components/app/PaymentNetworkIcon.vue'
import PaymentMethodIcon from '../components/app/PaymentMethodIcon.vue'
import CnyQrDialog from '../components/app/CnyQrDialog.vue'
import ProductGuideFlow from '../components/app/ProductGuideFlow.vue'
import { api, money, resolveProductCnyPrice, resolveProductCnyUrl, session, type Order, type Package, type Product, type Shop } from '../lib/api'
import {
  computeOfficialSavings,
  formatShortYuan,
  groupCatalogProducts,
  productAccountTag,
  productGroupMeta,
  type GroupOption,
} from '../lib/catalog-groups'
import { buildProductGuide } from '../lib/product-guide'
import { usePaymentQuote } from '../lib/payment-quote'
import { trackEvent } from '../lib/tracker'
import { applySeoMeta } from '../lib/seo-head'
import { buildShopPrefix, primeShopCache } from '../lib/shop-context'

const route = useRoute()
const router = useRouter()

const allProducts = ref<Product[]>([])
const product = ref<Product>()
const shop = ref<Shop>()
const packageId = ref('')
const loading = ref(true)
const error = ref('')
const submitError = ref('')
const busy = ref(false)

const quantity = ref(1)
const contact = ref('')
const queryPassword = ref('')
const note = ref('')
const showNote = ref(false)
const activeDocTab = ref<'flow' | 'notice'>('flow')
const confirmed = ref(false)
const selectedNetwork = ref('bep20')
const shareMessage = ref('复制链接')

function logoTheme(p: Product) {
  const s = `${p.provider} ${p.name}`.toLowerCase()
  if (s.includes('openai') || s.includes('chatgpt') || s.includes('gpt')) return 'is-pine'
  if (s.includes('anthropic') || s.includes('claude') || s.includes('cluade')) return 'is-amber'
  if (s.includes('gemini')) return 'is-ocean'
  if (s.includes('grok') || s.includes('xai') || p.provider.startsWith('X')) return 'is-indigo'
  return 'is-pine'
}

function netShortLabel(label: string, key?: string) {
  if (key === 'bep20') return 'BEP20 / BSC'
  if (key === 'arb') return 'ARB · USDT'
  if (key === 'arbusdc') return 'ARB · USDC'
  if (key === 'trc20') return 'TRC20 / TRON'
  if (key === 'polygon') return 'Polygon'
  if (key === 'xlayer') return 'X Layer'
  return label.split('·')[0].trim()
}

// Dynamic buyer_info per unit: array of Record<field_key, string>
const buyerUnits = ref<Record<string, string>[]>([{}])
// Conditional shipping address when product.type === 0
const shipping = ref({
  real_name: '',
  phone: '',
  province: '',
  city: '',
  district: '',
  street: '',
  detail: '',
})

const shopSlug = computed(() => (typeof route.params.slug === 'string' ? route.params.slug : undefined))
const shopPrefix = computed(() => buildShopPrefix(shopSlug.value))
const pack = computed<Package | undefined>(() => product.value?.packages.find(k => k.id === packageId.value))
const currentGroup = computed(() => {
  if (!product.value) return undefined
  const key = productGroupMeta(product.value).key
  return groupCatalogProducts(allProducts.value).find(g => g.key === key)
})
const groupOptions = computed<GroupOption[]>(() => {
  if (currentGroup.value?.options.length) return currentGroup.value.options
  if (!product.value) return []
  return product.value.packages.map(k => ({
    key: `${product.value!.id}:${k.id}`,
    product: product.value!,
    pack: k,
    label: k.name,
    hint: k.duration || '',
    savings: computeOfficialSavings(product.value!, k.price),
  }))
})
const selectedOption = computed(() => groupOptions.value.find(o => o.product.id === product.value?.id && o.pack.id === packageId.value))
const accountTag = computed(() => (product.value ? productAccountTag(product.value) : { label: '充到自己号', kind: 'own-account' as const }))
const guide = computed(() => {
  if (!product.value || !pack.value) return null
  return buildProductGuide(product.value, pack.value, selectedOption.value?.label)
})
const copiedUrl = ref('')
let copyUrlTimer: ReturnType<typeof setTimeout> | undefined
async function copyUrlText(url: string) {
  clearTimeout(copyUrlTimer)
  try {
    await navigator.clipboard.writeText(url)
    copiedUrl.value = url
  } catch {
    copiedUrl.value = ''
  }
  copyUrlTimer = setTimeout(() => { copiedUrl.value = '' }, 2000)
}
const minQty = computed(() => Math.max(1, product.value?.onceMinCount || 1))
const maxQty = computed(() => {
  const p = product.value
  const stockCap = pack.value?.stock ?? 10
  const limitCap = p && p.payLimit > 0 && p.onceMaxCount > 0 ? p.onceMaxCount : 10
  return Math.max(minQty.value, Math.min(10, stockCap, limitCap))
})

const totalCents = computed(() => (pack.value?.price != null ? pack.value.price * quantity.value : null))
const cnyUnitCents = computed(() => resolveProductCnyPrice(product.value, pack.value, !!shop.value))
const cnyTotalCents = computed(() => (cnyUnitCents.value != null ? cnyUnitCents.value * quantity.value : null))
const alipayFeeBps = computed(() => session.alipay?.feeBps ?? 100)
const alipayFeePercent = computed(() => session.alipay?.feePercent ?? Number((alipayFeeBps.value / 100).toFixed(2)))
const alipayFeeCents = computed(() => (
  totalCents.value != null && alipayFeeBps.value > 0
    ? Math.round((totalCents.value * alipayFeeBps.value) / 10000)
    : 0
))
const payableCents = computed(() => {
  if (checkoutChannel.value === 'cny') return cnyTotalCents.value
  if (totalCents.value == null) return null
  if (checkoutChannel.value === 'alipay' && session.alipayEnabled) {
    return totalCents.value + alipayFeeCents.value
  }
  return totalCents.value
})
const { estimate, rateLabel } = usePaymentQuote(() => totalCents.value)
const orderedNetworks = computed(() => {
  const raw = session.paymentEnabled ? session.usdt?.networks || [] : session.paymentNetworks
  const priority: Record<string, number> = { bep20: 0, arb: 1, arbusdc: 2, polygon: 3, trc20: 4, xlayer: 5 }
  return [...raw].sort((a, b) => (priority[a.key] ?? 9) - (priority[b.key] ?? 9))
})
const paymentNetworks = orderedNetworks
const preferredNetwork = computed(() => (
  paymentNetworks.value.find(n => n.key === selectedNetwork.value)?.key
  || paymentNetworks.value.find(n => n.key === 'bep20')?.key
  || paymentNetworks.value[0]?.key
))
const selectedCryptoAsset = computed(() => (preferredNetwork.value === 'arbusdc' ? 'USDC' : 'USDT'))

const adminPreview = computed(() => session.user?.role === 'admin')
const showQueryPassword = computed(() => !session.user || session.user.guest || adminPreview.value)
const cnyPurchaseUrl = computed(() => resolveProductCnyUrl(product.value, pack.value, !!shop.value))
const cnyLabel = computed(() => {
  const raw = session.cnyChannel?.label || '支付宝 / 微信支付'
  if (session.alipayEnabled && raw === '支付宝 / 微信支付') return '微信扫码'
  return raw
})
const cnyHint = computed(() => session.cnyChannel?.hint || '点击弹出付款二维码，手机微信或支付宝扫一扫即可完成付款并自动发卡')
const hasSpecificCnyLink = computed(() => Boolean(!shop.value && session.cnyChannel?.enabled && (pack.value?.externalShopUrl || product.value?.externalShopUrl)))
const checkoutChannel = ref<'alipay' | 'usdt' | 'cny'>('usdt')
const cnyQrDialog = ref<InstanceType<typeof CnyQrDialog>>()

function openCnyQr(switchTab = false) {
  if (switchTab) checkoutChannel.value = 'cny'
  if (product.value) {
    trackEvent({
      eventType: 'payment_action',
      eventName: `弹出微信1688扫码 · ${product.value.name}`,
      targetSlug: pack.value?.skuKey || product.value.id,
      meta: { channel: '1688_qr' },
    })
  }
  cnyQrDialog.value?.open()
}

watch([cnyPurchaseUrl, () => session.orderingOpen, () => session.alipayEnabled, () => session.paymentEnabled], ([url, open, alipayOn, usdtOn]) => {
  if (!open && url) {
    checkoutChannel.value = 'cny'
    return
  }
  if (checkoutChannel.value === 'cny' && !url) {
    checkoutChannel.value = alipayOn ? 'alipay' : 'usdt'
    return
  }
  if (checkoutChannel.value === 'alipay' && !alipayOn) {
    checkoutChannel.value = usdtOn ? 'usdt' : (url ? 'cny' : 'usdt')
    return
  }
  if (checkoutChannel.value === 'usdt' && !usdtOn && alipayOn) {
    checkoutChannel.value = 'alipay'
  }
}, { immediate: true })

const canPurchase = computed(() => {
  const p = product.value
  const k = pack.value
  return !!(session.orderingOpen && p && k && !p.listingOnly && p.upstreamStatus === 'on_sale' && k.available !== false && k.price != null && k.price > 0 && k.stock >= quantity.value)
})

function isOptionPurchasable(opt: GroupOption) {
  return (
    !opt.product.listingOnly
    && opt.product.upstreamStatus === 'on_sale'
    && opt.pack.available !== false
    && opt.pack.price != null
    && opt.pack.price > 0
    && opt.pack.stock > 0
  )
}

function optionStockBadge(opt: GroupOption) {
  if (opt.product.listingOnly) return '仅浏览'
  if (opt.product.upstreamStatus === 'off_sale') return '渠道补货中'
  if (opt.product.upstreamStatus !== 'on_sale') return '缺货'
  if (opt.pack.costInverted) return '调价核对中'
  return opt.pack.stock > 0 ? `现货 ${opt.pack.stock}` : '缺货'
}

const firstLiveOption = computed(() => groupOptions.value.find(o => isOptionPurchasable(o)))
const isSelectedUnavailable = computed(() => {
  const p = product.value
  const k = pack.value
  if (!p || !k || p.listingOnly || hasSpecificCnyLink.value) return false
  return p.upstreamStatus !== 'on_sale' || k.available === false || k.stock < minQty.value
})

let idempotencyKey = crypto.randomUUID()
let shareTimer: ReturnType<typeof setTimeout> | undefined

function resetKey() {
  idempotencyKey = crypto.randomUUID()
}

function syncBuyerUnitsLength() {
  const cfg = product.value?.buyerInfoConfig || []
  const target = quantity.value
  while (buyerUnits.value.length < target) {
    const obj: Record<string, string> = {}
    for (const f of cfg) obj[f.field_key] = ''
    buyerUnits.value.push(obj)
  }
  if (buyerUnits.value.length > target) {
    buyerUnits.value.splice(target)
  }
}

function copyFirstUnitToAll() {
  if (buyerUnits.value.length <= 1) return
  const first = buyerUnits.value[0]
  for (let i = 1; i < buyerUnits.value.length; i++) {
    buyerUnits.value[i] = { ...first }
  }
  resetKey()
}

function changeQuantity(delta: number) {
  if (busy.value || adminPreview.value) return
  quantity.value = Math.min(maxQty.value, Math.max(minQty.value, quantity.value + delta))
  syncBuyerUnitsLength()
  resetKey()
}

function selectOption(opt: GroupOption) {
  const switchedProduct = product.value?.id !== opt.product.id
  product.value = opt.product
  packageId.value = opt.pack.id
  trackEvent({
    eventType: 'product_view',
    eventName: `浏览规格 · ${opt.product.name} · ${opt.label}`,
    targetSlug: opt.pack.skuKey || opt.pack.id,
    meta: { productId: opt.product.id, priceCents: opt.pack.price || 0 },
  })
  if (switchedProduct) {
    submitError.value = ''
    buyerUnits.value = []
  }
  quantity.value = Math.min(maxQty.value, Math.max(minQty.value, quantity.value))
  syncBuyerUnitsLength()
  resetKey()
  const basePath = `${shopSlug.value ? '/s/' + encodeURIComponent(shopSlug.value) : ''}/products/${encodeURIComponent(opt.product.id)}`
  window.history.replaceState(window.history.state, '', `${basePath}?package=${encodeURIComponent(opt.pack.id)}`)
  applySeoMeta({
    title: `${opt.product.name} · ${shop.value ? shop.value.name : '巴小卡AI小店 官方代充'}`,
    description: `${opt.product.name}（${opt.label}${opt.pack.price != null ? ` ¥${money(opt.pack.price)}` : ''}）：${opt.product.subtitle || '官方正规免密直充 / 自动发卡密，全程零密码接触。'}`,
    canonicalPath: basePath,
    ogType: 'product',
  })
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const shopRes = shopSlug.value ? await api<{ shop: Shop; products: Product[] }>('/shops/' + encodeURIComponent(shopSlug.value)) : null
    shop.value = shopRes?.shop
    if (shopRes?.shop) primeShopCache(shopRes.shop)
    const all = shopRes ? shopRes.products : await api<Product[]>('/products')
    allProducts.value = all
    const found = all.find(p => p.id === route.params.id)
    if (!found) throw new Error('商品不存在或当前已暂停展示')
    product.value = found
    packageId.value = found.packages.find(k => k.id === route.query.package)?.id || found.packages[0]?.id || ''
    // If the initial option is out of stock and another option in the same group has stock, auto-select the in-stock option
    const initialOpt = groupOptions.value.find(o => o.product.id === product.value?.id && o.pack.id === packageId.value)
    if (!initialOpt || initialOpt.product.listingOnly || initialOpt.pack.available === false || (initialOpt.pack.stock || 0) <= 0) {
      const liveOpt = groupOptions.value.find(o => !o.product.listingOnly && o.pack.available !== false && (o.pack.stock || 0) > 0)
      if (liveOpt) {
        product.value = liveOpt.product
        packageId.value = liveOpt.pack.id
      }
    }
    quantity.value = Math.max(1, product.value.onceMinCount || 1)
    buyerUnits.value = []
    syncBuyerUnitsLength()
    contact.value = adminPreview.value || session.user?.guest ? '' : session.user?.email || ''
    const basePath = `${shopSlug.value ? '/s/' + encodeURIComponent(shopSlug.value) : ''}/products/${encodeURIComponent(product.value.id)}`
    applySeoMeta({
      title: `${product.value.name} · ${shop.value ? shop.value.name : '巴小卡AI小店 官方代充'}`,
      description: `${product.value.name}${pack.value?.price != null ? `（低至 ¥${money(pack.value.price)}）` : ''}：${product.value.subtitle || '官方正规免密直充 / 自动发卡密，支持 USDT / 支付宝 / 微信支付。'}`,
      canonicalPath: basePath,
      ogType: 'product',
    })
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    loading.value = false
  }
}

async function submitOrder() {
  if (checkoutChannel.value === 'cny' && cnyPurchaseUrl.value) {
    openCnyQr(false)
    return
  }
  if (busy.value || !canPurchase.value || adminPreview.value || !product.value) return
  if (!confirmed.value) {
    submitError.value = '请先勾选确认已阅读购买须知与售后规则'
    return
  }
  busy.value = true
  submitError.value = ''
  try {
    const isAccountUser = session.user && !session.user.guest
    const payload: Record<string, unknown> = {
      packageId: packageId.value,
      quantity: quantity.value,
      contact: contact.value,
      note: note.value,
      ...(product.value.needBuyerInfo ? { buyerInfo: buyerUnits.value } : {}),
      ...(product.value.type === 0 ? { shipping: shipping.value } : {}),
      ...(shopSlug.value ? { shopSlug: shopSlug.value } : {}),
      ...(!isAccountUser ? { queryPassword: queryPassword.value } : {}),
    }
    const order = await api<Order>(isAccountUser ? '/orders' : '/guest/orders', payload, idempotencyKey)
    queryPassword.value = ''
    const target = {
      path: `${shopPrefix.value}/orders/${order.id}`,
      query: checkoutChannel.value === 'alipay' && session.alipayEnabled
        ? { pay: 'alipay' }
        : session.paymentEnabled && preferredNetwork.value
          ? { network: preferredNetwork.value }
          : {},
    }
    try {
      await router.push(target)
    } catch {
      window.location.assign(router.resolve(target).href)
      return
    }
  } catch (e) {
    submitError.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

async function copyShare() {
  clearTimeout(shareTimer)
  try {
    await navigator.clipboard.writeText(location.href)
    shareMessage.value = '已复制'
  } catch {
    shareMessage.value = '请手动复制'
  }
  shareTimer = setTimeout(() => { shareMessage.value = '复制链接' }, 2200)
}

onMounted(load)
watch(() => [route.params.id, route.params.slug], () => {
  confirmed.value = false
  submitError.value = ''
  resetKey()
  void load()
})
onUnmounted(() => {
  clearTimeout(shareTimer)
  clearTimeout(copyUrlTimer)
})
</script>

<template>
  <StoreLayout :shop="shop">
    <div class="app-container checkout-wrap">
      <div class="checkout-top-nav">
        <RouterLink class="app-back" style="margin-bottom: 0" :to="shop ? '/s/' + shop.slug : '/'">
          <ArrowLeft :size="13" />返回订阅商城
        </RouterLink>
        <span class="top-nav-hint">零密码接触 · 独立密钥加密留档</span>
      </div>

      <AsyncState :loading="loading" :error="error" @retry="load" />

      <template v-if="product && pack && !loading && !error">
        <div class="checkout-columns">
          <!-- Left Column: Product Hero + SKU Grid, and Clean Tabbed Usage/Warranty Guide -->
          <div class="col-left">
            <section class="app-panel product-summary-card">
              <div class="summary-top">
                <span class="product-logo-box" :class="logoTheme(product)">
                  <img :src="product.logo" :alt="product.provider" referrerpolicy="no-referrer" />
                </span>
                <div class="summary-copy">
                  <div class="summary-badges">
                    <span class="sw-account-tag" :class="`is-${accountTag.kind}`">{{ accountTag.label }}</span>
                    <span class="app-badge">{{ product.category }}</span>
                    <span v-if="product.refundSwitch === 1" class="app-badge positive">支持异常退换</span>
                    <span v-else class="app-badge">直充定制商品</span>
                    <span v-if="product.payLimit > 0 && product.onceMaxCount > 0" class="app-badge tabular">
                      单笔限购 {{ product.onceMaxCount }} {{ product.unitName }}
                    </span>
                  </div>
                  <h1>{{ product.source === 'manual' || product.customName ? product.name : (currentGroup?.title || product.name).split('｜')[0].trim() }}</h1>
                  <p>{{ product.source === 'manual' ? (product.subtitle || selectedOption?.hint) : (selectedOption?.hint || product.subtitle) }}</p>
                </div>
                <button type="button" class="tactile-pill" @click="copyShare">
                  <component :is="shareMessage === '已复制' ? Check : Link" :size="13" />{{ shareMessage }}
                </button>
              </div>

              <div class="sku-section">
                <div class="section-label">
                  <span>选择地区与充值渠道</span>
                  <small class="tabular">共 {{ groupOptions.length }} 款可选</small>
                </div>
                <div
                  class="sku-grid"
                  :class="{ 'cols-1': groupOptions.length === 1, 'cols-2': groupOptions.length === 2 }"
                  role="radiogroup"
                  aria-label="选择商品规格"
                >
                  <button
                    v-for="opt in groupOptions"
                    :key="opt.key"
                    type="button"
                    class="sku-option"
                    :class="{ selected: opt.product.id === product.id && opt.pack.id === packageId, disabled: !isOptionPurchasable(opt) }"
                    :aria-pressed="opt.product.id === product.id && opt.pack.id === packageId"
                    @click="selectOption(opt)"
                  >
                    <strong class="sku-title">{{ opt.label }}</strong>
                    <small class="sku-hint">{{ opt.hint || '官方正规渠道' }}</small>
                    <div class="sku-option-foot">
                      <div class="sku-price-group tabular">
                        <span v-if="opt.pack.price != null" class="sku-price">¥{{ money(opt.pack.price) }}</span>
                        <span v-else class="sku-pending">待定</span>
                        <span v-if="opt.savings" class="sku-save-pill">省 ¥{{ formatShortYuan(opt.savings.savedCents) }}</span>
                      </div>
                      <span class="sku-stock tabular" :class="{ 'is-live': isOptionPurchasable(opt) }">
                        {{ optionStockBadge(opt) }}
                      </span>
                    </div>
                  </button>
                </div>
              </div>
            </section>

            <!-- Clean Minimalist Tabbed Guide Card (Usage Flow vs Purchase Notice) -->
            <section v-if="guide" id="purchase-notice" class="app-panel doc-card">
              <header class="doc-heading">
                <div class="doc-tabs sw-segmented" role="tablist" aria-label="商品说明切换">
                  <button
                    type="button"
                    role="tab"
                    :aria-selected="activeDocTab === 'flow'"
                    :class="{ active: activeDocTab === 'flow' }"
                    @click="activeDocTab = 'flow'"
                  >
                    <ListChecks :size="15" />使用与充值流程
                  </button>
                  <button
                    type="button"
                    role="tab"
                    :aria-selected="activeDocTab === 'notice'"
                    :class="{ active: activeDocTab === 'notice' }"
                    @click="activeDocTab = 'notice'"
                  >
                    <ShieldCheck :size="15" />购买须知与质保
                  </button>
                </div>
                <RouterLink :to="`${shopPrefix}/help#guide`" class="flow-help-link">
                  <BookOpen :size="13" />图文教程 <ArrowRight :size="12" />
                </RouterLink>
              </header>

              <div class="doc-body">
                <!-- Tab 1: Visual Step-by-Step Usage & Redemption Flow -->
                <template v-if="activeDocTab === 'flow'">
                  <ProductGuideFlow
                    :steps="guide.steps"
                    :copied-url="copiedUrl"
                    @copy="copyUrlText"
                  />
                </template>

                <!-- Tab 2: Purchase Conditions, Warranty & Supplier Notes -->
                <template v-else>
                  <div class="guide-rules-block">
                    <ul class="guide-highlights">
                      <li v-for="(h, i) in guide.highlights" :key="i" :class="{ 'is-warn': h.warn }">
                        <span class="hl-tag">
                          <AlertTriangle v-if="h.warn" :size="11" />{{ h.tag }}
                        </span>
                        <span class="hl-text">{{ h.text }}</span>
                      </li>
                    </ul>
                  </div>

                  <details class="doc-warranty" open>
                    <summary>
                      <span>质保范围与免责说明</span>
                      <ChevronDown :size="16" class="sum-chev" />
                    </summary>
                    <div class="warranty-inner">
                      <p class="warranty-lead">{{ guide.warrantySummary }}</p>
                      <ul v-if="guide.warrantyBullets.length" class="w-bullets is-ok">
                        <li v-for="(b, idx) in guide.warrantyBullets" :key="idx">{{ b }}</li>
                      </ul>
                      <div v-if="guide.exclusionBullets.length" class="w-excl-box">
                        <strong>以下情况不属于质保与退款范围：</strong>
                        <ul>
                          <li v-for="(ex, idx) in guide.exclusionBullets" :key="idx">{{ ex }}</li>
                        </ul>
                      </div>
                    </div>
                  </details>

                  <details v-if="guide.rawParagraphs.length" class="raw-desc-details">
                    <summary>展开查看供货端完整补充原文 <ChevronDown :size="14" class="sum-chev" /></summary>
                    <div class="raw-desc-box">
                      <p v-for="(line, idx) in guide.rawParagraphs" :key="idx">{{ line }}</p>
                    </div>
                  </details>
                </template>
              </div>
            </section>
          </div>

          <!-- Right Column: Compact High-Density Sticky Checkout Card -->
          <div class="col-right">
            <section v-if="product.listingOnly" class="app-panel checkout-form-card">
              <h2>当前规格仅供浏览</h2>
              <p class="muted-p">供货渠道库存或服务定价确认后开放购买。</p>
            </section>

            <section v-else-if="isSelectedUnavailable" class="app-panel checkout-form-card coming-soon">
              <div class="coming-head">
                <span class="coming-icon"><AlertTriangle :size="18" /></span>
                <div>
                  <h2>{{ product.upstreamStatus === 'off_sale' ? '当前规格渠道补货中' : pack.costInverted ? '当前规格价格核对中' : '当前规格暂时缺货' }}</h2>
                  <p class="muted-p">
                    {{
                      product.upstreamStatus === 'off_sale'
                        ? '上游供货渠道当前已临时下架维护或正在补货，恢复上架后系统将自动开放购买。'
                        : pack.costInverted
                          ? '上游供货成本发生波动，系统已自动触发价格保护，重新核定售价后恢复开放。'
                          : '当前规格库存已售罄，上游供货渠道补货后将第一时间自动恢复下单。'
                    }}
                  </p>
                </div>
              </div>
              <div class="total-summary">
                <div class="total-row">
                  <span>当前规格</span>
                  <span>{{ selectedOption?.label || pack.name }}</span>
                </div>
                <div class="total-row main">
                  <span>参考售价</span>
                  <div class="total-price-wrap">
                    <strong class="tabular">{{ pack.price != null ? `¥${money(pack.price)}` : '待定' }}</strong>
                    <small>{{ product.upstreamStatus === 'off_sale' ? '供货端临时下架补货' : '暂无可发库存' }}</small>
                  </div>
                </div>
              </div>
              <div class="inline-actions">
                <button
                  v-if="firstLiveOption"
                  type="button"
                  class="app-btn"
                  @click="selectOption(firstLiveOption)"
                >
                  切换有货规格 · {{ firstLiveOption.label }}
                </button>
                <RouterLink :to="shop ? '/s/' + shop.slug : '/'" class="app-btn secondary">浏览其他现货商品</RouterLink>
              </div>
            </section>

            <section v-else-if="!session.orderingOpen && !cnyPurchaseUrl" class="app-panel checkout-form-card coming-soon">
              <div class="coming-head">
                <span class="coming-icon"><Wallet :size="18" /></span>
                <div>
                  <h2>即将开放下单</h2>
                  <p class="muted-p">{{ session.orderingNotice || '支付通道即将开放，当前可浏览全部商品与实时报价。' }}</p>
                </div>
              </div>
              <div class="total-summary">
                <div class="total-row">
                  <span>当前规格</span>
                  <span>{{ selectedOption?.label || pack.name }}</span>
                </div>
                <div class="total-row main">
                  <span>参考售价</span>
                  <div class="total-price-wrap">
                    <strong class="tabular">¥{{ money(pack.price) }}</strong>
                    <small class="tabular">库存 {{ pack.stock }} {{ product.unitName }}</small>
                  </div>
                </div>
              </div>
              <div class="inline-actions">
                <RouterLink :to="`${shopPrefix}/help#guide`" class="app-btn secondary">查看代充教程</RouterLink>
                <RouterLink :to="shop ? '/s/' + shop.slug : '/'" class="app-btn secondary">继续浏览商品</RouterLink>
              </div>
            </section>

            <form v-else class="app-panel checkout-form-card" @submit.prevent="submitOrder">
              <div v-if="shop" class="shop-banner">
                <span>购买渠道：<strong>{{ shop.name }}</strong>（系统统一自动履约）</span>
              </div>
              <div v-if="adminPreview" class="app-notice">
                当前为管理员预览视图，测试下单请退出或切换至客户身份。
              </div>

              <!-- 1. Selected Spec + Quantity Stepper -->
              <div class="co-spec-qty-bar">
                <div class="co-spec-info">
                  <div class="co-spec-title-row">
                    <strong>{{ selectedOption?.label || pack.name }}</strong>
                    <span class="sw-account-tag sm" :class="`is-${accountTag.kind}`">{{ accountTag.label }}</span>
                  </div>
                  <small>
                    {{
                      accountTag.kind === 'own-account'
                        ? (product.needBuyerInfo ? '免密充入您自己的账号 · 自动派单' : '发兑换码自助充入您自己的账号 · 零密码接触')
                        : '付款后自动发放独享账号 / 接码凭证'
                    }}
                  </small>
                </div>
                <div class="qty-stepper" aria-label="购买数量">
                  <button type="button" class="tactile-pill" :disabled="quantity <= minQty || busy" aria-label="减少数量" @click="changeQuantity(-1)">
                    <Minus :size="12" />
                  </button>
                  <strong class="tabular">{{ quantity }}<small>{{ product.unitName || '份' }}</small></strong>
                  <button type="button" class="tactile-pill" :disabled="quantity >= maxQty || busy" aria-label="增加数量" @click="changeQuantity(1)">
                    <Plus :size="12" />
                  </button>
                </div>
              </div>

              <!-- Dynamic Buyer Info (only rendered when upstream requires pre-checkout fields) -->
              <div v-if="checkoutChannel !== 'cny' && product.needBuyerInfo && product.buyerInfoConfig.length" class="buyer-units">
                <div v-for="(unit, idx) in buyerUnits" :key="idx" class="buyer-unit-box" :class="{ 'is-multi': quantity > 1 }">
                  <div v-if="quantity > 1" class="unit-header">
                    <strong>第 {{ idx + 1 }} {{ product.unitName }}充值资料</strong>
                    <button v-if="idx === 0" type="button" class="copy-unit-btn" @click="copyFirstUnitToAll">
                      <Copy :size="12" />同步至其余份数
                    </button>
                  </div>
                  <div v-for="field in product.buyerInfoConfig" :key="field.field_key" class="field-item">
                    <label :for="`bi-${idx}-${field.field_key}`">
                      {{ field.field_name }}
                      <span v-if="field.required === 1" class="req">*</span>
                    </label>
                    <input
                      :id="`bi-${idx}-${field.field_key}`"
                      v-model="unit[field.field_key]"
                      :type="field.field_type === 'email' ? 'email' : field.field_type === 'link' ? 'url' : 'text'"
                      :required="field.required === 1"
                      :placeholder="field.placeholder || `请输入${field.field_name}`"
                      :disabled="busy || adminPreview"
                      maxlength="500"
                      @input="resetKey"
                    />
                  </div>
                </div>
              </div>

              <!-- Conditional physical shipping address when upstream type === 0 -->
              <div v-if="checkoutChannel !== 'cny' && product.type === 0" class="shipping-box">
                <div class="unit-header">
                  <strong><Truck :size="14" /> 收货地址（实体商品必填）</strong>
                </div>
                <div class="field-grid-2">
                  <div class="field-item">
                    <label>收货人 <span class="req">*</span></label>
                    <input v-model="shipping.real_name" type="text" required maxlength="32" placeholder="姓名" @input="resetKey" />
                  </div>
                  <div class="field-item">
                    <label>手机号 <span class="req">*</span></label>
                    <input v-model="shipping.phone" type="tel" required maxlength="24" placeholder="联系电话" @input="resetKey" />
                  </div>
                </div>
                <div class="field-grid-3">
                  <div class="field-item">
                    <label>省份 <span class="req">*</span></label>
                    <input v-model="shipping.province" type="text" required maxlength="64" placeholder="省份" @input="resetKey" />
                  </div>
                  <div class="field-item">
                    <label>城市 <span class="req">*</span></label>
                    <input v-model="shipping.city" type="text" required maxlength="64" placeholder="城市" @input="resetKey" />
                  </div>
                  <div class="field-item">
                    <label>区县 <span class="req">*</span></label>
                    <input v-model="shipping.district" type="text" required maxlength="64" placeholder="区县" @input="resetKey" />
                  </div>
                </div>
                <div class="field-item">
                  <label>详细地址 <span class="req">*</span></label>
                  <input v-model="shipping.detail" type="text" required maxlength="255" placeholder="街道门牌号" @input="resetKey" />
                </div>
              </div>

              <!-- 2. Lookup & Email Delivery Credentials -->
              <div v-if="checkoutChannel !== 'cny'" class="co-section">
                <div class="co-section-head">
                  <span>接收邮箱与查单凭证（自动发邮件）</span>
                  <button type="button" class="note-toggle-btn" @click="showNote = !showNote">
                    {{ showNote || note ? '收起备注' : '+ 添加备注' }}
                  </button>
                </div>

                <div :class="showQueryPassword ? 'field-grid-2' : ''">
                  <div class="field-item">
                    <label for="co-contact">联系邮箱 <span class="req">*</span></label>
                    <input id="co-contact" v-model="contact" type="email" required maxlength="254" placeholder="接收兑换码邮件与查单" :disabled="busy || adminPreview" @input="resetKey" />
                  </div>
                  <div v-if="showQueryPassword" class="field-item">
                    <label for="co-qpwd">查单密码 <span class="req">*</span></label>
                    <SensitiveInput id="co-qpwd" v-model="queryPassword" required :minlength="8" :maxlength="128" placeholder="8 位以上查单密码" :disabled="busy || adminPreview" @input="resetKey" />
                  </div>
                </div>
                <small v-if="showQueryPassword" class="field-tip">发货后兑换码将同步发送至该邮箱，也可凭邮箱＋查单密码随时提取。</small>

                <div v-if="showNote || note" class="field-item" style="margin-top: 4px">
                  <input id="co-note" v-model="note" type="text" maxlength="255" placeholder="选填订单备注（请勿填写任何账号密码）" :disabled="busy || adminPreview" @input="resetKey" />
                </div>
              </div>

              <!-- 3. Symmetrical Bento Payment Method Grid (Below Credentials) -->
              <div class="co-section pay-methods-section">
                <div class="co-section-head">
                  <span>选择支付方式</span>
                  <RouterLink :to="`${shopPrefix}/help#payment`" class="pay-helper-link">没有 USDT？查看说明</RouterLink>
                </div>

                <div class="pay-bento" :class="{ 'single-col': !session.alipayEnabled && !cnyPurchaseUrl }" role="radiogroup" aria-label="选择支付方式">
                  <!-- Left Column: USDT Payment (0% Fee + 2x2 Network Chips, Default BSC/BEP20) -->
                  <div
                    v-if="session.paymentEnabled || (!session.alipayEnabled && !cnyPurchaseUrl)"
                    role="radio"
                    tabindex="0"
                    :aria-checked="checkoutChannel === 'usdt'"
                    class="pay-card is-usdt"
                    :class="{ active: checkoutChannel === 'usdt' }"
                    @click="checkoutChannel = 'usdt'"
                    @keydown.enter.prevent="checkoutChannel = 'usdt'"
                    @keydown.space.prevent="checkoutChannel = 'usdt'"
                  >
                    <div class="pay-card-top">
                      <span class="pay-radio" :class="{ checked: checkoutChannel === 'usdt' }" />
                      <PaymentMethodIcon method="usdt" :size="28" />
                      <div class="pay-card-titles">
                        <div class="pay-title-line">
                          <strong>USDT / USDC 支付</strong>
                          <span class="fee-free-pill">免手续费</span>
                        </div>
                        <span>链上到账后自动确认</span>
                      </div>
                    </div>

                    <div v-if="paymentNetworks.length" class="usdt-inline-nets" @click.stop>
                      <button
                        v-for="net in paymentNetworks"
                        :key="net.key"
                        type="button"
                        class="usdt-net-chip"
                        :class="{ selected: checkoutChannel === 'usdt' && preferredNetwork === net.key }"
                        :title="net.label"
                        @click="checkoutChannel = 'usdt'; selectedNetwork = net.key"
                      >
                        <PaymentNetworkIcon :network="net.key" :size="14" />
                        <span>{{ netShortLabel(net.label, net.key) }}</span>
                      </button>
                    </div>
                  </div>

                  <!-- Right Column Stack: Alipay (Top) + WeChat (Bottom) — Zero Dead Whitespace! -->
                  <div v-if="session.alipayEnabled || cnyPurchaseUrl" class="pay-right-stack">
                    <!-- Alipay Direct QR (+1% Channel Fee) -->
                    <div
                      v-if="session.alipayEnabled"
                      role="radio"
                      tabindex="0"
                      :aria-checked="checkoutChannel === 'alipay'"
                      class="pay-card is-stacked"
                      :class="{ active: checkoutChannel === 'alipay' }"
                      @click="checkoutChannel = 'alipay'"
                      @keydown.enter.prevent="checkoutChannel = 'alipay'"
                      @keydown.space.prevent="checkoutChannel = 'alipay'"
                    >
                      <div class="pay-card-top">
                        <span class="pay-radio" :class="{ checked: checkoutChannel === 'alipay' }" />
                        <PaymentMethodIcon method="alipay" :size="28" />
                        <div class="pay-card-titles">
                          <div class="pay-title-line">
                            <strong>支付宝支付</strong>
                            <em class="pay-online-tag">在线扫码</em>
                          </div>
                          <span>站内扫码付款，到账自动发卡</span>
                        </div>
                      </div>
                      <p v-if="alipayFeePercent > 0" class="fee-rate-note">
                        支付通道收取 <strong>{{ alipayFeePercent }}% 手续费</strong><span v-if="alipayFeeCents > 0" class="tabular">（+¥{{ money(alipayFeeCents) }}）</span>
                      </p>
                      <span v-else class="fee-free-pill">免支付通道手续费</span>
                    </div>

                    <!-- WeChat Scan Option (1688 Channel) stacked neatly right underneath Alipay -->
                    <div
                      v-if="cnyPurchaseUrl"
                      role="radio"
                      tabindex="0"
                      :aria-checked="checkoutChannel === 'cny'"
                      class="pay-card is-stacked"
                      :class="{ active: checkoutChannel === 'cny' }"
                      @click="checkoutChannel = 'cny'"
                      @keydown.enter.prevent="checkoutChannel = 'cny'"
                      @keydown.space.prevent="checkoutChannel = 'cny'"
                    >
                      <div class="pay-card-top">
                        <span class="pay-radio" :class="{ checked: checkoutChannel === 'cny' }" />
                        <PaymentMethodIcon method="wechat" :size="28" />
                        <div class="pay-card-titles">
                          <div class="pay-title-line">
                            <strong>微信扫码支付</strong>
                            <em class="pay-online-tag">跳转 1688</em>
                          </div>
                          <span>跳转 1688 合作店铺微信付款发卡</span>
                        </div>
                      </div>
                      <p class="cny-sync-note">
                        <template v-if="cnyUnitCents != null">
                          1688 店铺同步价 <strong class="tabular">¥{{ money(cnyUnitCents) }}</strong> / {{ product.unitName || '份' }}
                        </template>
                        <template v-else>
                          进 1688 合作店铺选购 · 店内标价结算
                        </template>
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <!-- 4. Transparent Price Breakdown + Terms + Brand-Icon Submit CTA -->
              <div class="co-footer">
                <div v-if="checkoutChannel === 'cny'" class="cny-redirect-notice">
                  <strong>微信支付将跳转至本站 1688 合作自动发卡店铺：</strong>
                  <span>
                    手机微信扫码进入 1688 {{ hasSpecificCnyLink ? '对应商品页' : '店铺首页' }}付款后，兑换码直接在 1688 手机页面弹出提取（无需在本站填邮箱查单）。
                  </span>
                </div>

                <div class="total-summary">
                  <template v-if="checkoutChannel === 'alipay' && session.alipayEnabled && alipayFeeCents > 0">
                    <div class="total-row sub-fee-row">
                      <span>商品金额<template v-if="quantity > 1">（¥{{ money(pack.price) }} × {{ quantity }}）</template></span>
                      <span class="tabular">¥{{ money(totalCents) }}</span>
                    </div>
                    <div class="total-row sub-fee-row">
                      <span>支付通道手续费（{{ alipayFeePercent }}% 费率）</span>
                      <span class="tabular fee-amt">+¥{{ money(alipayFeeCents) }}</span>
                    </div>
                  </template>

                  <div class="total-row main" :class="{ 'total-divider': checkoutChannel === 'alipay' && session.alipayEnabled && alipayFeeCents > 0 }">
                    <div>
                      <span class="total-label">{{ checkoutChannel === 'cny' ? '1688 店铺应付' : '应付总额' }}</span>
                      <small v-if="checkoutChannel === 'cny' && cnyUnitCents != null && quantity > 1" class="tabular" style="display: block; color: var(--muted)">
                        ¥{{ money(cnyUnitCents) }} × {{ quantity }}（1688 店内支持选份数）
                      </small>
                      <small v-else-if="checkoutChannel === 'usdt' && quantity > 1" class="tabular" style="display: block; color: var(--muted)">
                        ¥{{ money(pack.price) }} × {{ quantity }}
                      </small>
                    </div>
                    <div class="total-price-wrap">
                      <strong v-if="payableCents != null" class="tabular">¥{{ money(payableCents) }}</strong>
                      <strong v-else-if="checkoutChannel === 'cny'" class="is-text-price">以 1688 店内标价为准</strong>
                      <strong v-else class="tabular">—</strong>
                      <small v-if="checkoutChannel === 'alipay' && session.alipayEnabled">
                        含 {{ alipayFeePercent }}% 支付通道费 · 扫码自动发卡
                      </small>
                      <small v-else-if="checkoutChannel === 'cny'">
                        {{ cnyUnitCents != null ? '已同步 1688 合作店铺售价 · 跳转微信付款发卡' : '扫码进 1688 合作店铺选购对应规格' }}
                      </small>
                      <small v-else-if="estimate" class="tabular">
                        ≈ {{ estimate }} {{ selectedCryptoAsset }}（1 {{ selectedCryptoAsset }} ≈ {{ rateLabel.split('≈')[1]?.trim() || rateLabel }} · 无手续费）
                      </small>
                    </div>
                  </div>
                </div>

                <label v-if="checkoutChannel !== 'cny'" class="confirm-check">
                  <input v-model="confirmed" type="checkbox" :disabled="busy || adminPreview" />
                  <span>
                    我已阅读并同意左方
                    <button type="button" class="inline-tab-link" @click="activeDocTab = 'notice'">购买须知与质保</button>、
                    <RouterLink :to="`${shopPrefix}/terms`" target="_blank" class="terms-link">服务条款</RouterLink>
                    及
                    <RouterLink :to="`${shopPrefix}/privacy`" target="_blank" class="terms-link">隐私政策</RouterLink>。
                  </span>
                </label>

                <p v-if="submitError" class="app-error" role="alert">{{ submitError }}</p>

                <button
                  type="submit"
                  class="app-btn full-width submit-btn"
                  :disabled="busy || (checkoutChannel !== 'cny' && (!canPurchase || adminPreview))"
                >
                  <PaymentMethodIcon
                    :method="checkoutChannel === 'cny' ? 'wechat' : checkoutChannel === 'alipay' ? 'alipay' : 'usdt'"
                    :size="20"
                  />
                  <span>
                    {{
                      busy
                        ? '正在创建订单…'
                        : checkoutChannel === 'cny'
                          ? `微信扫码（跳 1688 店铺）${payableCents != null ? ` · ¥${money(payableCents)}` : ''}`
                          : !canPurchase
                            ? '当前规格暂时缺货'
                            : checkoutChannel === 'alipay' && session.alipayEnabled
                              ? `使用支付宝支付 ¥${money(payableCents)}`
                              : `使用 ${selectedCryptoAsset} 支付 ¥${money(payableCents)}`
                    }}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>

        <CnyQrDialog
          v-if="cnyPurchaseUrl"
          ref="cnyQrDialog"
          :url="cnyPurchaseUrl"
          :title="session.alipayEnabled ? '微信扫码支付（跳 1688 店铺）' : `${cnyLabel}（跳 1688 店铺）`"
          :spec-label="selectedOption?.label || pack.name"
          :price-text="cnyTotalCents != null ? money(cnyTotalCents) : ''"
          :is-direct-item="hasSpecificCnyLink"
          :wechat-only="session.alipayEnabled"
        />
      </template>
    </div>
  </StoreLayout>
</template>

<style scoped>
.checkout-wrap {
  max-width: 1380px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.checkout-top-nav {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.top-nav-hint {
  font-size: 11.5px;
  color: var(--muted);
}

.checkout-header {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}
.checkout-header h1 {
  margin: 6px 0 0;
  font-size: clamp(22px, 2.4vw, 27px);
  font-weight: 700;
  letter-spacing: -0.03em;
}

.step-track {
  list-style: none;
  margin: 0;
  padding: 3px;
  border-radius: 9px;
  background: var(--surface);
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-wrap: wrap;
}
.step-track li {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 11px;
  border-radius: 7px;
  color: var(--muted);
  font-size: 12px;
  font-weight: 500;
}
.step-track li b {
  width: 17px;
  height: 17px;
  border-radius: 50%;
  background: var(--card);
  color: var(--muted);
  font-size: 10.5px;
  font-weight: 650;
  display: inline-grid;
  place-items: center;
}
.step-track li.active {
  background: var(--card);
  color: var(--ink);
  font-weight: 650;
  box-shadow: var(--seg-active-shadow);
}
.step-track li.active b {
  background: var(--accent-solid);
  color: var(--accent-ink);
}

.checkout-columns {
  display: grid;
  grid-template-columns: minmax(0, 1.08fr) minmax(510px, 0.92fr);
  gap: 22px;
  align-items: start;
}

.col-left,
.col-right {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}
.col-right {
  position: sticky;
  top: 76px;
}

.summary-top {
  display: flex;
  align-items: center;
  gap: 16px;
}

.product-logo-box {
  width: 76px;
  height: 76px;
  border-radius: 20px;
  background:
    radial-gradient(circle at 22% 18%, rgba(52, 211, 153, 0.28), transparent 68%),
    var(--art-pine-bg, var(--surface));
  border: 1px solid rgba(255, 255, 255, 0.92);
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
  box-shadow:
    0 14px 30px -8px rgba(15, 23, 42, 0.15),
    0 4px 10px -2px rgba(15, 23, 42, 0.06),
    0 0 0 1px rgba(15, 23, 42, 0.055),
    inset 0 1px 0 rgba(255, 255, 255, 0.96);
  transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1);
}
.product-summary-card:hover .product-logo-box {
  transform: translateY(-2px) scale(1.03);
}
[data-theme="dark"] .product-logo-box {
  border-color: rgba(255, 255, 255, 0.14);
  box-shadow:
    0 14px 30px -8px rgba(0, 0, 0, 0.6),
    0 4px 10px rgba(0, 0, 0, 0.35),
    inset 0 1px 0 rgba(255, 255, 255, 0.14);
}
.product-logo-box.is-amber {
  background:
    radial-gradient(circle at 22% 18%, rgba(251, 146, 60, 0.26), transparent 68%),
    var(--art-amber-bg, var(--surface));
}
.product-logo-box.is-ocean {
  background:
    radial-gradient(circle at 22% 18%, rgba(56, 189, 248, 0.26), transparent 68%),
    var(--art-ocean-bg, var(--surface));
}
.product-logo-box.is-indigo {
  background:
    radial-gradient(circle at 22% 18%, rgba(129, 140, 248, 0.28), transparent 68%),
    var(--art-indigo-bg, var(--surface));
}
.product-logo-box img {
  width: 44px;
  height: 44px;
  object-fit: contain;
  filter: drop-shadow(0 4px 10px rgba(15, 23, 42, 0.1));
}

.summary-copy {
  flex: 1;
  min-width: 0;
}
.summary-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 6px;
}
.summary-copy h1 {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
  letter-spacing: -0.025em;
  color: var(--ink);
  line-height: 1.25;
}
.summary-copy p {
  margin: 4px 0 0;
  font-size: 12.5px;
  color: var(--muted);
  line-height: 1.5;
}

.sku-section {
  margin-top: 16px;
  padding-top: 15px;
  border-top: 1px solid var(--border);
}
.section-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 9px;
  font-size: 12.5px;
  font-weight: 600;
}
.section-label small {
  color: var(--muted);
  font-weight: 450;
}
.sku-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
.sku-grid.cols-2 {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.sku-grid.cols-1 {
  grid-template-columns: 1fr;
}
.sku-option {
  padding: 12px 14px;
  border-radius: var(--r-md);
  border: 1.5px solid var(--border-strong);
  background: var(--card-subtle);
  text-align: left;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 5px;
  min-width: 0;
  transition: border-color 0.14s ease, background-color 0.14s ease, box-shadow 0.14s ease;
}
.sku-option:hover {
  background: var(--surface);
}
.sku-option.selected {
  background: var(--accent-tint);
  border-color: var(--accent);
  box-shadow: 0 0 0 1px var(--accent);
}
.sku-option.disabled {
  opacity: 0.55;
}
.sku-title {
  font-size: 13.5px;
  font-weight: 680;
  color: var(--ink);
  line-height: 1.35;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sku-hint {
  font-size: 11.5px;
  color: var(--muted);
  font-weight: 450;
  line-height: 1.4;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sku-option-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 3px;
}
.sku-price-group {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.sku-save-pill {
  display: inline-flex;
  align-items: center;
  padding: 1px 6.5px;
  border-radius: 999px;
  background: var(--positive-bg);
  border: 1px solid var(--positive-border);
  color: var(--positive-ink);
  font-size: 10.5px;
  font-weight: 680;
  white-space: nowrap;
}
.sku-price {
  font-size: 16px;
  font-weight: 740;
  color: var(--price-ink);
  flex-shrink: 0;
}
.sku-pending {
  font-size: 12.5px;
  color: var(--muted);
  flex-shrink: 0;
}
.sku-stock {
  font-size: 11.5px;
  color: var(--muted);
  flex-shrink: 0;
}
.sku-stock.is-live {
  color: var(--positive-ink);
  font-weight: 600;
}

/* Clean Minimalist Tabbed Guide Card */
.doc-card {
  padding: 0;
  overflow: hidden;
  scroll-margin-top: 90px;
}
.doc-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 11px 16px;
  background: var(--card-subtle);
  border-bottom: 1px solid var(--border);
  flex-wrap: wrap;
}
.doc-tabs button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 12px;
  font-size: 13px;
}
.doc-body {
  padding: 14px 18px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  font-size: 13px;
  line-height: 1.65;
  color: var(--ink-2);
}

.guide-rules-block {
  margin-top: 2px;
}
.guide-rules-block h3 {
  margin: 0 0 8px;
  font-size: 13.5px;
  font-weight: 680;
  color: var(--ink);
}
.guide-highlights {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.guide-highlights li {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 9px 12px;
  border-radius: 9px;
  background: var(--card-subtle);
  border: 1px solid var(--border);
}
.guide-highlights li.is-warn {
  background: rgba(245, 158, 11, 0.06);
  border-color: var(--warn-border);
}
.hl-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 6px;
  background: var(--positive-bg);
  border: 1px solid var(--positive-border);
  color: var(--positive-ink);
  font-size: 11.5px;
  font-weight: 680;
  white-space: nowrap;
  flex-shrink: 0;
  margin-top: 1px;
}
.guide-highlights li.is-warn .hl-tag {
  background: var(--warn-bg);
  border-color: var(--warn-border);
  color: var(--warn-ink);
}
.hl-text {
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--ink-2);
}

/* Warranty Collapsible Box */
.doc-warranty {
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  background: var(--card-subtle);
  overflow: hidden;
}
.doc-warranty summary {
  cursor: pointer;
  list-style: none;
  padding: 10px 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13.5px;
  font-weight: 680;
  color: var(--ink);
}
.doc-warranty summary::-webkit-details-marker {
  display: none;
}
.sum-chev {
  color: var(--muted);
  transition: transform 0.16s ease;
  flex-shrink: 0;
}
.doc-warranty[open] .sum-chev,
.raw-desc-details[open] .sum-chev {
  transform: rotate(180deg);
}
.warranty-inner {
  padding: 10px 14px 13px;
  border-top: 1px solid var(--border);
  background: var(--card);
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 12.5px;
}
.warranty-lead {
  margin: 0;
  color: var(--ink);
  font-weight: 560;
}
.w-bullets {
  margin: 0;
  padding-left: 18px;
  color: var(--ink-2);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.w-excl-box {
  margin-top: 2px;
  padding: 9px 11px;
  border-radius: 8px;
  background: var(--card-subtle);
  border: 1px dashed var(--border-strong);
}
.w-excl-box strong {
  display: block;
  font-size: 12px;
  color: var(--ink-2);
  margin-bottom: 4px;
}
.w-excl-box ul {
  margin: 0;
  padding-left: 17px;
  color: var(--muted);
  font-size: 12px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.raw-desc-details {
  padding-top: 4px;
}
.raw-desc-details summary {
  cursor: pointer;
  list-style: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 580;
  color: var(--muted);
}
.raw-desc-details summary:hover {
  color: var(--ink);
}
.raw-desc-details summary::-webkit-details-marker {
  display: none;
}
.raw-desc-box {
  margin-top: 8px;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--card-subtle);
  border: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
  color: var(--muted);
  overflow-wrap: anywhere;
}
.raw-desc-box p {
  margin: 0;
}

/* 02 Step-by-Step Usage Flow */
.flow-steps {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}
.flow-steps li {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px 0;
}
.flow-steps li:first-child {
  padding-top: 2px;
}
.flow-steps li + li {
  border-top: 1px solid var(--border);
}
.step-badge {
  width: 26px;
  height: 26px;
  border-radius: 8px;
  background: var(--doc-green-bg);
  border: 1px solid var(--doc-green-line);
  color: var(--positive-ink);
  font-size: 12.5px;
  font-weight: 720;
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
  margin-top: 1px;
}
.step-main {
  flex: 1;
  min-width: 0;
}
.step-main strong {
  display: block;
  font-size: 13.5px;
  font-weight: 680;
  color: var(--ink);
  margin-bottom: 3px;
}
.step-main p {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--muted);
}
.step-links {
  margin-top: 8px;
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}
.step-link-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 10px;
  border-radius: 7px;
  border: 1px solid var(--border-strong);
  background: var(--card-subtle);
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-2);
  transition: all 0.14s ease;
}
.step-link-pill:hover {
  border-color: var(--accent-border);
  color: var(--ink);
}
.step-link-pill.primary {
  background: var(--positive-bg);
  border-color: var(--positive-border);
  color: var(--positive-ink);
}
.step-link-pill.primary:hover {
  background: var(--accent-solid);
  border-color: var(--accent-solid);
  color: #ffffff;
}

.flow-foot {
  margin-top: 4px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  font-size: 12px;
  color: var(--muted);
}
.flow-help-link {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-weight: 640;
  color: var(--accent);
}
.flow-help-link:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}

.checkout-form-card {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px 18px;
}
.shop-banner {
  padding: 8px 11px;
  border-radius: var(--r-md);
  background: var(--accent-soft);
  border: 1px solid var(--accent-border);
  font-size: 12px;
}

.co-spec-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border-radius: var(--r-md);
  border: 1px solid var(--border);
  background: var(--card-subtle);
}
.co-spec-info {
  min-width: 0;
  flex: 1;
}
.co-spec-info small {
  display: block;
  font-size: 11px;
  color: var(--muted);
  margin-bottom: 2px;
}
.co-spec-info strong {
  display: block;
  font-size: 13px;
  font-weight: 660;
  color: var(--ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.qty-stepper {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.qty-stepper strong {
  min-width: 34px;
  text-align: center;
  font-size: 13.5px;
}
.qty-stepper strong small {
  margin-left: 2px;
  font-size: 11px;
  font-weight: 500;
  color: var(--muted);
}

.co-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
}
.co-section.is-first {
  padding-top: 4px;
  border-top: 0;
}
.qty-inline-row {
  padding-bottom: 10px;
}
.total-divider {
  padding-top: 10px;
  border-top: 1px dashed var(--border-strong);
}
.co-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
  font-weight: 650;
  color: var(--ink);
}
.co-section-head small {
  font-size: 11px;
  font-weight: 450;
  color: var(--muted);
}
.note-toggle-btn {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--accent);
}
.note-toggle-btn:hover {
  text-decoration: underline;
  text-underline-offset: 2px;
}

.co-footer {
  display: flex;
  flex-direction: column;
  gap: 11px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
}
.total-label {
  font-size: 13px;
  font-weight: 650;
  color: var(--ink);
}
.inline-tab-link {
  color: var(--accent);
  font-weight: 600;
  padding: 0;
  font-size: inherit;
}
.inline-tab-link:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}

.buyer-units,
.shipping-box {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.buyer-unit-box {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.buyer-unit-box.is-multi,
.shipping-box {
  padding: 13px;
  border-radius: var(--r-md);
  border: 1px solid var(--border);
  background: var(--card-subtle);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.unit-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12.5px;
}
.copy-unit-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11.5px;
  color: var(--accent);
  font-weight: 600;
}
.field-item {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.field-item label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ink);
}
.req {
  color: var(--danger-ink);
}
.field-tip {
  font-size: 11px;
  color: var(--muted);
}
.field-grid-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.field-grid-3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

.net-picks {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}
.net-pick-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 34px;
  padding: 4px 6px;
  border-radius: var(--r-md);
  border: 1px solid var(--border-strong);
  background: var(--card-subtle);
  font-size: 11.5px;
  font-weight: 560;
  color: var(--ink-2);
  white-space: nowrap;
}
.net-pick-btn.active {
  background: var(--accent-tint);
  border-color: var(--accent);
  color: var(--ink);
  font-weight: 660;
  box-shadow: 0 0 0 1px var(--accent);
}

.total-summary {
  padding: 11px 14px;
  border-radius: var(--r-md);
  background: var(--card-subtle);
  border: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.total-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12.5px;
  color: var(--muted);
}
.total-row.main {
  color: var(--ink);
  font-weight: 600;
}
.total-price-wrap {
  text-align: right;
}
.total-price-wrap strong {
  display: block;
  font-size: 22px;
  font-weight: 720;
  letter-spacing: -0.03em;
  color: var(--price-ink);
}
.total-price-wrap small {
  font-size: 11.5px;
  color: var(--muted);
  font-weight: 450;
}

.confirm-check {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  font-size: 12.5px;
  color: var(--ink-2);
  line-height: 1.5;
  cursor: pointer;
}
.confirm-check input {
  margin-top: 2px;
}
.terms-link {
  color: var(--accent);
  font-weight: 600;
}
.terms-link:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}

.submit-btn {
  min-height: 46px;
  font-size: 14.5px;
  font-weight: 680;
  gap: 8px;
}

.co-spec-qty-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 13px;
  border-radius: var(--r-md);
  background: var(--card-subtle);
  border: 1px solid var(--border);
}
.co-spec-qty-bar .co-spec-info {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.co-spec-title-row {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}
.co-spec-qty-bar .co-spec-info strong {
  font-size: 13.5px;
  font-weight: 660;
  color: var(--ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.co-spec-qty-bar .co-spec-info small {
  font-size: 11.5px;
  color: var(--muted);
}

.pay-methods-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.pay-bento {
  display: grid;
  grid-template-columns: minmax(0, 1.06fr) minmax(0, 0.94fr);
  gap: 10px;
  align-items: stretch;
}
.pay-bento.single-col {
  grid-template-columns: 1fr;
}
.pay-right-stack {
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.pay-card {
  padding: 12px 13px;
  border-radius: 10px;
  background: var(--card-subtle);
  border: 1.5px solid var(--border-strong);
  display: flex;
  flex-direction: column;
  gap: 10px;
  cursor: pointer;
  user-select: none;
  transition: border-color 0.15s ease, background-color 0.15s ease, box-shadow 0.15s ease;
}
.pay-card.is-usdt {
  justify-content: flex-start;
  gap: 11px;
}
.pay-card.is-stacked {
  flex: 1;
  justify-content: center;
  gap: 6px;
  padding: 11px 13px;
}
.pay-card:hover {
  border-color: var(--accent-border);
  background: var(--card);
}
.pay-card.active {
  background: var(--card);
  border-color: var(--accent);
  box-shadow: 0 0 0 1px var(--accent);
}
.pay-card-top {
  display: flex;
  align-items: flex-start;
  gap: 9px;
}
.pay-radio {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  border: 1.5px solid var(--border-strong);
  background: var(--card);
  margin-top: 6px;
  flex-shrink: 0;
  position: relative;
  transition: border-color 0.14s ease, background-color 0.14s ease;
}
.pay-radio.checked {
  border-color: var(--accent);
  background: var(--accent);
}
.pay-radio.checked::after {
  content: '';
  position: absolute;
  inset: 3.5px;
  border-radius: 50%;
  background: #ffffff;
}
.pay-card-titles {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}
.pay-title-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
}
.pay-card-titles strong {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--ink);
  line-height: 1.3;
}
.pay-card-titles > span {
  font-size: 11.5px;
  color: var(--muted);
  line-height: 1.4;
}
.pay-online-tag {
  font-style: normal;
  font-size: 10.5px;
  font-weight: 600;
  padding: 1.5px 6px;
  border-radius: 4px;
  background: var(--surface);
  border: 1px solid var(--border);
  color: var(--ink-2);
  white-space: nowrap;
}
.fee-free-pill {
  display: inline-flex;
  align-items: center;
  padding: 1.5px 7px;
  border-radius: 4px;
  font-size: 10.5px;
  font-weight: 680;
  color: var(--positive-ink);
  background: var(--positive-bg);
  border: 1px solid var(--positive-border);
  white-space: nowrap;
}
.fee-rate-note {
  margin: 0;
  padding-left: 25px;
  font-size: 12px;
  color: var(--ink-2);
  line-height: 1.45;
}
.fee-rate-note strong {
  color: var(--warn-ink);
  font-weight: 700;
}
.cny-sync-note {
  margin: 0;
  padding-left: 25px;
  font-size: 12px;
  color: var(--ink-2);
  line-height: 1.45;
}
.cny-sync-note strong {
  color: var(--ink);
  font-weight: 700;
}
.cny-redirect-notice {
  padding: 10px 13px;
  border-radius: var(--r-md);
  background: var(--surface);
  border: 1px solid var(--border-strong);
  font-size: 12px;
  line-height: 1.55;
  color: var(--ink-2);
}
.cny-redirect-notice strong {
  color: var(--ink);
  font-weight: 660;
}
.total-price-wrap strong.is-text-price {
  font-size: 15px;
  font-weight: 680;
  letter-spacing: -0.01em;
}
.usdt-inline-nets {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
  flex: 1;
  align-content: stretch;
}
.usdt-net-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 35px;
  padding: 5px 9px;
  border-radius: 6px;
  background: var(--surface);
  border: 1px solid var(--border);
  font-size: 11.5px;
  font-weight: 580;
  color: var(--ink-2);
  white-space: nowrap;
  transition: all 0.14s ease;
}
.usdt-net-chip:hover {
  border-color: var(--border-strong);
  color: var(--ink);
}
.usdt-net-chip.selected {
  background: var(--accent-tint);
  border-color: var(--accent);
  color: var(--ink);
  font-weight: 660;
}
.pay-helper-link {
  font-size: 11.5px;
  color: var(--accent);
  font-weight: 560;
  text-decoration: underline;
  text-underline-offset: 3px;
}
.sub-fee-row {
  font-size: 12px;
}
.sub-fee-row .fee-amt {
  color: var(--warn-ink);
  font-weight: 620;
}

.channel-switcher {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(92px, 1fr));
  gap: 6px;
  padding: 4px;
  border-radius: var(--r-md);
  background: var(--card-subtle);
  border: 1px solid var(--border);
}
.channel-tab {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 34px;
  padding: 0 10px;
  border-radius: calc(var(--r-md) - 2px);
  font-size: 12.5px;
  font-weight: 600;
  color: var(--muted);
  transition: all 0.14s ease;
}
.channel-tab:hover {
  color: var(--ink);
}
.channel-tab.active {
  background: var(--card);
  color: var(--ink);
  box-shadow: var(--btn-shadow);
  border: 1px solid var(--border-strong);
}

.cny-channel-box {
  padding: 13px 14px;
  border-radius: var(--r-md);
  background: var(--positive-bg);
  border: 1px solid var(--positive-border);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.cny-channel-title {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 13.5px;
  color: var(--positive-ink);
}
.cny-channel-box p {
  margin: 0;
  font-size: 12.5px;
  color: var(--ink-2);
  line-height: 1.55;
}
.cny-tips-list {
  margin: 0;
  padding-left: 17px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
  color: var(--ink-2);
  line-height: 1.55;
}
.cny-sub-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.cny-quick-link {
  width: 100%;
  text-align: left;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 9px 12px;
  border-radius: var(--r-md);
  border: 1px dashed var(--border-strong);
  background: var(--card-subtle);
  font-size: 12px;
  font-weight: 580;
  color: var(--ink-2);
  transition: border-color 0.14s ease, color 0.14s ease, background 0.14s ease;
}
.cny-quick-link:hover {
  border-color: var(--accent-border);
  background: var(--accent-soft);
  color: var(--ink);
}
.muted-p {
  margin: 0;
  color: var(--muted);
  font-size: 13px;
}
.coming-head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}
.coming-head h2 {
  margin: 0 0 4px;
  font-size: 17px;
  font-weight: 680;
}
.coming-icon {
  width: 36px;
  height: 36px;
  border-radius: var(--r-md);
  background: var(--warn-bg);
  color: var(--warn-ink);
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
}
.coming-list {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12.5px;
  color: var(--ink-2);
  line-height: 1.6;
}
.inline-actions {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

@media (max-width: 1120px) {
  .checkout-columns {
    grid-template-columns: minmax(0, 1fr);
  }
  .col-right {
    position: static;
  }
}
@media (max-width: 680px) {
  .checkout-top-nav {
    flex-wrap: wrap;
    gap: 6px;
  }
  .summary-top {
    align-items: flex-start;
    gap: 12px;
    flex-wrap: wrap;
  }
  .product-logo-box {
    width: 56px;
    height: 56px;
    border-radius: 14px;
  }
  .product-logo-box img {
    width: 34px;
    height: 34px;
  }
  .summary-copy {
    min-width: calc(100% - 72px);
  }
  .summary-copy h1 {
    font-size: 17.5px;
  }
  .sku-grid,
  .sku-grid.cols-2,
  .pay-bento {
    grid-template-columns: 1fr;
  }
  .sku-title,
  .sku-hint {
    white-space: normal;
  }
  .co-spec-qty-bar {
    flex-wrap: wrap;
    gap: 10px;
  }
  .co-spec-qty-bar .co-spec-info {
    width: 100%;
  }
  .co-spec-qty-bar .co-spec-info strong {
    white-space: normal;
  }
  .doc-heading {
    padding: 10px 12px;
  }
  .doc-tabs {
    width: 100%;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .doc-tabs button {
    justify-content: center;
    padding: 6px 8px;
    font-size: 12.5px;
  }
  .doc-body {
    padding: 12px 13px 14px;
  }
  .checkout-form-card {
    padding: 14px 13px;
  }
}
@media (max-width: 560px) {
  .field-grid-2,
  .field-grid-3 {
    grid-template-columns: 1fr;
  }
}
@media (max-width: 380px) {
  .usdt-inline-nets {
    grid-template-columns: 1fr;
  }
}
</style>
