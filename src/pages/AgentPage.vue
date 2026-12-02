<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ArrowRight, CheckCircle2, LogIn, Search, Store, Users, Wallet } from '@lucide/vue'
import StoreLayout from '../components/app/StoreLayout.vue'
import AsyncState from '../components/app/AsyncState.vue'
import AgentShopWorkspace from '../components/app/AgentShopWorkspace.vue'
import { api, date, money, paymentLabel, refreshSession, type Order, type Product, type User } from '../lib/api'
import { groupCatalogProducts } from '../lib/catalog-groups'
import { trackEvent } from '../lib/tracker'

const router = useRouter()
const data = ref<{
  user: User | null
  feeUsdt?: number
  application: { reason: string; status: string; created_at: string } | null
  feeOrder?: Order | null
  catalog?: Product[]
}>()
const loading = ref(true)
const error = ref('')
const reason = ref('')
const busy = ref(false)
const submitError = ref('')
const brandFilter = ref('all')
const searchQuery = ref('')

const statusText: Record<string, string> = {
  none: '尚未申请（开通费 5 USDT · 链上秒开）',
  pending: '待支付 5 USDT 开通费 / 待审核',
  approved: '已开通一级代理资格',
  rejected: '未通过（可补充说明重新申请）',
  disabled: '代理资格已暂停',
}

function brandOf(p: Product): string {
  const s = `${p.provider} ${p.name}`.toLowerCase()
  if (s.includes('openai') || s.includes('chatgpt') || s.includes('gpt') || s.includes('codex')) return 'ChatGPT'
  if (s.includes('anthropic') || s.includes('claude') || s.includes('cluade')) return 'Claude'
  if (s.includes('gemini')) return 'Gemini'
  if (s.includes('grok') || s.includes('xai')) return 'Grok'
  return '其他'
}

const groupedCatalog = computed(() => groupCatalogProducts(data.value?.catalog || []))

const brandTabs = computed(() => {
  const counts = new Map<string, number>()
  for (const g of groupedCatalog.value) {
    const b = brandOf(g.leadProduct)
    counts.set(b, (counts.get(b) || 0) + g.options.length)
  }
  const total = groupedCatalog.value.reduce((s, g) => s + g.options.length, 0)
  return [
    { key: 'all', label: '全部品牌', count: total },
    ...['ChatGPT', 'Claude', 'Gemini', 'Grok'].filter(k => (counts.get(k) || 0) > 0).map(k => ({
      key: k,
      label: k,
      count: counts.get(k) || 0,
    })),
  ]
})

const filteredGroups = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  return groupedCatalog.value
    .map(g => {
      const b = brandOf(g.leadProduct)
      if (brandFilter.value !== 'all' && b !== brandFilter.value) return null
      const opts = q
        ? g.options.filter(o => `${g.title} ${o.label} ${o.hint} ${o.product.name}`.toLowerCase().includes(q))
        : g.options
      if (!opts.length) return null
      return { ...g, brand: b, options: opts }
    })
    .filter((g): g is NonNullable<typeof g> => g !== null)
})

function scrollToApply() {
  trackEvent({
    eventType: 'agent_action',
    eventName: '点击立即开通一级代理',
    category: 'agent',
  })
  document.getElementById('apply-section')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    data.value = await api('/agent')
    if (data.value?.application?.reason && !reason.value) {
      reason.value = data.value.application.reason
    }
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    loading.value = false
  }
}

async function applyAgent() {
  if (busy.value) return
  busy.value = true
  submitError.value = ''
  try {
    const res = await api<{ ok: boolean; orderId?: string }>('/agent', { reason: reason.value })
    await refreshSession()
    if (res.orderId) {
      await router.push(`/orders/${res.orderId}`)
      return
    }
    await load()
  } catch (e) {
    submitError.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

onMounted(load)
</script>

<template>
  <StoreLayout>
    <div class="app-page agent-page">
      <!-- Approved Agent: Embed Full Sub-Shop & 1-Click Product Listing Workspace Right at the Top! -->
      <section v-if="data?.user?.role === 'agent' && data?.user?.agentStatus === 'approved'" class="embedded-ws-wrap">
        <AgentShopWorkspace embedded />
      </section>

      <header v-else class="agent-head">
        <div>
          <span class="app-eyebrow"><Users :size="12" />PARTNER & RESELLER</span>
          <h1>一级代理供货价目表与分店中心</h1>
          <p>支付 <strong>{{ data?.feeUsdt ?? 5 }} USDT</strong> 代理开通费即可链上自动秒开一级代理，立享全站代理供货底价并免费开设专属品牌分店。</p>
        </div>
        <div style="display: flex; gap: 10px; flex-wrap: wrap">
          <RouterLink v-if="!data?.user" :to="{ path: '/login', query: { next: '/agent' } }" class="app-btn">
            <LogIn :size="15" />登录 / 注册并开通代理 ({{ data?.feeUsdt ?? 5 }}U) <ArrowRight :size="14" />
          </RouterLink>
          <button v-else-if="data?.user?.role === 'customer'" type="button" class="app-btn" @click="scrollToApply">
            <Wallet :size="15" />立即开通一级代理 ({{ data?.feeUsdt ?? 5 }} USDT)
          </button>
        </div>
      </header>

      <AsyncState :loading="loading" :error="error" @retry="load" />

      <template v-if="data && !loading && !error">
        <!-- 1. Status & Core Perks Card (Hidden for approved agents so their workspace & wholesale schedule stay clean) -->
        <section v-if="data.user?.agentStatus !== 'approved'" class="app-panel status-card">
          <div class="status-row">
            <div>
              <small>当前代理身份状态</small>
              <h2>
                {{ data.user ? (statusText[data.user.agentStatus] || data.user.agentStatus) : `未登录访客（无需登录即可预览全站代理价，开通费 ${data.feeUsdt ?? 5} USDT）` }}
              </h2>
            </div>
            <span
              class="app-badge"
              :class="{ positive: data.user?.agentStatus === 'approved', warn: data.user?.agentStatus === 'pending' }"
            >
              {{ !data.user ? '访客预览' : data.user.role === 'agent' ? '一级代理' : data.user.role === 'admin' ? '超级管理员' : '普通用户' }}
            </span>
          </div>

          <div class="perks-grid">
            <div>
              <CheckCircle2 :size="16" />
              <div>
                <strong>全自动直连供货底价</strong>
                <p>开通一级代理后登录主站商城下单，所有规格自动切换为下方「代理供货价」结算。</p>
              </div>
            </div>
            <div>
              <CheckCircle2 :size="16" />
              <div>
                <strong>免费开独立分店 /s/店铺名</strong>
                <p>自定义店铺名称、主题色与分店零售价，客户下单由总部全自动发货，差价利润自动入账。</p>
              </div>
            </div>
            <div>
              <CheckCircle2 :size="16" />
              <div>
                <strong>{{ data.feeUsdt ?? 5 }} USDT 链上自动秒开</strong>
                <p>支持 TRC20 / BEP20 / Polygon / X Layer，链上确认到账立即自动升级一级代理资格，终身有效。</p>
              </div>
            </div>
          </div>
        </section>

        <!-- 2. Pending / Paid 5 USDT Fee Order Banner (only shown while pending for customers) -->
        <section v-if="data.feeOrder && data.user?.agentStatus !== 'approved'" class="app-panel fee-order-card">
          <div class="status-row">
            <div>
              <small class="tabular">代理开通费订单 · {{ data.feeOrder.id }}</small>
              <h3 style="margin: 4px 0 0; font-size: 16.5px">
                {{ data.feeOrder.snapshot.feeUsdt ?? data.feeUsdt ?? 5 }} USDT 一级代理开通费（折合 ¥{{ money(data.feeOrder.amount) }}）
              </h3>
            </div>
            <span class="app-badge" :class="{ positive: data.feeOrder.payment === 'paid', warn: data.feeOrder.status === 'pending' }">
              {{ paymentLabel(data.feeOrder.payment) }}
            </span>
          </div>
          <p style="margin: 0; font-size: 12.5px; color: var(--muted)">
            {{ data.feeOrder.payment === 'paid'
              ? '已确认收到您的 5 USDT 代理开通费，一级代理资格与独立分店权限已激活。'
              : data.feeOrder.status === 'pending'
                ? '订单已生成，请前往订单页选择 USDT 网络（TRC20 / BEP20 / Polygon / X Layer）完成 5 USDT 支付，链上到账后自动秒开一级代理。'
                : '该笔开通费订单已超时关闭或取消，您可以在下方重新提交生成新的 5 USDT 付款单。' }}
          </p>
          <div style="display: flex; justify-content: flex-end; gap: 10px">
            <RouterLink v-if="data.feeOrder.status === 'pending'" :to="`/orders/${data.feeOrder.id}`" class="app-btn sm">
              <Wallet :size="14" />立即前往支付 {{ data.feeOrder.snapshot.feeUsdt ?? data.feeUsdt ?? 5 }} USDT <ArrowRight :size="13" />
            </RouterLink>
            <RouterLink v-else :to="`/orders/${data.feeOrder.id}`" class="app-btn secondary sm">
              查看开通订单详情 <ArrowRight :size="13" />
            </RouterLink>
          </div>
        </section>

        <!-- 3. Full Real-Time Agent Wholesale Price Schedule (Publicly Viewable Without Login) -->
        <section class="app-panel price-schedule-card">
          <div class="schedule-head">
            <div>
              <div class="schedule-title-line">
                <h2>全站一级代理实时供货价目表</h2>
                <span class="app-badge positive tabular">实时同步 · 共 {{ brandTabs[0]?.count || 0 }} 个在售规格</span>
              </div>
              <p>下表为当前全站商品的<strong>商城零售价</strong>与<strong>一级代理拿货价</strong>实时对比。开通代理（仅需 {{ data.feeUsdt ?? 5 }} USDT）后，自用采购直接按代理价结算，开设分店可自由设定不低于代理价的零售价赚取差价。</p>
            </div>

            <div class="schedule-filters">
              <div class="sw-segmented" role="tablist" aria-label="品牌筛选">
                <button
                  v-for="b in brandTabs"
                  :key="b.key"
                  type="button"
                  :class="{ active: brandFilter === b.key }"
                  @click="brandFilter = b.key"
                >
                  {{ b.label }} <small class="tabular" style="opacity: 0.7">({{ b.count }})</small>
                </button>
              </div>
              <div class="schedule-search">
                <Search :size="14" class="s-ico" />
                <input v-model="searchQuery" type="search" placeholder="搜索 Plus、Pro 100、Claude…" />
              </div>
            </div>
          </div>

          <div class="schedule-table-wrap">
            <table class="schedule-table tabular">
              <thead>
                <tr>
                  <th>商品档位 / 地区与渠道规格</th>
                  <th style="width: 120px">库存状态</th>
                  <th style="width: 130px">商城零售价</th>
                  <th style="width: 145px">一级代理供货价</th>
                  <th style="width: 150px">代理每单立省 / 利润</th>
                  <th style="width: 105px; text-align: right">操作</th>
                </tr>
              </thead>
              <tbody>
                <template v-for="g in filteredGroups" :key="g.key">
                  <tr class="group-banner-row">
                    <td colspan="6">
                      <div class="group-banner-inner">
                        <img :src="g.leadProduct.logo" :alt="g.brand" referrerpolicy="no-referrer" />
                        <strong>{{ g.title }}</strong>
                        <span class="group-count-pill">{{ g.options.length }} 个渠道规格</span>
                      </div>
                    </td>
                  </tr>
                  <tr v-for="opt in g.options" :key="opt.key" class="sku-price-row">
                    <td>
                      <div class="sku-cell-main">
                        <strong>{{ opt.label }}</strong>
                        <small>{{ opt.hint || opt.product.subtitle }}</small>
                      </div>
                    </td>
                    <td>
                      <span v-if="opt.pack.stock > 0" class="stock-pill is-ok">现货 ({{ opt.pack.stock }})</span>
                      <span v-else class="stock-pill">暂时缺货</span>
                    </td>
                    <td class="retail-col">
                      <span v-if="opt.pack.retailPrice != null">¥{{ money(opt.pack.retailPrice) }}</span>
                      <span v-else>—</span>
                    </td>
                    <td class="agent-col">
                      <strong v-if="opt.pack.agentPrice != null">¥{{ money(opt.pack.agentPrice) }}</strong>
                      <span v-else>—</span>
                    </td>
                    <td class="profit-col">
                      <span
                        v-if="opt.pack.retailPrice != null && opt.pack.agentPrice != null && opt.pack.retailPrice > opt.pack.agentPrice"
                        class="profit-pill"
                      >
                        立省 ¥{{ money(opt.pack.retailPrice - opt.pack.agentPrice) }} / 单
                      </span>
                      <span v-else>—</span>
                    </td>
                    <td style="text-align: right">
                      <RouterLink
                        :to="{ path: '/products/' + opt.product.id, query: { package: opt.pack.id } }"
                        class="table-link-btn"
                      >
                        查看商品
                      </RouterLink>
                    </td>
                  </tr>
                </template>
              </tbody>
            </table>
          </div>
        </section>

        <!-- 4. 4-Step Flow Guide -->
        <section class="app-panel flow-guide-card">
          <h2>代理与独立分店开通 4 步流程</h2>
          <div class="flow-steps-grid">
            <div class="flow-step-box">
              <b class="tabular">01</b>
              <strong>注册并提交代理申请</strong>
              <p>注册普通账号后在本页底部填写合作说明，生成 {{ data.feeUsdt ?? 5 }} USDT 一级代理开通单。</p>
            </div>
            <div class="flow-step-box">
              <b class="tabular">02</b>
              <strong>支付 {{ data.feeUsdt ?? 5 }} USDT 自动秒开代理</strong>
              <p>支持 TRC20 / BEP20 / Polygon / X Layer，链上确认到账后自动升级一级代理并解锁全站代理拿货价。</p>
            </div>
            <div class="flow-step-box">
              <b class="tabular">03</b>
              <strong>免费开设专属分店 /s/店铺名</strong>
              <p>进入「分店工作台」设置店铺名称、专属链接与主题色，后台核准后即刻营业。</p>
            </div>
            <div class="flow-step-box">
              <b class="tabular">04</b>
              <strong>免配支付 · 满 ¥50 提现差价</strong>
              <p>共享总部支付宝/USDT收银台，订单交付满 24h 自动解冻差价，绑定 USDT 或支付宝满 ¥50 一键提现。</p>
            </div>
          </div>
        </section>

        <!-- 5. Action Section: Guest CTA / Customer Application Form / Admin Testing Guide -->
        <section v-if="!data.user" id="apply-section" class="app-panel apply-card guest-apply-cta">
          <div class="status-row" style="flex-wrap: wrap">
            <div>
              <h2>立即注册/登录并开通一级代理（开通费 {{ data.feeUsdt ?? 5 }} USDT）</h2>
              <p style="margin: 4px 0 0">只需 30 秒注册账号并支付 {{ data.feeUsdt ?? 5 }} USDT，链上到账自动秒开一级代理，买 1 单 Pro 100 即可省回开通费。</p>
            </div>
            <RouterLink :to="{ path: '/login', query: { next: '/agent' } }" class="app-btn">
              <LogIn :size="15" />前往登录 / 注册账号 <ArrowRight :size="14" />
            </RouterLink>
          </div>
        </section>

        <section v-else-if="data.user.role === 'admin'" id="apply-section" class="app-panel apply-card">
          <h2>管理员测试与审核指引</h2>
          <p>你当前登录的是<strong>超级管理员</strong>账号（管理员负责在后台管理代理与分店，不能直接把自己降级为代理）。如需完整测试代理与分店流程：</p>
          <ol style="margin: 0; padding-left: 18px; font-size: 13px; color: var(--ink-2); line-height: 1.7">
            <li>打开浏览器的<strong>无痕/隐私窗口</strong>访问 <code>https://www.bxkaishop.com/login</code> 注册一个测试账号，并来到本页（<code>/agent</code>）提交申请，系统会自动生成一笔 <strong>{{ data.feeUsdt ?? 5 }} USDT</strong> 代理开通订单；</li>
            <li>真实代理直接在订单页按 <strong>{{ data.feeUsdt ?? 5 }} USDT</strong> 链上付款即可<strong>自动秒开一级代理</strong>；若你作为管理员自己测试不想真实转 U，可直接回到当前管理员窗口，在 <RouterLink to="/admin" style="color: var(--accent); font-weight: 600">管理后台 → 代理管理</RouterLink> 点击「通过 / 启用」免付一键开通；</li>
            <li>在无痕窗口点击右上角「进入分店工作台（<code>/agent/shop</code>）」创建分店（如 <code>/s/demo</code>），再回管理后台「分店管理」点击「核准营业」并上架商品即可访问 <code>https://www.bxkaishop.com/s/demo</code> 体验分店下单。</li>
          </ol>
          <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 4px">
            <RouterLink to="/admin" class="app-btn sm">前往管理后台审核 <ArrowRight :size="13" /></RouterLink>
          </div>
        </section>

        <template v-else>
          <section v-if="data.application" class="app-panel app-record">
            <h3>最近申请记录</h3>
            <p>{{ data.application.reason }}</p>
            <small class="tabular">提交时间：{{ date(data.application.created_at) }}</small>
          </section>

          <section v-if="data.user.role === 'customer' && data.user.agentStatus !== 'approved'" id="apply-section" class="app-panel apply-card">
            <div class="status-row" style="margin-bottom: 6px; flex-wrap: wrap">
              <h2>{{ data.feeOrder?.status === 'pending' ? '更新申请说明或继续支付 5 USDT' : '申请开通一级代理（需支付 5 USDT 开通费）' }}</h2>
              <span class="app-badge positive tabular">开通费 {{ data.feeUsdt ?? 5 }} USDT · 链上秒开</span>
            </div>
            <p>请简述你的推广渠道、社群规模或预计月采购量。点击下方按钮将生成 <strong>{{ data.feeUsdt ?? 5 }} USDT</strong> 开通订单，链上确认到账后系统自动为你开通一级代理与独立分店权限。</p>
            <form @submit.prevent="applyAgent">
              <textarea v-model="reason" required maxlength="1000" rows="3" placeholder="例如：运营开发者社群 / 自媒体频道，预计每月代充需求 30+ 笔…" />
              <p v-if="submitError" class="app-error" role="alert">{{ submitError }}</p>
              <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 10px">
                <button type="submit" class="app-btn" :disabled="busy">
                  <Wallet :size="15" />
                  {{ busy ? '正在生成付款单…' : `提交申请并支付 ${data.feeUsdt ?? 5} USDT` }}
                </button>
              </div>
            </form>
          </section>
        </template>
      </template>
    </div>
  </StoreLayout>
</template>

<style scoped>
.agent-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.agent-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}
.agent-head h1 {
  margin: 6px 0 5px;
  font-size: 25px;
  font-weight: 680;
}
.agent-head p {
  margin: 0;
  font-size: 13px;
  color: var(--muted);
}
.status-card {
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.status-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.status-row small {
  font-size: 12px;
  color: var(--muted);
}
.status-row h2 {
  margin: 4px 0 0;
  font-size: 18px;
  font-weight: 660;
}
.perks-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  padding-top: 14px;
  border-top: 1px solid var(--border);
}
.perks-grid > div {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  color: var(--accent);
}
.perks-grid strong {
  display: block;
  font-size: 13px;
  color: var(--ink);
  margin-bottom: 3px;
}
.perks-grid p {
  margin: 0;
  font-size: 12px;
  color: var(--muted);
  line-height: 1.55;
}

/* Price Schedule Table */
.price-schedule-card {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 18px 20px;
}
.schedule-head {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.schedule-title-line {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.schedule-title-line h2 {
  margin: 0;
  font-size: 17.5px;
  font-weight: 700;
}
.schedule-head p {
  margin: 5px 0 0;
  font-size: 12.5px;
  color: var(--muted);
  line-height: 1.6;
}
.schedule-filters {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.schedule-search {
  display: flex;
  align-items: center;
  gap: 7px;
  height: 34px;
  padding: 0 11px;
  border-radius: 9px;
  border: 1px solid var(--border-strong);
  background: var(--card-subtle);
  min-width: 230px;
}
.schedule-search .s-ico {
  color: var(--muted);
  flex-shrink: 0;
}
.schedule-search input {
  border: 0;
  outline: none;
  background: transparent;
  font-size: 12.5px;
  color: var(--ink);
  width: 100%;
}

.schedule-table-wrap {
  overflow-x: auto;
  border: 1px solid var(--border);
  border-radius: 12px;
}
.schedule-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
.schedule-table thead th {
  text-align: left;
  padding: 10px 14px;
  font-size: 11.5px;
  font-weight: 660;
  color: var(--muted);
  background: var(--card-subtle);
  border-bottom: 1px solid var(--border);
  white-space: nowrap;
}
.group-banner-row td {
  padding: 9px 14px;
  background: color-mix(in srgb, var(--positive-bg) 42%, var(--card-subtle));
  border-top: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
}
.group-banner-inner {
  display: flex;
  align-items: center;
  gap: 9px;
}
.group-banner-inner img {
  width: 28px;
  height: 28px;
  padding: 4px;
  border-radius: 8px;
  background: var(--logo-medallion-bg);
  border: 1px solid var(--logo-medallion-border);
  box-shadow: var(--logo-medallion-sm-shadow);
  object-fit: contain;
}
.group-banner-inner strong {
  font-size: 13.5px;
  font-weight: 680;
  color: var(--ink);
}
.group-count-pill {
  font-size: 11px;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--card);
  border: 1px solid var(--border);
  color: var(--muted);
}

.sku-price-row td {
  padding: 10px 14px;
  border-bottom: 1px solid var(--border);
  vertical-align: middle;
}
.sku-price-row:last-child td {
  border-bottom: 0;
}
.sku-price-row:hover td {
  background: var(--card-subtle);
}
.sku-cell-main strong {
  display: block;
  font-size: 13px;
  font-weight: 620;
  color: var(--ink);
}
.sku-cell-main small {
  display: block;
  font-size: 11.5px;
  color: var(--muted);
  margin-top: 2px;
}
.stock-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11.5px;
  background: var(--surface);
  color: var(--muted);
}
.stock-pill.is-ok {
  background: var(--positive-bg);
  color: var(--positive-ink);
  font-weight: 560;
}
.retail-col {
  color: var(--muted);
  font-weight: 540;
}
.agent-col strong {
  font-size: 14.5px;
  font-weight: 720;
  color: var(--positive-ink);
}
.profit-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 6px;
  background: var(--positive-bg);
  border: 1px solid var(--positive-border);
  color: var(--positive-ink);
  font-size: 11.5px;
  font-weight: 650;
}
.table-link-btn {
  display: inline-flex;
  align-items: center;
  padding: 4px 10px;
  border-radius: 7px;
  border: 1px solid var(--border-strong);
  background: var(--card);
  font-size: 12px;
  font-weight: 580;
  color: var(--ink-2);
  white-space: nowrap;
}
.table-link-btn:hover {
  border-color: var(--accent-border);
  color: var(--accent);
}

.guest-apply-cta {
  border-color: var(--positive-border);
  background: color-mix(in srgb, var(--positive-bg) 45%, var(--card));
}

.app-record h3,
.apply-card h2 {
  margin: 0 0 6px;
  font-size: 15.5px;
  font-weight: 650;
}
.app-record p,
.apply-card p {
  margin: 0 0 10px;
  font-size: 13px;
  color: var(--muted);
}
.app-record small {
  color: var(--muted);
  font-size: 11.5px;
}
.fee-order-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  border-color: var(--positive-border);
  background: var(--positive-bg);
}
.flow-guide-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.flow-guide-card h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 680;
}
.flow-steps-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 10px;
}
.flow-step-box {
  padding: 12px 13px;
  border-radius: var(--r-md);
  border: 1px solid var(--border);
  background: var(--card-subtle);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.flow-step-box b {
  font-size: 11px;
  font-weight: 700;
  color: var(--accent);
}
.flow-step-box strong {
  font-size: 13.5px;
  font-weight: 650;
}
.flow-step-box p {
  margin: 0;
  font-size: 12px;
  color: var(--muted);
  line-height: 1.5;
}
@media (max-width: 760px) {
  .perks-grid {
    grid-template-columns: 1fr;
  }
  .price-schedule-card {
    padding: 14px 12px;
  }
  .schedule-filters {
    flex-direction: column;
    align-items: stretch;
  }
  .schedule-filters .sw-segmented {
    overflow-x: auto;
    width: 100%;
  }
  .schedule-search {
    min-width: 0;
    width: 100%;
  }
  .status-row {
    flex-wrap: wrap;
  }
}
</style>
