<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { Check, Copy, RefreshCw, ShieldAlert, Wallet, Zap } from '@lucide/vue'
import PaymentNetworkIcon from './PaymentNetworkIcon.vue'
import { api, session, type Order } from '../../lib/api'
import { trackEvent } from '../../lib/tracker'

const props = defineProps<{ order: Order; preferredNetwork?: string }>()
const emit = defineEmits<{ updated: [order: Order]; busy: [value: boolean] }>()

const networks = computed(() => session.usdt?.networks || [])
const selected = ref(props.order.usdt?.network || props.preferredNetwork || networks.value.find(n => n.key === 'bep20')?.key || networks.value[0]?.key || 'bep20')
const loading = ref(false)
const error = ref('')
const copiedField = ref<'' | 'amount' | 'address'>('')
const nowMs = ref(Date.now())

let copyTimer: ReturnType<typeof setTimeout> | undefined
const clock = setInterval(() => { nowMs.value = Date.now() }, 1000)

watch(() => props.order.usdt?.network, net => {
  if (net) selected.value = net
})

const invoice = computed(() => (props.order.usdt?.status === 'open' ? props.order.usdt : null))
const remainingSec = computed(() => (invoice.value ? Math.max(0, Math.floor((invoice.value.expiresAt - nowMs.value) / 1000)) : 0))
const countdownText = computed(() => {
  const s = remainingSec.value
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
})

async function createOrSwitch(netKey?: string) {
  if (netKey) selected.value = netKey
  if (!selected.value || loading.value) return
  loading.value = true
  emit('busy', true)
  error.value = ''
  try {
    const updated = await api<Order>(`/orders/${props.order.id}/payment/usdt`, { network: selected.value })
    trackEvent({
      eventType: 'payment_action',
      eventName: `锁定链上付款单 (${selected.value.toUpperCase()}) · ${props.order.snapshot.name}`,
      targetSlug: props.order.snapshot.skuKey || props.order.snapshot.productId || props.order.id,
      meta: { orderId: props.order.id, network: selected.value },
    })
    emit('updated', updated)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    loading.value = false
    emit('busy', false)
  }
}

async function simulateTransfer() {
  if (loading.value) return
  loading.value = true
  emit('busy', true)
  error.value = ''
  try {
    const updated = await api<Order>(`/orders/${props.order.id}/payment/usdt/mock`, {})
    emit('updated', updated)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    loading.value = false
    emit('busy', false)
  }
}

async function copyText(kind: 'amount' | 'address', text: string) {
  clearTimeout(copyTimer)
  try {
    await navigator.clipboard.writeText(text)
    copiedField.value = kind
    trackEvent({
      eventType: 'code_copy',
      eventName: kind === 'amount' ? `复制链上精确金额 · ${props.order.id}` : `复制链上收款地址 (${selected.value.toUpperCase()})`,
      targetSlug: props.order.snapshot.skuKey || props.order.snapshot.productId || props.order.id,
      meta: { orderId: props.order.id, kind, network: selected.value },
    })
    copyTimer = setTimeout(() => { copiedField.value = '' }, 2000)
  } catch {
    error.value = '浏览器限制自动复制，请手动选中复制'
  }
}

onUnmounted(() => {
  clearInterval(clock)
  clearTimeout(copyTimer)
})
</script>

<template>
  <section class="app-panel usdt-card" aria-label="USDT 链上付款">
    <header class="usdt-head">
      <div class="usdt-title">
        <span class="usdt-badge"><Wallet :size="16" /></span>
        <div>
          <h2>{{ invoice?.asset === 'USDC' ? 'USDC 链上收款' : 'USDT / USDC 链上收款' }}</h2>
          <p>系统通过尾数精确识别订单，请严格按下方显示的 4 位小数金额转账。</p>
        </div>
      </div>
      <span v-if="invoice && remainingSec > 0" class="app-badge positive tabular">
        剩余 {{ countdownText }}
      </span>
    </header>

    <div class="net-tabs" role="tablist" aria-label="选择付款网络">
      <button
        v-for="net in networks"
        :key="net.key"
        type="button"
        class="net-tab"
        :class="{ active: selected === net.key }"
        :disabled="loading"
        @click="createOrSwitch(net.key)"
      >
        <PaymentNetworkIcon :network="net.key" :size="17" />
        <span>{{ net.label }}</span>
      </button>
    </div>

    <div v-if="!invoice || remainingSec <= 0" class="usdt-generate">
      <p>{{ invoice ? '原付款单已到期，请重新生成锁定汇率与专属金额。' : '选择上方链网络后生成专属精确收款金额。' }}</p>
      <button type="button" class="app-btn" :disabled="loading" @click="createOrSwitch()">
        <RefreshCw v-if="loading" :size="14" />
        {{ loading ? '正在生成付款单…' : '生成 USDT 付款单' }}
      </button>
    </div>

    <div v-else class="usdt-invoice-body">
      <div class="usdt-kv-grid">
        <div class="usdt-kv">
          <span class="kv-label">精确转账金额（含尾数标识，请勿取整）</span>
          <div class="kv-value-row">
            <strong class="usdt-amount tabular">{{ invoice.amount }} <small>{{ invoice.asset || 'USDT' }}</small></strong>
            <button type="button" class="tactile-pill" @click="copyText('amount', invoice.amount)">
              <component :is="copiedField === 'amount' ? Check : Copy" :size="13" />
              {{ copiedField === 'amount' ? '已复制金额' : '复制金额' }}
            </button>
          </div>
          <small class="kv-sub tabular">锁定汇率 1 {{ invoice.asset || 'USDT' }} = ¥{{ invoice.rate.toFixed(2) }} · 网络 {{ invoice.label }}</small>
        </div>

        <div class="usdt-kv">
          <span class="kv-label">收款地址（仅接收 {{ invoice.label }}）</span>
          <div class="kv-value-row">
            <code class="usdt-addr">{{ invoice.address }}</code>
            <button type="button" class="tactile-pill" @click="copyText('address', invoice.address)">
              <component :is="copiedField === 'address' ? Check : Copy" :size="13" />
              {{ copiedField === 'address' ? '已复制地址' : '复制地址' }}
            </button>
          </div>
        </div>
      </div>

      <div class="usdt-warn">
        <ShieldAlert :size="16" class="warn-icon" />
        <div class="warn-copy">
          <strong>请务必确认「实际到账金额」严格等于 <b class="tabular">{{ invoice.amount }} {{ invoice.asset || 'USDT' }}</b></strong>
          <span>若从币安 / 欧易 / Bitget 等交易所提币，平台默认会扣除 0.01～1 {{ invoice.asset || 'USDT' }} 网络手续费（例如直接填 {{ invoice.amount }} 实际只到账少 0.01，会导致无法秒级自动识别）。提币时请勾选「到账金额」或手动把手续费加上！</span>
        </div>
      </div>

      <div v-if="invoice.mode === 'mock'" class="usdt-mock-bar">
        <span>本地仿真模式：收款地址为占位符，可一键模拟链上精确到账并触发自动发货</span>
        <button type="button" class="app-btn" :disabled="loading" @click="simulateTransfer">
          <Zap :size="14" />{{ loading ? '入账中…' : '模拟链上到账' }}
        </button>
      </div>
    </div>

    <p v-if="error" class="app-error" role="alert">{{ error }}</p>
  </section>
</template>

<style scoped>
.usdt-card {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.usdt-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.usdt-title {
  display: flex;
  align-items: flex-start;
  gap: 11px;
}
.usdt-badge {
  width: 34px;
  height: 34px;
  border-radius: var(--r-md);
  background: var(--accent-soft);
  color: var(--accent);
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
}
.usdt-title h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 650;
}
.usdt-title p {
  margin: 3px 0 0;
  font-size: 12.5px;
  color: var(--muted);
}
.net-tabs {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 8px;
}
.net-tab {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  padding: 8px 12px;
  border-radius: var(--r-md);
  border: 1px solid var(--border-strong);
  background: var(--card-subtle);
  color: var(--ink-2);
  font-size: 12.5px;
  font-weight: 550;
  transition: border-color 0.14s ease, background-color 0.14s ease, color 0.14s ease;
}
.net-tab:hover:not(:disabled) {
  background: var(--surface);
  color: var(--ink);
}
.net-tab.active {
  background: var(--accent-tint);
  border-color: var(--accent);
  color: var(--ink);
  font-weight: 650;
  box-shadow: 0 0 0 1px var(--accent);
}
.usdt-generate {
  padding: 18px;
  border-radius: var(--r-md);
  background: var(--card-subtle);
  border: 1px dashed var(--border-strong);
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
}
.usdt-generate p {
  margin: 0;
  font-size: 13px;
  color: var(--ink-2);
}
.usdt-invoice-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.usdt-kv-grid {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.usdt-kv {
  padding: 13px 15px;
  border-radius: var(--r-md);
  border: 1px solid var(--border);
  background: var(--card-subtle);
}
.kv-label {
  display: block;
  font-size: 11.5px;
  color: var(--muted);
  margin-bottom: 6px;
}
.kv-value-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.usdt-amount {
  font-size: 24px;
  font-weight: 700;
  letter-spacing: -0.03em;
  color: var(--price-ink);
}
.usdt-amount small {
  font-size: 13px;
  font-weight: 600;
  color: var(--muted);
}
.kv-sub {
  display: block;
  margin-top: 5px;
  font-size: 11.5px;
  color: var(--muted);
}
.usdt-addr {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12.5px;
  color: var(--ink);
  word-break: break-all;
}
.usdt-warn {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 11px 13px;
  border-radius: var(--r-md);
  background: var(--warn-bg);
  border: 1px solid var(--warn-border);
  color: var(--warn-ink);
  font-size: 12px;
  line-height: 1.55;
}
.usdt-warn .warn-icon {
  flex-shrink: 0;
  margin-top: 2px;
}
.warn-copy {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.warn-copy strong {
  font-size: 12.5px;
  font-weight: 700;
}
.usdt-mock-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding: 12px 14px;
  border-radius: var(--r-md);
  background: var(--accent-soft);
  border: 1px solid var(--accent-border);
  font-size: 12.5px;
  color: var(--ink);
}
@media (max-width: 560px) {
  .usdt-head {
    flex-wrap: wrap;
  }
  .net-tabs {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .usdt-amount {
    font-size: 20px;
  }
}
</style>
