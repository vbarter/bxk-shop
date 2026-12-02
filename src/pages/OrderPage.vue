<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeft, Check, Clock3, Copy, ExternalLink, LogOut, QrCode, RefreshCw, ShieldCheck, Sparkles, Wallet } from '@lucide/vue'
import StoreLayout from '../components/app/StoreLayout.vue'
import AsyncState from '../components/app/AsyncState.vue'
import UsdtPaymentPanel from '../components/app/UsdtPaymentPanel.vue'
import AlipayPaymentPanel from '../components/app/AlipayPaymentPanel.vue'
import PaymentMethodIcon from '../components/app/PaymentMethodIcon.vue'
import OrderRefundPanel from '../components/app/OrderRefundPanel.vue'
import CnyQrDialog from '../components/app/CnyQrDialog.vue'
import { ApiError } from '../lib/transport'
import { api, date, money, orderLabel, paymentLabel, refreshSession, session, type Order } from '../lib/api'
import { trackEvent } from '../lib/tracker'
import { buildShopPrefix } from '../lib/shop-context'

const route = useRoute()
const router = useRouter()

const order = ref<Order>()
const effectiveShopSlug = computed(() =>
  typeof route.params.slug === 'string' && route.params.slug
    ? route.params.slug
    : order.value?.snapshot?.shop?.slug || ''
)
const shopPrefix = computed(() => buildShopPrefix(effectiveShopSlug.value))
const loading = ref(true)
const error = ref('')
const needsQuery = ref(false)
const actionError = ref('')
const busy = ref(false)
const refundBusy = ref(false)
const supplementText = ref('')
const supportText = ref('')
const copiedVerify = ref(false)
const copiedPortalUrl = ref('')
const nowMs = ref(Date.now())
const cancelDialog = ref<HTMLDialogElement>()
const cnyQrDialog = ref<InstanceType<typeof CnyQrDialog>>()

let readVersion = 0
let alive = true
let copyTimer: ReturnType<typeof setTimeout> | undefined
let urlCopyTimer: ReturnType<typeof setTimeout> | undefined

const preferredNetwork = computed(() => (typeof route.query.network === 'string' ? route.query.network : undefined))
const minutesLeft = computed(() => Math.max(0, Math.ceil((new Date(order.value?.expires_at || 0).getTime() - nowMs.value) / 60000)))
const showUsdtPayment = computed(() => order.value?.status === 'pending' && session.paymentEnabled && minutesLeft.value > 0)
const showAlipayPayment = computed(() => order.value?.status === 'pending' && session.alipayEnabled && minutesLeft.value > 0)
const activePayMethod = ref<'alipay' | 'usdt'>(
  route.query.network ? 'usdt' : 'alipay'
)

watch(
  [showAlipayPayment, showUsdtPayment, () => order.value?.alipay?.status, () => order.value?.usdt?.status],
  ([ali, usdt, aliSt, usdtSt]) => {
    if (ali && !usdt) activePayMethod.value = 'alipay'
    else if (usdt && !ali) activePayMethod.value = 'usdt'
    else if (route.query.pay === 'alipay' || aliSt === 'open') activePayMethod.value = 'alipay'
    else if (route.query.network || usdtSt === 'open') activePayMethod.value = 'usdt'
  },
  { immediate: true }
)

const paymentMethodText = computed(() => {
  const o = order.value
  if (o?.paymentChannel?.startsWith('alipay:')) return '支付宝扫码直付'
  if (o?.paymentChannel === 'simulator') return '本地模拟付款'
  if (o?.paymentChannel?.startsWith('usdt:')) return 'USDT · ' + o.paymentChannel.slice(5).toUpperCase()
  if (o?.alipay?.status === 'open') return '支付宝扫码待付'
  if (o?.usdt) return 'USDT · ' + o.usdt.label
  if (showAlipayPayment.value) return '支付宝扫码'
  return showUsdtPayment.value ? 'USDT' : '—'
})

const cleanedDeliveryText = computed(() => {
  const o = order.value
  const raw = String(o?.supplier?.verifyCode || o?.delivery_note || o?.supplier?.deliverySummary || '').trim()
  return raw.replace(/[；;]\s*自动发货\s+auto\s*$/i, '').trim()
})

interface RedemptionStep {
  title: string
  desc: string
  links?: { label: string; url: string; primary?: boolean }[]
}

const deliveryGuide = computed(() => {
  const o = order.value
  if (!o || o.snapshot.kind === 'agent_activation') {
    return { codeLabel: '交付凭证', copyLabel: '一键复制', steps: [] as RedemptionStep[] }
  }
  const text = cleanedDeliveryText.value
  const pid = o.snapshot.productId || ''
  const name = o.snapshot.name || ''
  const embeddedUrls = (text.match(/https?:\/\/[^\s。，)<"'；;]+/gi) || [])
    .filter(u => !/chatgpt\.com\/api\/auth\/session|2fa\.(live|fun)/i.test(u))

  const isSessionCdk = ['p-2963', 'p-2961', 'p-2964', 'p-2965'].includes(pid) || /^ZC-[A-Z0-9-]+$/i.test(text)
  const isFinishedAccount = /成品|账号/.test(name) && !/充值/.test(name)
  const isSms = /接码|短信|实体卡/.test(name)
  const isClaudeUid = /claude/i.test(name) && !isFinishedAccount

  if (isSessionCdk) {
    return {
      codeLabel: '专属兑换码（CDK）',
      copyLabel: '复制兑换码',
      steps: [
        {
          title: '复制上方专属兑换码（CDK）',
          desc: '点击上方「复制兑换码」按钮，保存好以 ZC- 开头的完整兑换码。',
        },
        {
          title: '获取目标 ChatGPT 账号 Session',
          desc: '电脑浏览器保持目标 ChatGPT 个人空间登录，打开下方页面全选复制整段 JSON（Ctrl+A / Cmd+A）。',
          links: [{ label: '打开 Session 获取页', url: 'https://chatgpt.com/api/auth/session' }],
        },
        {
          title: '前往兑换中心验证并秒充',
          desc: '打开兑换中心先验证兑换码；进入第 2 步时请确保输入框为空，只粘贴 1 份完整 Session JSON（切勿重复粘贴两次），点击「预检」提交约 1 分钟生效。',
          links: [{ label: '前往 CDK 自助兑换中心', url: 'https://admallfb.xyz/zh', primary: true }],
        },
      ],
    }
  }

  if (isFinishedAccount) {
    return {
      codeLabel: '独享账号与 2FA 密钥凭证',
      copyLabel: '复制账号凭证',
      steps: [
        { title: '提取上方账号密码与 2FA 密钥', desc: '复制上方发放的账号、密码及最后一串 2FA 密钥字符串。' },
        {
          title: '登录官网并生成 6 位动态验证码',
          desc: '输入账号密码后，打开下方 2FA 工具粘贴密钥生成 6 位动态码完成首登；固定纯净 IP 满 7 天后再改密码。',
          links: [{ label: '打开 2FA 验证码工具', url: 'https://2fa.live/', primary: true }],
        },
      ],
    }
  }

  if (isSms) {
    const smsUrl = embeddedUrls[0] || (pid === 'p-1858' ? 'https://chong.10666.xyz/sms' : '')
    return {
      codeLabel: '专属接码手机号与链接',
      copyLabel: '复制号码信息',
      steps: [
        { title: '先在验证页填入手机号点击发送', desc: '复制上方美国手机号填入 ChatGPT / Codex 验证框并点击发送短信（必须先发送激活通道）。' },
        {
          title: '打开接码链接读取 6 位短信码',
          desc: '打开接码网页查看最新到达的 6 位验证码，填回验证框即可完成绑定。',
          links: smsUrl ? [{ label: '打开短信接码页', url: smsUrl, primary: true }] : undefined,
        },
      ],
    }
  }

  if (isClaudeUid) {
    return {
      codeLabel: '专属兑换码（CDK）',
      copyLabel: '复制兑换码',
      steps: [
        { title: '确认 Claude 旧订阅已到期且无逾期账单', desc: '登录 Claude 检查 Billing 页面确认处于免费无欠费状态。' },
        {
          title: '填入兑换码与 Claude Account UID',
          desc: '在 Claude 设置复制 Account UID，打开上方附带的自助充值网址填入兑换码与 UID 提交，1–3 分钟自动开通。',
          links: embeddedUrls[0] ? [{ label: '前往自助兑换中心', url: embeddedUrls[0], primary: true }] : undefined,
        },
      ],
    }
  }

  return {
    codeLabel: '专属兑换码（CDK）/ 交付凭证',
    copyLabel: '复制兑换码',
    steps: [
      { title: '复制上方兑换码（CDK）', desc: '点击上方按钮复制发放的完整兑换码与兑换说明。' },
      ...( /chatgpt/i.test(name)
        ? [{
            title: '获取目标账号登录凭证（Session）',
            desc: '切回 ChatGPT 个人空间并保持浏览器登录，打开下方页面全选复制（Ctrl+A / Cmd+A）。',
            links: [{ label: '打开 Session 获取页', url: 'https://chatgpt.com/api/auth/session' }],
          }]
        : []),
      {
        title: '打开兑换入口提交自动秒充',
        desc: '进入随卡附带的自助兑换网址，填入兑换码与目标账号凭证提交，约 1–3 分钟完成开通后刷新页面即可生效。',
        links: embeddedUrls[0] ? [{ label: '前往自助兑换中心', url: embeddedUrls[0], primary: true }] : undefined,
      },
    ],
  }
})

async function copyPortal(url: string) {
  clearTimeout(urlCopyTimer)
  try {
    await navigator.clipboard.writeText(url)
    copiedPortalUrl.value = url
    urlCopyTimer = setTimeout(() => { copiedPortalUrl.value = '' }, 2200)
  } catch {}
}

async function load(silent = false) {
  const ver = ++readVersion
  if (!silent) loading.value = true
  error.value = ''
  needsQuery.value = false
  try {
    const res = await api<Order>('/orders/' + route.params.id)
    if (alive && ver === readVersion) {
      order.value = res
      if (res.snapshot.kind === 'agent_activation' && res.payment === 'paid' && session.user && session.user.role === 'customer') {
        void refreshSession()
      }
    }
  } catch (e) {
    if (alive && ver === readVersion) {
      needsQuery.value = e instanceof ApiError && e.status === 401
      error.value = needsQuery.value ? '订单临时查看会话已过期，请使用下单邮箱和查询密码重新验证。' : (e as Error).message
    }
  } finally {
    if (alive && ver === readVersion) loading.value = false
  }
}

async function act(action: string, data: Record<string, unknown> = {}) {
  if (busy.value || refundBusy.value) return
  readVersion++
  busy.value = true
  actionError.value = ''
  try {
    order.value = await api<Order>(`/orders/${route.params.id}/${action}`, data)
    if (order.value?.snapshot.kind === 'agent_activation' && order.value?.payment === 'paid') {
      void refreshSession()
    }
    supplementText.value = ''
    supportText.value = ''
    cancelDialog.value?.close()
  } catch (e) {
    actionError.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

async function lockGuest() {
  if (busy.value) return
  busy.value = true
  try {
    await api('/guest/clear', {})
    session.user = null
    await router.push(`${shopPrefix.value}/orders`)
  } catch (e) {
    actionError.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

async function copyCode(text: string) {
  clearTimeout(copyTimer)
  try {
    await navigator.clipboard.writeText(text)
    copiedVerify.value = true
    if (order.value) {
      trackEvent({
        eventType: 'code_copy',
        eventName: `复制交付卡密 · ${order.value.snapshot.name}`,
        targetSlug: order.value.snapshot.skuKey || order.value.snapshot.productId || order.value.id,
        meta: { orderId: order.value.id },
      })
    }
    copyTimer = setTimeout(() => { copiedVerify.value = false }, 2200)
  } catch {}
}

const clock = setInterval(() => { nowMs.value = Date.now() }, 1000)
const poll = setInterval(() => {
  const o = order.value
  if (!o || document.hidden || busy.value || refundBusy.value) return
  const shouldPoll =
    (o.status === 'pending' && (o.usdt?.status === 'open' || o.alipay?.status === 'open')) ||
    (o.payment === 'paid' && o.supplier && !o.supplier.terminal) ||
    !!o.refundSummary.pending
  if (shouldPoll) void load(true)
}, 5000)

onMounted(() => load())
watch(() => route.params.id, () => {
  order.value = undefined
  actionError.value = ''
  void load()
})
onUnmounted(() => {
  alive = false
  readVersion++
  clearInterval(clock)
  clearInterval(poll)
  clearTimeout(copyTimer)
  clearTimeout(urlCopyTimer)
})
</script>

<template>
  <StoreLayout :shop="order?.snapshot.shop">
    <div class="app-page detail-page">
      <RouterLink :to="`${shopPrefix}/orders`" class="app-back">
        <ArrowLeft :size="15" />返回订单查询
      </RouterLink>

      <AsyncState :loading="loading" :error="error" @retry="load()">
        <template #error-actions>
          <div v-if="needsQuery" class="recovery-btns">
            <RouterLink class="app-btn sm" :to="{ path: `${shopPrefix}/orders`, query: { orderId: String(route.params.id) } }">
              输入邮箱与查询密码查看
            </RouterLink>
            <RouterLink class="app-btn secondary sm" :to="{ path: '/login', query: { next: route.fullPath } }">
              账号登录查看
            </RouterLink>
          </div>
        </template>
      </AsyncState>

      <template v-if="order && !loading && !error">
        <header class="detail-top">
          <div>
            <span class="app-eyebrow tabular">订单编号 · {{ order.id }}</span>
            <div class="status-headline">
              <h1>{{ orderLabel(order) }}</h1>
              <span class="app-badge" :class="{ positive: order.progress.tone === 'success', warn: order.progress.tone === 'warning', danger: order.progress.tone === 'error' }">
                {{ paymentLabel(order.payment) }}
              </span>
            </div>
            <p class="status-hint">{{ order.progress.hint }}</p>
          </div>

          <div class="top-actions">
            <button type="button" class="app-btn secondary sm" :disabled="busy || refundBusy" @click="load(true)">
              <RefreshCw :size="14" />刷新状态
            </button>
            <button v-if="session.user?.guest" type="button" class="app-btn secondary sm" :disabled="busy" @click="lockGuest">
              <LogOut :size="14" />退出临时查看
            </button>
          </div>
        </header>

        <p v-if="actionError" class="app-error" role="alert">{{ actionError }}</p>

        <div class="detail-grid">
          <div class="main-col">
            <!-- Dual Cashier Switcher when both Native Alipay and USDT are active -->
            <div v-if="showAlipayPayment && showUsdtPayment" class="cashier-method-bar" role="tablist" aria-label="选择收银方式">
              <button
                type="button"
                role="tab"
                :aria-selected="activePayMethod === 'usdt'"
                :class="{ active: activePayMethod === 'usdt' }"
                @click="activePayMethod = 'usdt'"
              >
                <PaymentMethodIcon method="usdt" :size="17" />USDT 支付（无手续费）
              </button>
              <button
                type="button"
                role="tab"
                :aria-selected="activePayMethod === 'alipay'"
                :class="{ active: activePayMethod === 'alipay' }"
                @click="activePayMethod = 'alipay'"
              >
                <PaymentMethodIcon method="alipay" :size="17" />支付宝支付{{ session.alipay?.feePercent ? `（+${session.alipay.feePercent}% 通道费）` : '' }}
              </button>
            </div>

            <!-- Native Alipay Direct QR Panel -->
            <AlipayPaymentPanel
              v-if="showAlipayPayment && (!showUsdtPayment || activePayMethod === 'alipay')"
              :key="'ali-' + order.id"
              :order="order"
              :auto-generate="true"
              @updated="v => { readVersion++; order = v; if (v.snapshot.kind === 'agent_activation' && v.payment === 'paid') void refreshSession() }"
              @busy="v => { busy = v; if (v) readVersion++ }"
            />

            <!-- USDT Payment Panel -->
            <UsdtPaymentPanel
              v-if="showUsdtPayment && (!showAlipayPayment || activePayMethod === 'usdt')"
              :key="order.id"
              :order="order"
              :preferred-network="preferredNetwork"
              @updated="v => { readVersion++; order = v; if (v.snapshot.kind === 'agent_activation' && v.payment === 'paid') void refreshSession() }"
              @busy="v => { busy = v; if (v) readVersion++ }"
            />

            <!-- Optional 16688 WeChat/CNY QR Modal Entry in Cashier Area -->
            <section
              v-if="order.status === 'pending' && minutesLeft > 0 && order.cnyPurchaseUrl && session.cnyChannel?.enabled"
              class="app-panel cny-fallback-panel"
            >
              <div class="cny-fallback-copy">
                <strong>
                  <PaymentMethodIcon method="wechat" :size="17" />
                  <span>{{ session.alipayEnabled ? '微信扫码支付（跳转 1688 合作店铺）' : `${session.cnyChannel.label || '支付宝 / 微信支付'}（跳转 1688 合作店铺）` }}</span>
                </strong>
                <p>
                  {{
                    session.alipayEnabled
                      ? `需要使用微信付款？点击右侧按钮弹出二维码，手机微信扫码跳转本站 1688 合作自动发卡店付款${order.cnyPurchasePrice != null ? `（1688 同步价 ¥${money(order.cnyPurchasePrice)}）` : ''}，在 1688 页面直接提取兑换码后无需再付本单。`
                      : `不便使用链上 USDT 转账？点击右侧按钮弹出二维码，扫码跳转本站 1688 合作自动发卡店完成购买并提取兑换码（购买后无需再支付当前订单）。`
                  }}
                </p>
              </div>
              <button type="button" class="app-btn secondary sm cny-fallback-btn" @click="cnyQrDialog?.open()">
                <PaymentMethodIcon method="wechat" :size="15" />{{ session.alipayEnabled ? '微信扫码（跳 1688）' : '扫码进 1688 店铺' }}
              </button>
            </section>
            <CnyQrDialog
              v-if="order.cnyPurchaseUrl && session.cnyChannel?.enabled"
              ref="cnyQrDialog"
              :url="order.cnyPurchaseUrl"
              :title="session.alipayEnabled ? '微信扫码支付（跳 1688 店铺）' : `${session.cnyChannel.label || '支付宝 / 微信支付'}（跳 1688 店铺）`"
              :spec-label="`${order.snapshot.name} · ${order.snapshot.packageName}`"
              :price-text="order.cnyPurchasePrice != null ? money(order.cnyPurchasePrice) : ''"
              :is-direct-item="!order.cnyPurchaseUrl.includes('/shop/')"
              :wechat-only="session.alipayEnabled"
            />

            <!-- Upstream Delivery Result + Step-by-Step Redemption Guide -->
            <section v-if="cleanedDeliveryText" class="app-panel delivery-highlight">
              <div class="delivery-head">
                <span class="delivery-icon"><Sparkles :size="18" /></span>
                <div>
                  <h2>{{ order.snapshot.kind === 'agent_activation' ? '一级代理资格已开通' : '发货成功 · 兑换码与自助激活指引' }}</h2>
                  <p>{{ order.snapshot.kind === 'agent_activation' ? cleanedDeliveryText : '您的订单已完成自动发卡，请复制下方兑换码并按步骤完成充值激活。' }}</p>
                </div>
              </div>
              <div v-if="order.snapshot.kind === 'agent_activation' && order.payment === 'paid'" style="display: flex; flex-wrap: wrap; gap: 9px">
                <RouterLink to="/agent?tab=pricing" class="app-btn sm" style="border-radius: 999px; padding: 0 15px">
                  立即开设分店 / 上架商品 →
                </RouterLink>
                <RouterLink to="/" class="app-btn secondary sm" style="border-radius: 999px; padding: 0 14px">
                  按代理底价逛商城
                </RouterLink>
              </div>
              <template v-else>
                <div class="verify-code-bar">
                  <div class="verify-code-main">
                    <div class="verify-code-label-row">
                      <span class="cdk-tag">{{ deliveryGuide.codeLabel }}</span>
                      <small>请完整复制，勿遗漏前后字符</small>
                    </div>
                    <code class="tabular">{{ cleanedDeliveryText }}</code>
                  </div>
                  <button type="button" class="app-btn sm" @click="copyCode(cleanedDeliveryText)">
                    <component :is="copiedVerify ? Check : Copy" :size="13" />
                    {{ copiedVerify ? '已复制' : deliveryGuide.copyLabel }}
                  </button>
                </div>

                <div v-if="deliveryGuide.steps.length" class="delivery-steps-box">
                  <div class="delivery-steps-title">自助兑换步骤</div>
                  <ol class="delivery-steps-list">
                    <li v-for="(st, idx) in deliveryGuide.steps" :key="idx">
                      <span class="d-step-num tabular">{{ idx + 1 }}</span>
                      <div class="d-step-body">
                        <strong>{{ st.title }}</strong>
                        <p>{{ st.desc }}</p>
                        <div v-if="st.links?.length" class="delivery-portal-btns">
                          <template v-for="lk in st.links" :key="lk.url">
                            <a
                              :href="lk.url"
                              target="_blank"
                              rel="noopener noreferrer"
                              class="app-btn sm"
                              :class="{ secondary: !lk.primary }"
                            >
                              <ExternalLink :size="13" />{{ lk.label }}
                            </a>
                            <button
                              type="button"
                              class="app-btn secondary sm"
                              @click="copyPortal(lk.url)"
                            >
                              <component :is="copiedPortalUrl === lk.url ? Check : Copy" :size="13" />
                              {{ copiedPortalUrl === lk.url ? '已复制网址' : '复制网址' }}
                            </button>
                          </template>
                        </div>
                      </div>
                    </li>
                  </ol>
                </div>
              </template>
            </section>

            <!-- Order Summary Card -->
            <section class="app-panel summary-panel">
              <div class="prod-row">
                <span class="prod-logo"><img :src="order.snapshot.logo" :alt="order.snapshot.name" referrerpolicy="no-referrer" /></span>
                <div class="prod-info">
                  <h2>{{ order.snapshot.name }}</h2>
                  <p>{{ order.snapshot.packageName }} × {{ order.snapshot.quantity || 1 }} {{ order.snapshot.unitName || '份' }}</p>
                </div>
                <strong class="prod-amount tabular">¥{{ money(order.amount) }}</strong>
              </div>

              <div class="metrics-grid">
                <div><span>付款状态</span><b>{{ paymentLabel(order.payment) }}</b></div>
                <div><span>付款方式</span><b>{{ paymentMethodText }}</b></div>
                <div><span>供货渠道进度</span><b>{{ order.supplier?.label || (order.payment === 'paid' ? orderLabel(order) : '待付款') }}</b></div>
                <div>
                  <span>退款状态</span>
                  <b class="tabular">
                    {{ order.refundSummary.refunded ? `已退 ¥${money(order.refundSummary.refunded)}` : order.refundSummary.pending ? '审核处理中' : '无记录' }}
                  </b>
                </div>
              </div>

              <dl class="facts-list">
                <div><dt>订单编号</dt><dd class="tabular">{{ order.id }}</dd></div>
                <div><dt>创建时间</dt><dd class="tabular">{{ date(order.created_at) }}</dd></div>
                <div><dt>联系邮箱</dt><dd>{{ order.contact }}</dd></div>
                <div><dt>计价类型</dt><dd>{{ order.snapshot.priceType }}</dd></div>
                <div v-if="order.snapshot.shop"><dt>购买店铺</dt><dd><RouterLink :to="'/s/' + order.snapshot.shop.slug">{{ order.snapshot.shop.name }}</RouterLink></dd></div>
                <div v-if="order.note"><dt>客户备注</dt><dd>{{ order.note }}</dd></div>
              </dl>

              <!-- Desensitized Buyer Info Verification -->
              <div v-if="order.supplier?.buyerInfoMasked?.length" class="masked-buyer-box">
                <h3>已提交充值资料（脱敏留档）</h3>
                <div v-for="(unit, idx) in order.supplier.buyerInfoMasked" :key="idx" class="masked-unit">
                  <span v-if="order.supplier.buyerInfoMasked.length > 1" class="unit-tag">第 {{ idx + 1 }} 份</span>
                  <span v-for="f in unit" :key="f.label" class="masked-kv">
                    <small>{{ f.label }}：</small><code>{{ f.value }}</code>
                  </span>
                </div>
              </div>

              <div v-if="order.status === 'pending'" class="pending-actions">
                <button v-if="session.simulatedPayments" type="button" class="app-btn" :disabled="busy || !minutesLeft" @click="act('pay')">
                  {{ busy ? '处理中…' : '模拟付款（开发测试）' }}
                </button>
                <button type="button" class="app-btn secondary" :disabled="busy" @click="cancelDialog?.showModal()">
                  取消订单
                </button>
              </div>
            </section>

            <!-- Supplement Form when operator requests extra info -->
            <section v-if="order.fulfillment === 'needs_info'" class="app-panel form-section">
              <h2>补充订单资料</h2>
              <p>请按时间线中的运营说明补充必要信息，切勿填写账号登录密码。</p>
              <form @submit.prevent="act('supplement', { message: supplementText })">
                <textarea v-model="supplementText" required maxlength="1000" rows="3" placeholder="请输入补充资料内容" />
                <div class="form-foot">
                  <button type="submit" class="app-btn sm" :disabled="busy">提交补充资料</button>
                </div>
              </form>
            </section>

            <!-- Refund Panel -->
            <OrderRefundPanel
              v-if="order.payment === 'paid'"
              :order="order"
              @updated="v => { readVersion++; order = v }"
              @busy="v => { refundBusy = v; if (v) readVersion++ }"
            />

            <!-- Support Ticket Panel -->
            <section id="order-support" class="app-panel form-section">
              <h2>订单售后工单</h2>
              <p>所有沟通与答复均绑定保存于本订单内。</p>

              <div v-if="order.tickets.length" class="ticket-list">
                <article v-for="t in order.tickets" :key="t.id" class="ticket-card">
                  <div class="ticket-meta">
                    <small class="tabular">{{ date(t.created_at) }}</small>
                    <span class="app-badge" :class="{ positive: t.status === 'resolved', warn: t.status === 'open' }">
                      {{ t.status === 'open' ? (t.reply ? '处理中 · 已回复' : '待运营回复') : '已结单' }}
                    </span>
                  </div>
                  <p class="ticket-msg" style="white-space: pre-line">{{ t.message }}</p>
                  <div v-if="t.reply" class="ticket-reply">
                    <strong>回复记录</strong>
                    <p style="white-space: pre-line">{{ t.reply }}</p>
                  </div>
                </article>
              </div>

              <form v-if="!order.tickets.some(t => t.status === 'open')" @submit.prevent="act('support', { message: supportText })">
                <textarea v-model="supportText" required maxlength="1000" rows="3" placeholder="请描述你遇到的问题，方便运营快速核对处理" />
                <div class="form-foot">
                  <button type="submit" class="app-btn secondary sm" :disabled="busy">提交售后工单</button>
                </div>
              </form>
              <p v-else class="app-notice" style="margin: 0">当前已有待处理工单，运营回复后将显示在此处。</p>
            </section>

            <details v-if="order.snapshot.terms" class="app-panel terms-snapshot">
              <summary><ShieldCheck :size="15" /> 查看下单时的服务条款快照</summary>
              <p>{{ order.snapshot.terms }}</p>
            </details>
          </div>

          <!-- Right Column: Order Timeline -->
          <aside class="app-panel timeline-card">
            <h2>处理时间线</h2>
            <ol class="timeline-list">
              <li v-for="(ev, i) in order.events" :key="i" :class="{ latest: i === order.events.length - 1 }">
                <span class="tl-dot">
                  <Check v-if="i < order.events.length - 1" :size="11" />
                  <Clock3 v-else :size="12" />
                </span>
                <div class="tl-content">
                  <h3>{{ ev.title }}</h3>
                  <p v-if="ev.body">{{ ev.body }}</p>
                  <time class="tabular">{{ date(ev.created_at) }}</time>
                </div>
              </li>
            </ol>
          </aside>
        </div>
      </template>
    </div>

    <dialog ref="cancelDialog" class="app-dialog" aria-labelledby="cancel-title">
      <h2 id="cancel-title" style="margin: 0 0 8px; font-size: 16px">确认取消这笔订单？</h2>
      <p style="margin: 0 0 18px; font-size: 13px; color: var(--muted)">取消后无法继续付款，如需购买请返回商城重新下单。</p>
      <div style="display: flex; justify-content: flex-end; gap: 8px">
        <button type="button" class="app-btn secondary sm" @click="cancelDialog?.close()">保留订单</button>
        <button type="button" class="app-btn danger sm" :disabled="busy" @click="act('cancel')">确认取消</button>
      </div>
    </dialog>
  </StoreLayout>
</template>

<style scoped>
.detail-page {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.recovery-btns {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.detail-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}
.status-headline {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 5px;
}
.status-headline h1 {
  margin: 0;
  font-size: clamp(22px, 2.5vw, 28px);
  font-weight: 680;
  letter-spacing: -0.025em;
}
.status-hint {
  margin: 6px 0 0;
  font-size: 13px;
  color: var(--muted);
}
.top-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.detail-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.55fr) minmax(280px, 0.85fr);
  gap: 16px;
  align-items: start;
}
.main-col {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.delivery-highlight {
  border-color: var(--positive-border);
  background: var(--positive-bg);
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.delivery-head {
  display: flex;
  align-items: flex-start;
  gap: 11px;
}
.delivery-icon {
  width: 38px;
  height: 38px;
  border-radius: 12px;
  background: linear-gradient(180deg, color-mix(in srgb, var(--accent-solid) 86%, #10b981) 0%, var(--accent-solid) 100%);
  color: var(--accent-ink);
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
  box-shadow:
    0 8px 18px -4px rgba(19, 104, 79, 0.36),
    0 2px 5px rgba(15, 23, 42, 0.1),
    inset 0 1px 0 rgba(255, 255, 255, 0.3);
}
.delivery-head h2 {
  margin: 0;
  font-size: 15.5px;
  font-weight: 660;
  color: var(--ink);
}
.delivery-head p {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--ink-2);
  line-height: 1.55;
}
.verify-code-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 10px 13px;
  border-radius: var(--r-md);
  background: var(--card);
  border: 1px solid var(--border);
}
.verify-code-main {
  min-width: 0;
  flex: 1;
}
.verify-code-label-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 5px;
}
.cdk-tag {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 5px;
  font-size: 11.5px;
  font-weight: 700;
  color: var(--positive-ink);
  background: var(--positive-bg);
  border: 1px solid var(--positive-border);
}
.verify-code-bar small {
  font-size: 11px;
  color: var(--muted);
}
.verify-code-bar code {
  display: block;
  font-size: 15.5px;
  font-weight: 700;
  color: var(--ink);
  word-break: break-all;
  white-space: pre-wrap;
  letter-spacing: 0.02em;
}
.delivery-steps-box {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 13px 14px;
  border-radius: var(--r-md);
  background: var(--card);
  border: 1px solid var(--border);
}
.delivery-steps-title {
  font-size: 12.5px;
  font-weight: 700;
  color: var(--ink);
  padding-bottom: 8px;
  border-bottom: 1px solid var(--border);
}
.delivery-steps-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 11px;
}
.delivery-steps-list li {
  display: grid;
  grid-template-columns: 22px minmax(0, 1fr);
  gap: 10px;
  align-items: start;
}
.d-step-num {
  width: 22px;
  height: 22px;
  border-radius: 6px;
  background: var(--surface);
  border: 1px solid var(--border-strong);
  color: var(--ink);
  display: grid;
  place-items: center;
  font-size: 11.5px;
  font-weight: 700;
  margin-top: 1px;
}
.d-step-body strong {
  display: block;
  font-size: 13px;
  font-weight: 660;
  color: var(--ink);
  margin-bottom: 2px;
}
.d-step-body p {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--muted);
}
.delivery-portal-btns {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 7px;
}

.summary-panel {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.prod-row {
  display: flex;
  align-items: center;
  gap: 12px;
}
.prod-logo {
  width: 52px;
  height: 52px;
  border-radius: 15px;
  background: var(--logo-medallion-bg);
  border: 1px solid var(--logo-medallion-border);
  box-shadow: var(--logo-medallion-shadow);
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
}
.prod-logo img {
  width: 28px;
  height: 28px;
  object-fit: contain;
}
.prod-info {
  flex: 1;
  min-width: 0;
}
.prod-info h2 {
  margin: 0;
  font-size: 15.5px;
  font-weight: 650;
}
.prod-info p {
  margin: 3px 0 0;
  font-size: 12.5px;
  color: var(--muted);
}
.prod-amount {
  font-size: 20px;
  font-weight: 720;
  color: var(--price-ink);
}

.metrics-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}
.metrics-grid > div {
  padding: 10px 11px;
  border-radius: var(--r-md);
  background: var(--card-subtle);
  border: 1px solid var(--border);
}
.metrics-grid span {
  display: block;
  font-size: 11px;
  color: var(--muted);
  margin-bottom: 4px;
}
.metrics-grid b {
  font-size: 12.5px;
  font-weight: 620;
  color: var(--ink);
}

.facts-list {
  margin: 0;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 16px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
}
.facts-list > div {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
}
.facts-list dt {
  color: var(--muted);
}
.facts-list dd {
  margin: 0;
  font-weight: 550;
  color: var(--ink);
  text-align: right;
}
.facts-list dd a {
  color: var(--accent);
}

.masked-buyer-box {
  padding: 11px 13px;
  border-radius: var(--r-md);
  background: var(--card-subtle);
  border: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.masked-buyer-box h3 {
  margin: 0;
  font-size: 12px;
  font-weight: 620;
  color: var(--muted);
}
.masked-unit {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 14px;
  font-size: 12px;
}
.unit-tag {
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--surface);
  font-size: 11px;
}
.masked-kv small {
  color: var(--muted);
}
.masked-kv code {
  color: var(--ink);
}

.pending-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding-top: 4px;
}

.form-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.form-section h2 {
  margin: 0;
  font-size: 15.5px;
  font-weight: 650;
}
.form-section > p {
  margin: 0;
  font-size: 12.5px;
  color: var(--muted);
}
.form-foot {
  margin-top: 8px;
  display: flex;
  justify-content: flex-end;
}

.ticket-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ticket-card {
  padding: 12px 14px;
  border-radius: var(--r-md);
  border: 1px solid var(--border);
  background: var(--card-subtle);
}
.ticket-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--muted);
  font-size: 11.5px;
}
.ticket-msg {
  margin: 6px 0 0;
  font-size: 13px;
  white-space: pre-wrap;
}
.ticket-reply {
  margin-top: 10px;
  padding: 9px 11px;
  border-radius: 6px;
  background: var(--accent-soft);
  border: 1px solid var(--accent-border);
}
.ticket-reply strong {
  font-size: 11.5px;
  color: var(--accent);
}
.ticket-reply p {
  margin: 4px 0 0;
  font-size: 12.5px;
}

.terms-snapshot summary {
  cursor: pointer;
  list-style: none;
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-2);
}
.terms-snapshot summary::-webkit-details-marker {
  display: none;
}
.terms-snapshot p {
  margin: 10px 0 0;
  font-size: 12.5px;
  color: var(--muted);
  white-space: pre-line;
  line-height: 1.65;
}

.timeline-card {
  position: sticky;
  top: 76px;
}
.timeline-card h2 {
  margin: 0 0 14px;
  font-size: 15px;
  font-weight: 650;
}
.timeline-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.timeline-list li {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 10px;
}
.timeline-list li:not(:last-child)::before {
  content: "";
  position: absolute;
  left: 10px;
  top: 22px;
  bottom: -14px;
  width: 1px;
  background: var(--border-strong);
}
.tl-dot {
  width: 21px;
  height: 21px;
  border-radius: 50%;
  background: var(--surface);
  border: 1px solid var(--border-strong);
  color: var(--muted);
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
}
.timeline-list li.latest .tl-dot {
  background: var(--accent-solid);
  border-color: var(--accent-solid);
  color: var(--accent-ink);
}
.tl-content h3 {
  margin: 0;
  font-size: 13px;
  font-weight: 620;
}
.tl-content p {
  margin: 3px 0 0;
  font-size: 12px;
  color: var(--muted);
  line-height: 1.5;
}
.tl-content time {
  display: block;
  margin-top: 3px;
  font-size: 11px;
  color: var(--muted);
}

.cny-fallback-panel {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
  padding: 13px 16px;
}
.cny-fallback-copy {
  flex: 1;
  min-width: 220px;
}
.cny-fallback-copy strong {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13.5px;
  color: var(--ink);
}
.cny-fallback-copy p {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.55;
  color: var(--muted);
}
.cny-fallback-btn {
  flex-shrink: 0;
}

.cashier-method-bar {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  padding: 5px;
  border-radius: var(--r-lg, 14px);
  background: var(--card);
  border: 1px solid var(--border);
}
.cashier-method-bar button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-height: 38px;
  padding: 0 12px;
  border-radius: var(--r-md);
  font-size: 13px;
  font-weight: 630;
  color: var(--muted);
  transition: all 0.14s ease;
}
.cashier-method-bar button:hover {
  color: var(--ink);
}
.cashier-method-bar button.active {
  background: var(--accent-tint);
  border: 1px solid var(--accent);
  color: var(--ink);
  font-weight: 700;
}

@media (max-width: 860px) {
  .detail-grid {
    grid-template-columns: 1fr;
  }
  .timeline-card {
    position: static;
  }
  .metrics-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .facts-list {
    grid-template-columns: 1fr;
  }
}
</style>
