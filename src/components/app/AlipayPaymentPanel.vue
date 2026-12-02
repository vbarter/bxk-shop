<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref } from 'vue'
import { Check, Copy, ExternalLink, RefreshCw, ShieldCheck, Zap } from '@lucide/vue'
import PaymentMethodIcon from './PaymentMethodIcon.vue'
import { api, type Order } from '../../lib/api'

const AsyncQrCode = defineAsyncComponent(() => import('naive-ui/es/qr-code').then(m => m.NQrCode))

const props = defineProps<{ order: Order; autoGenerate?: boolean }>()
const emit = defineEmits<{ updated: [order: Order]; busy: [value: boolean] }>()

const loading = ref(false)
const error = ref('')
const copied = ref(false)
const nowMs = ref(Date.now())

let copyTimer: ReturnType<typeof setTimeout> | undefined
const clock = setInterval(() => { nowMs.value = Date.now() }, 1000)

const invoice = computed(() => (props.order.alipay?.status === 'open' ? props.order.alipay : null))
const isQrImageUrl = computed(() => {
  const v = invoice.value?.qrCode || ''
  return /\.(png|jpe?g|gif|webp)(\?|$)/i.test(v) || /\/qrcode\//i.test(v)
})
const remainingSec = computed(() => (invoice.value ? Math.max(0, Math.floor((invoice.value.expiresAt - nowMs.value) / 1000)) : 0))
const countdownText = computed(() => {
  const s = remainingSec.value
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
})

async function createOrRefresh() {
  if (loading.value) return
  loading.value = true
  emit('busy', true)
  error.value = ''
  try {
    const updated = await api<Order>(`/orders/${props.order.id}/payment/alipay`, {})
    emit('updated', updated)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    loading.value = false
    emit('busy', false)
  }
}

async function simulatePay() {
  if (loading.value) return
  loading.value = true
  emit('busy', true)
  error.value = ''
  try {
    const updated = await api<Order>(`/orders/${props.order.id}/payment/alipay/mock`, {})
    emit('updated', updated)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    loading.value = false
    emit('busy', false)
  }
}

async function copyQrLink() {
  if (!invoice.value?.qrCode) return
  clearTimeout(copyTimer)
  try {
    await navigator.clipboard.writeText(invoice.value.qrCode)
    copied.value = true
    copyTimer = setTimeout(() => { copied.value = false }, 2000)
  } catch {
    error.value = '浏览器限制自动复制，请直接使用手机支付宝扫码'
  }
}

onMounted(() => {
  if (props.autoGenerate && (!invoice.value || remainingSec.value <= 0)) {
    void createOrRefresh()
  }
})

onUnmounted(() => {
  clearInterval(clock)
  clearTimeout(copyTimer)
})
</script>

<template>
  <section class="app-panel alipay-card" aria-label="支付宝扫码付款">
    <header class="alipay-head">
      <div class="alipay-title">
        <PaymentMethodIcon method="alipay" :size="34" />
        <div>
          <h2>支付宝直接扫码付款</h2>
          <p>手机支付宝「扫一扫」直接弹出付款输密码界面，支付成功后本页自动发放兑换码。</p>
        </div>
      </div>
      <span v-if="invoice && remainingSec > 0" class="app-badge positive tabular">
        有效 {{ countdownText }}
      </span>
    </header>

    <div v-if="!invoice || remainingSec <= 0" class="alipay-generate">
      <p>{{ invoice ? '付款二维码已过期，请点击重新生成。' : '点击生成本订单专属支付宝收款二维码。' }}</p>
      <button type="button" class="app-btn" :disabled="loading" @click="createOrRefresh">
        <RefreshCw v-if="loading" :size="14" />
        {{ loading ? '正在生成支付宝付款码…' : '生成支付宝付款二维码' }}
      </button>
    </div>

    <div v-else class="alipay-body">
      <div class="alipay-qr-layout">
        <div class="alipay-qr-box">
          <div class="qr-paper">
            <img
              v-if="isQrImageUrl"
              :src="invoice.qrCode"
              alt="支付宝付款二维码"
              width="184"
              height="184"
              referrerpolicy="no-referrer"
              style="display: block; object-fit: contain"
            />
            <AsyncQrCode
              v-else
              :value="invoice.qrCode"
              :size="184"
              type="svg"
              error-correction-level="M"
              :padding="0"
              color="#0f172a"
              background-color="#ffffff"
            />
          </div>
          <span class="alipay-scan-pill"><i />打开手机支付宝扫一扫</span>
        </div>

        <div class="alipay-info-col">
          <div class="alipay-amount-card">
            <span class="kv-label">应付人民币金额</span>
            <strong class="alipay-amount tabular"><small>¥</small>{{ invoice.amountYuan }}</strong>
            <small v-if="invoice.feeAmountCents && invoice.feeAmountCents > 0" class="kv-sub tabular">
              商品 ¥{{ invoice.baseAmountYuan }} ＋ 支付通道费（{{ invoice.feePercent }}%）¥{{ invoice.feeAmountYuan }}
            </small>
            <small class="kv-sub tabular">收款单号：{{ invoice.outTradeNo }}</small>
          </div>

          <ul class="alipay-tips">
            <li><ShieldCheck :size="14" />扫码后直接拉起支付宝官方收银台输入密码，无需跳转第三方店铺。</li>
            <li><ShieldCheck :size="14" />付款完成后请保持本页面打开，系统约 1–5 秒自动确认并向供货端提卡。</li>
          </ul>

          <div class="alipay-actions">
            <a
              :href="invoice.qrCode"
              target="_blank"
              rel="noopener noreferrer"
              class="app-btn sm"
            >
              <ExternalLink :size="14" />手机端直接拉起支付宝
            </a>
            <button type="button" class="tactile-pill" @click="copyQrLink">
              <component :is="copied ? Check : Copy" :size="13" />
              {{ copied ? '已复制链接' : '复制付款链接' }}
            </button>
          </div>
        </div>
      </div>

      <div v-if="invoice.mode === 'mock'" class="alipay-mock-bar">
        <span>本地仿真模式：当前为演示收款码，可一键模拟支付宝扫码成功并验证自动发卡全流程</span>
        <button type="button" class="app-btn" :disabled="loading" @click="simulatePay">
          <Zap :size="14" />{{ loading ? '确认中…' : '模拟支付宝扫码到账' }}
        </button>
      </div>
    </div>

    <p v-if="error" class="app-error" role="alert">{{ error }}</p>
  </section>
</template>

<style scoped>
.alipay-card {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.alipay-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.alipay-title {
  display: flex;
  align-items: flex-start;
  gap: 11px;
}
.alipay-badge {
  width: 34px;
  height: 34px;
  border-radius: var(--r-md);
  background: rgba(22, 119, 255, 0.12);
  color: #1677ff;
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
}
.alipay-title h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 650;
}
.alipay-title p {
  margin: 3px 0 0;
  font-size: 12.5px;
  color: var(--muted);
}
.alipay-generate {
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
.alipay-generate p {
  margin: 0;
  font-size: 13px;
  color: var(--ink-2);
}
.alipay-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.alipay-qr-layout {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 18px;
  align-items: center;
  padding: 16px;
  border-radius: var(--r-md);
  background: var(--card-subtle);
  border: 1px solid var(--border);
}
.alipay-qr-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 9px;
}
.qr-paper {
  padding: 11px;
  border-radius: 12px;
  background: #ffffff;
  border: 1px solid rgba(15, 23, 42, 0.08);
  box-shadow: 0 6px 18px rgba(15, 23, 42, 0.07);
  display: inline-grid;
  place-items: center;
}
.alipay-scan-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 640;
  color: var(--ink-2);
}
.alipay-scan-pill i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #1677ff;
}
.alipay-info-col {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}
.alipay-amount-card {
  padding: 11px 14px;
  border-radius: var(--r-md);
  background: var(--card);
  border: 1px solid var(--border);
}
.kv-label {
  display: block;
  font-size: 11.5px;
  color: var(--muted);
  margin-bottom: 4px;
}
.alipay-amount {
  display: block;
  font-size: 26px;
  font-weight: 740;
  letter-spacing: -0.03em;
  color: var(--price-ink);
  line-height: 1.15;
}
.alipay-amount small {
  font-size: 15px;
  margin-right: 2px;
}
.kv-sub {
  display: block;
  margin-top: 4px;
  font-size: 11.5px;
  color: var(--muted);
}
.alipay-tips {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
  color: var(--ink-2);
  line-height: 1.5;
}
.alipay-tips li {
  display: flex;
  align-items: flex-start;
  gap: 6px;
}
.alipay-tips svg {
  color: var(--positive-ink);
  flex-shrink: 0;
  margin-top: 2px;
}
.alipay-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.alipay-mock-bar {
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
@media (max-width: 600px) {
  .alipay-qr-layout {
    grid-template-columns: 1fr;
    justify-items: center;
  }
  .alipay-info-col {
    width: 100%;
  }
}
</style>
