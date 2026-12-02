<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowRight, ClipboardList, KeyRound, LifeBuoy, Lock, Mail, Search, ShieldCheck, Sparkles } from '@lucide/vue'
import StoreLayout from '../components/app/StoreLayout.vue'
import SensitiveInput from '../components/app/SensitiveInput.vue'
import AsyncState from '../components/app/AsyncState.vue'
import { api, date, money, orderLabel, paymentLabel, session, type Order } from '../lib/api'
import { buildShopPrefix } from '../lib/shop-context'

const route = useRoute()
const router = useRouter()
const shopSlug = computed(() => (typeof route.params.slug === 'string' ? route.params.slug : ''))
const shopPrefix = computed(() => buildShopPrefix(shopSlug.value))

const tab = ref<'guest' | 'account'>(session.user && !session.user.guest ? 'account' : 'guest')
const orders = ref<Order[]>([])
const loading = ref(false)
const error = ref('')

const contact = ref('')
const queryPassword = ref('')
const orderId = ref(typeof route.query.orderId === 'string' ? route.query.orderId : '')
const lookupBusy = ref(false)
const lookupError = ref('')

const isLoggedUser = computed(() => !!(session.user && !session.user.guest))

const brandShowcases = [
  { name: 'ChatGPT', src: '/brands/openai.svg', theme: 'is-pine' },
  { name: 'Claude', src: '/brands/claude.svg', theme: 'is-amber' },
  { name: 'Gemini', src: '/brands/gemini.svg', theme: 'is-ocean' },
  { name: 'Grok', src: '/brands/x.svg', theme: 'is-indigo' },
]

function orderTheme(o: Order): string {
  const s = `${o.snapshot.name} ${o.snapshot.productId}`.toLowerCase()
  if (s.includes('claude') || s.includes('anthropic')) return 'is-amber'
  if (s.includes('gemini')) return 'is-ocean'
  if (s.includes('grok') || s.includes('xai')) return 'is-indigo'
  return 'is-pine'
}

async function loadAccountOrders() {
  if (!isLoggedUser.value) return
  loading.value = true
  error.value = ''
  try {
    orders.value = await api<Order[]>('/orders')
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    loading.value = false
  }
}

async function submitGuestLookup() {
  if (lookupBusy.value) return
  lookupBusy.value = true
  lookupError.value = ''
  try {
    const res = await api<{ orderIds: string[]; selectedOrderId: string }>('/guest/lookup', {
      contact: contact.value,
      queryPassword: queryPassword.value,
      ...(orderId.value.trim() ? { orderId: orderId.value.trim() } : {}),
    })
    queryPassword.value = ''
    await router.push(`${shopPrefix.value}/orders/${res.selectedOrderId}`)
  } catch (e) {
    lookupError.value = (e as Error).message
  } finally {
    lookupBusy.value = false
  }
}

onMounted(() => {
  if (isLoggedUser.value && !route.query.orderId) {
    tab.value = 'account'
    void loadAccountOrders()
  }
})

watch(isLoggedUser, val => {
  if (val && !route.query.orderId) {
    tab.value = 'account'
    void loadAccountOrders()
  } else if (!val) {
    tab.value = 'guest'
  }
})
</script>

<template>
  <StoreLayout>
    <div class="app-page orders-page">
      <!-- Apple-Style Frosted Ambient Hero Banner with Floating Brand Squircle Medallions -->
      <header class="orders-hero">
        <div class="hero-copy">
          <div class="hero-eyebrow-row">
            <span class="app-eyebrow"><ClipboardList :size="12" />ORDER &amp; CDK CENTER</span>
            <span class="hero-live-pill">24h 自动发卡 · 实时同步</span>
          </div>
          <h1>订单查询与卡密提取中心</h1>
          <p>支持免注册凭「下单邮箱 + 查询密码」即时提取专属兑换码（CDK）、追踪代充进度或发起质保售后。</p>

          <div v-if="isLoggedUser" class="sw-segmented hero-tabs" role="tablist" aria-label="查单方式切换">
            <button type="button" :class="{ active: tab === 'account' }" @click="tab = 'account'; loadAccountOrders()">
              当前账号订单
            </button>
            <button type="button" :class="{ active: tab === 'guest' }" @click="tab = 'guest'">
              免登录游客查单
            </button>
          </div>
        </div>

        <!-- Signature Floating Glass Logo Medallions (Matching Storefront Cover Logo Shadow) -->
        <div class="hero-medallion-cluster" aria-hidden="true">
          <div
            v-for="(b, idx) in brandShowcases"
            :key="b.name"
            class="brand-aurora-pad"
            :class="b.theme"
            :style="{ '--delay': `${idx * 60}ms` }"
          >
            <span class="glass-squircle">
              <img :src="b.src" :alt="b.name" width="24" height="24" />
            </span>
            <small>{{ b.name }}</small>
          </div>
        </div>
      </header>

      <!-- Guest Lookup Vault Card + 3 Bento Reassurance Cards -->
      <template v-if="tab === 'guest'">
        <section class="app-panel guest-lookup-panel">
          <div class="lookup-intro">
            <span class="medallion-badge is-pine">
              <ShieldCheck :size="22" />
            </span>
            <div class="lookup-intro-copy">
              <h2>验证下单邮箱与独立查单密码</h2>
              <p>核验通过后自动开启 1 小时加密查看会话，可一键复制兑换码、跳转自助激活中心或补充订单资料。</p>
            </div>
          </div>

          <form class="lookup-form" @submit.prevent="submitGuestLookup">
            <div class="lookup-grid">
              <div class="field-col">
                <label for="lk-email"><Mail :size="13" /> 下单联系邮箱 *</label>
                <input
                  id="lk-email"
                  v-model="contact"
                  type="email"
                  required
                  maxlength="254"
                  autocomplete="email"
                  placeholder="请输入下单时填写的邮箱"
                />
              </div>
              <div class="field-col">
                <label for="lk-pwd"><KeyRound :size="13" /> 订单查询密码 *</label>
                <SensitiveInput
                  id="lk-pwd"
                  v-model="queryPassword"
                  required
                  :minlength="8"
                  :maxlength="128"
                  placeholder="下单时设置的 8–128 位查单密码"
                />
              </div>
              <div class="field-col">
                <label for="lk-id"><ClipboardList :size="13" /> 订单编号（选填）</label>
                <input
                  id="lk-id"
                  v-model="orderId"
                  type="text"
                  maxlength="80"
                  placeholder="XB...（留空自动打开最近一笔）"
                />
              </div>
            </div>

            <p v-if="lookupError" class="app-error" role="alert">{{ lookupError }}</p>

            <div class="lookup-actions">
              <span class="login-hint">
                登录账户后创建的订单？
                <RouterLink :to="{ path: '/login', query: { next: `${shopPrefix}/orders` } }">点此登录账户查看 <ArrowRight :size="12" /></RouterLink>
              </span>
              <button type="submit" class="app-btn lookup-submit-btn" :disabled="lookupBusy">
                <Search :size="15" />{{ lookupBusy ? '正在核验订单…' : '查询并打开订单' }}
              </button>
            </div>
          </form>
        </section>

        <!-- 3-Column Apple Bento Feature Cards with Floating Squircle Icons -->
        <section class="lookup-bento-grid" aria-label="查单与履约说明">
          <article class="app-panel bento-feature-card">
            <span class="medallion-badge is-pine sm">
              <Sparkles :size="19" />
            </span>
            <strong>秒级提取 CDK 与教程</strong>
            <p>支付宝扫码或 USDT 确认到账后自动提卡，订单页内附带一键复制 CDK 与三步自助激活入口。</p>
          </article>

          <article class="app-panel bento-feature-card">
            <span class="medallion-badge is-ocean sm">
              <Lock :size="19" />
            </span>
            <strong>AES-256-GCM 隐私隔离</strong>
            <p>查单密码独立于任何邮箱或平台密码，充值资料经服务端独立密钥加密留档，退出即刻锁死会话。</p>
          </article>

          <article class="app-panel bento-feature-card">
            <span class="medallion-badge is-amber sm">
              <LifeBuoy :size="19" />
            </span>
            <strong>单内工单与质保跟进</strong>
            <p>若遇链上尾数漏填、超时转账或质保期异常，直接在订单详情底部提交工单即可由专人核验处理。</p>
          </article>
        </section>
      </template>

      <!-- Logged-in Account Orders -->
      <section v-else class="account-orders-section">
        <AsyncState
          :loading="loading"
          :error="error"
          :empty="!orders.length ? '当前账号下暂无订单记录' : undefined"
          @retry="loadAccountOrders"
        >
          <RouterLink :to="shopPrefix || '/'" class="app-btn sm">前往商城选购</RouterLink>
        </AsyncState>

        <div v-if="!loading && !error && orders.length" class="order-cards">
          <RouterLink
            v-for="o in orders"
            :key="o.id"
            :to="`${shopPrefix || buildShopPrefix(o.snapshot.shop?.slug)}/orders/${o.id}`"
            class="app-panel order-row-card"
          >
            <span class="order-logo-pad" :class="orderTheme(o)">
              <span class="order-logo-squircle">
                <img :src="o.snapshot.logo" :alt="o.snapshot.name" width="24" height="24" referrerpolicy="no-referrer" />
              </span>
            </span>

            <div class="row-main">
              <div class="row-title">
                <strong>{{ o.snapshot.name }} · {{ o.snapshot.packageName }}</strong>
                <span class="app-badge" :class="{ positive: o.progress.tone === 'success', warn: o.progress.tone === 'warning', danger: o.progress.tone === 'error' }">
                  {{ orderLabel(o) }}
                </span>
              </div>
              <div class="row-sub tabular">
                <span class="order-id-pill">{{ o.id }}</span>
                <span>·</span>
                <span>{{ paymentLabel(o.payment) }}</span>
                <span>·</span>
                <span>{{ date(o.created_at) }}</span>
              </div>
            </div>

            <div class="row-right">
              <strong class="tabular">¥{{ money(o.amount) }}</strong>
              <span class="view-capsule">查看详情 <ArrowRight :size="13" class="view-arrow" /></span>
            </div>
          </RouterLink>
        </div>
      </section>
    </div>
  </StoreLayout>
</template>

<style scoped>
.orders-page {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

/* Apple-Style Ambient Hero Card */
.orders-hero {
  position: relative;
  overflow: hidden;
  isolation: isolate;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  padding: 24px 26px;
  border-radius: var(--r-xl);
  border: 1px solid var(--border);
  background:
    radial-gradient(420px 180px at 8% 0%, rgba(16, 185, 129, 0.1), transparent 72%),
    radial-gradient(380px 180px at 92% 100%, rgba(56, 189, 248, 0.09), transparent 74%),
    var(--card);
  box-shadow: var(--panel-shadow);
}

[data-theme="dark"] .orders-hero {
  background:
    radial-gradient(420px 180px at 8% 0%, rgba(16, 185, 129, 0.14), transparent 74%),
    radial-gradient(380px 180px at 92% 100%, rgba(56, 189, 248, 0.09), transparent 76%),
    var(--card);
}

.hero-copy {
  max-width: 600px;
}

.hero-eyebrow-row {
  display: flex;
  align-items: center;
  gap: 9px;
  flex-wrap: wrap;
}

.hero-live-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--positive-bg);
  border: 1px solid var(--positive-border);
  color: var(--positive-ink);
  font-size: 11px;
  font-weight: 650;
}

.orders-hero h1 {
  margin: 8px 0 6px;
  font-size: clamp(22px, 2.4vw, 27px);
  font-weight: 740;
  letter-spacing: -0.03em;
  color: var(--ink);
}

.orders-hero p {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--muted);
}

.hero-tabs {
  margin-top: 16px;
}

/* Floating Brand Medallion Cluster (Same Aurora + Frosted Glass Squircle Shadow as Storefront Cover) */
.hero-medallion-cluster {
  display: grid;
  grid-template-columns: repeat(4, 72px);
  gap: 10px;
  flex-shrink: 0;
}

.brand-aurora-pad {
  --pad-bg: #ecf8f3;
  --pad-orb: rgba(52, 211, 153, 0.36);
  position: relative;
  overflow: hidden;
  isolation: isolate;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 12px 6px 9px;
  border-radius: 16px;
  background:
    radial-gradient(circle at 22% 18%, var(--pad-orb) 0%, transparent 68%),
    var(--pad-bg);
  border: 1px solid rgba(255, 255, 255, 0.9);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.92),
    0 8px 20px -8px rgba(15, 23, 42, 0.1),
    0 1px 3px rgba(15, 23, 42, 0.04);
  transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.24s ease;
}

.brand-aurora-pad:hover {
  transform: translateY(-3px);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.96),
    0 14px 26px -8px rgba(15, 23, 42, 0.15);
}

.brand-aurora-pad.is-amber {
  --pad-bg: #fdf6ef;
  --pad-orb: rgba(251, 146, 60, 0.32);
}
.brand-aurora-pad.is-ocean {
  --pad-bg: #eff5f9;
  --pad-orb: rgba(56, 189, 248, 0.32);
}
.brand-aurora-pad.is-indigo {
  --pad-bg: #f2f4fd;
  --pad-orb: rgba(129, 140, 248, 0.34);
}

[data-theme="dark"] .brand-aurora-pad {
  --pad-bg: #121a17;
  --pad-orb: rgba(16, 185, 129, 0.22);
  border-color: rgba(255, 255, 255, 0.08);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.08),
    0 10px 22px -6px rgba(0, 0, 0, 0.5);
}
[data-theme="dark"] .brand-aurora-pad.is-amber {
  --pad-bg: #191512;
  --pad-orb: rgba(245, 158, 11, 0.2);
}
[data-theme="dark"] .brand-aurora-pad.is-ocean {
  --pad-bg: #12171c;
  --pad-orb: rgba(56, 189, 248, 0.2);
}
[data-theme="dark"] .brand-aurora-pad.is-indigo {
  --pad-bg: #131520;
  --pad-orb: rgba(99, 102, 241, 0.22);
}

.glass-squircle {
  width: 42px;
  height: 42px;
  border-radius: 13px;
  display: inline-grid;
  place-items: center;
  background: var(--logo-medallion-bg);
  backdrop-filter: blur(14px) saturate(165%);
  -webkit-backdrop-filter: blur(14px) saturate(165%);
  border: 1px solid var(--logo-medallion-border);
  box-shadow: var(--logo-medallion-shadow);
}

.brand-aurora-pad small {
  font-size: 10.5px;
  font-weight: 660;
  letter-spacing: -0.01em;
  color: var(--ink-2);
}

/* Guest Lookup Vault Card */
.guest-lookup-panel {
  padding: 24px 26px;
  display: flex;
  flex-direction: column;
  gap: 20px;
  background:
    radial-gradient(320px 140px at 0% 0%, rgba(16, 185, 129, 0.05), transparent 72%),
    var(--card);
}

.lookup-intro {
  display: flex;
  align-items: center;
  gap: 15px;
}

.medallion-badge {
  width: 50px;
  height: 50px;
  border-radius: 15px;
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
  color: var(--accent);
  background:
    radial-gradient(circle at 25% 20%, rgba(52, 211, 153, 0.25), transparent 70%),
    var(--logo-medallion-bg);
  border: 1px solid var(--logo-medallion-border);
  box-shadow: var(--logo-medallion-shadow);
}

.medallion-badge.sm {
  width: 42px;
  height: 42px;
  border-radius: 13px;
}

.medallion-badge.is-ocean {
  color: #0284c7;
  background:
    radial-gradient(circle at 25% 20%, rgba(56, 189, 248, 0.24), transparent 70%),
    var(--logo-medallion-bg);
}
[data-theme="dark"] .medallion-badge.is-ocean {
  color: #38bdf8;
}

.medallion-badge.is-amber {
  color: #d97706;
  background:
    radial-gradient(circle at 25% 20%, rgba(251, 191, 36, 0.24), transparent 70%),
    var(--logo-medallion-bg);
}
[data-theme="dark"] .medallion-badge.is-amber {
  color: #fbbf24;
}

.lookup-intro-copy h2 {
  margin: 0;
  font-size: 16.5px;
  font-weight: 700;
  letter-spacing: -0.015em;
  color: var(--ink);
}

.lookup-intro-copy p {
  margin: 4px 0 0;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--muted);
}

.lookup-form {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.lookup-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
}

.field-col {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.field-col label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12.5px;
  font-weight: 620;
  color: var(--ink-2);
}

.lookup-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding-top: 8px;
  border-top: 1px solid var(--border);
}

.login-hint {
  font-size: 12.5px;
  color: var(--muted);
}

.login-hint a {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--accent);
  font-weight: 650;
}

.login-hint a:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}

.lookup-submit-btn {
  min-height: 40px;
  padding: 0 22px;
  border-radius: 999px;
  font-size: 13.5px;
}

/* 3-Column Bento Reassurance Cards */
.lookup-bento-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
}

.bento-feature-card {
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
  transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.22s ease, border-color 0.22s ease;
}

.bento-feature-card:hover {
  transform: translateY(-3px);
  border-color: var(--accent-border);
  box-shadow: var(--card-hover-shadow);
}

.bento-feature-card strong {
  font-size: 14px;
  font-weight: 680;
  color: var(--ink);
  letter-spacing: -0.01em;
}

.bento-feature-card p {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--muted);
}

/* Logged-in Account Order Row Cards */
.order-cards {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.order-row-card {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 16px 20px;
  transition:
    transform 0.22s cubic-bezier(0.22, 1, 0.36, 1),
    border-color 0.18s ease,
    box-shadow 0.22s ease;
}

.order-row-card:hover {
  transform: translateY(-2px);
  border-color: color-mix(in srgb, var(--accent-solid) 32%, var(--border-strong));
  box-shadow: var(--card-hover-shadow);
}

.order-logo-pad {
  --pad-bg: #ecf8f3;
  --pad-orb: rgba(52, 211, 153, 0.35);
  width: 56px;
  height: 56px;
  border-radius: 16px;
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
  background:
    radial-gradient(circle at 22% 20%, var(--pad-orb) 0%, transparent 70%),
    var(--pad-bg);
  border: 1px solid var(--border);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.85);
}

.order-logo-pad.is-amber {
  --pad-bg: #fdf6ef;
  --pad-orb: rgba(251, 146, 60, 0.32);
}
.order-logo-pad.is-ocean {
  --pad-bg: #eff5f9;
  --pad-orb: rgba(56, 189, 248, 0.32);
}
.order-logo-pad.is-indigo {
  --pad-bg: #f2f4fd;
  --pad-orb: rgba(129, 140, 248, 0.34);
}

[data-theme="dark"] .order-logo-pad {
  --pad-bg: #121a17;
  --pad-orb: rgba(16, 185, 129, 0.2);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06);
}
[data-theme="dark"] .order-logo-pad.is-amber {
  --pad-bg: #191512;
  --pad-orb: rgba(245, 158, 11, 0.18);
}
[data-theme="dark"] .order-logo-pad.is-ocean {
  --pad-bg: #12171c;
  --pad-orb: rgba(56, 189, 248, 0.18);
}
[data-theme="dark"] .order-logo-pad.is-indigo {
  --pad-bg: #131520;
  --pad-orb: rgba(99, 102, 241, 0.2);
}

.order-logo-squircle {
  width: 40px;
  height: 40px;
  border-radius: 12px;
  display: inline-grid;
  place-items: center;
  background: var(--logo-medallion-bg);
  border: 1px solid var(--logo-medallion-border);
  box-shadow: var(--logo-medallion-sm-shadow);
  transition: transform 0.22s ease;
}

.order-row-card:hover .order-logo-squircle {
  transform: scale(1.06);
}

.order-logo-squircle img {
  width: 22px;
  height: 22px;
  object-fit: contain;
}

.row-main {
  flex: 1;
  min-width: 0;
}

.row-title {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.row-title strong {
  font-size: 14.5px;
  font-weight: 660;
  color: var(--ink);
}

.row-sub {
  margin-top: 6px;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
  font-size: 12px;
  color: var(--muted);
}

.order-id-pill {
  padding: 1px 7px;
  border-radius: 6px;
  background: var(--surface);
  color: var(--ink-2);
  font-weight: 560;
}

.row-right {
  text-align: right;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
  flex-shrink: 0;
}

.row-right strong {
  font-size: 18.5px;
  font-weight: 740;
  letter-spacing: -0.02em;
  color: var(--price-ink);
}

.view-capsule {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 11px;
  border-radius: 999px;
  background: var(--accent-soft);
  border: 1px solid var(--border-strong);
  font-size: 12px;
  color: var(--ink-2);
  font-weight: 620;
  transition: background-color 0.16s ease, color 0.16s ease, border-color 0.16s ease;
}

.order-row-card:hover .view-capsule {
  background: var(--positive-bg);
  border-color: var(--positive-border);
  color: var(--positive-ink);
}

.view-arrow {
  transition: transform 0.2s ease;
}

.order-row-card:hover .view-arrow {
  transform: translateX(2.5px);
}

@media (max-width: 920px) {
  .orders-hero {
    flex-direction: column;
    align-items: flex-start;
  }
  .hero-medallion-cluster {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    width: 100%;
  }
  .lookup-grid,
  .lookup-bento-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 600px) {
  .orders-hero,
  .guest-lookup-panel {
    padding: 18px 16px;
  }
  .order-row-card {
    flex-wrap: wrap;
    padding: 14px 15px;
  }
  .row-right {
    width: 100%;
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    padding-top: 8px;
    border-top: 1px solid var(--border);
  }
}
</style>
