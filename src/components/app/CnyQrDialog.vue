<script setup lang="ts">
import { defineAsyncComponent, onUnmounted, ref } from 'vue'
import { Check, Copy, ExternalLink, QrCode, Smartphone, X } from '@lucide/vue'

const AsyncQrCode = defineAsyncComponent(() => import('naive-ui/es/qr-code').then(m => m.NQrCode))

const props = defineProps<{
  url: string
  title?: string
  specLabel?: string
  priceText?: string
  isDirectItem?: boolean
  wechatOnly?: boolean
}>()

const emit = defineEmits<{ closed: [] }>()

const dialog = ref<HTMLDialogElement>()
const copied = ref(false)
const hasOpened = ref(false)
let copyTimer: ReturnType<typeof setTimeout> | undefined

function open() {
  hasOpened.value = true
  copied.value = false
  dialog.value?.showModal()
}

function close() {
  dialog.value?.close()
  emit('closed')
}

async function copyLink() {
  if (!props.url) return
  clearTimeout(copyTimer)
  try {
    await navigator.clipboard.writeText(props.url)
    copied.value = true
    copyTimer = setTimeout(() => { copied.value = false }, 2200)
  } catch {
    copied.value = false
  }
}

onUnmounted(() => {
  clearTimeout(copyTimer)
})

defineExpose({ open, close })
</script>

<template>
  <dialog
    ref="dialog"
    class="app-dialog cny-qr-dialog"
    aria-labelledby="cny-qr-dialog-title"
    @click.self="close"
    @close="$emit('closed')"
  >
    <div class="cny-qr-body">
      <header class="cny-qr-head">
        <span class="cny-qr-icon"><QrCode :size="20" aria-hidden="true" /></span>
        <div class="cny-qr-head-copy">
          <h2 id="cny-qr-dialog-title">{{ title || (wechatOnly ? '微信扫码支付（跳 1688 店铺）' : '支付宝 / 微信扫码（跳 1688 店铺）') }}</h2>
          <p>{{ wechatOnly ? '使用手机微信「扫一扫」跳转本站 1688 合作自动发卡店付款' : '使用手机微信或支付宝「扫一扫」跳转本站 1688 合作自动发卡店付款' }}</p>
        </div>
        <button type="button" class="cny-qr-close" aria-label="关闭扫码弹窗" @click="close">
          <X :size="18" aria-hidden="true" />
        </button>
      </header>

      <div v-if="specLabel || priceText" class="cny-qr-summary">
        <div class="cny-qr-spec">
          <small>当前选购规格</small>
          <strong>{{ specLabel || '标准规格' }}</strong>
        </div>
        <div v-if="priceText" class="cny-qr-price tabular">
          <small>1688 店铺同步价</small>
          <strong>¥{{ priceText }}</strong>
        </div>
        <div v-else class="cny-qr-price">
          <small>结算金额</small>
          <strong class="is-note">以 1688 店内为准</strong>
        </div>
      </div>

      <div class="cny-qr-stage">
        <div v-if="url" class="cny-qr-frame">
          <AsyncQrCode
            v-if="hasOpened"
            :value="url"
            :size="204"
            type="svg"
            error-correction-level="M"
            :padding="0"
            color="#0f172a"
            background-color="#ffffff"
          />
        </div>
        <div class="cny-qr-badges">
          <span class="pay-pill is-wechat"><i />微信扫一扫</span>
          <span v-if="!wechatOnly" class="pay-pill is-alipay"><i />支付宝扫一扫</span>
          <span class="pay-pill"><Smartphone :size="12" />跳转 1688 合作店自动发卡</span>
        </div>
      </div>

      <ol class="cny-qr-steps">
        <li>
          <b class="tabular">1</b>
          <span v-if="wechatOnly">手机打开<strong>微信</strong>扫上方二维码，跳转至本站 <strong>1688 合作店铺</strong>{{ isDirectItem ? '对应商品收银页' : '选择对应规格' }}；</span>
          <span v-else>手机打开<strong>微信</strong>或<strong>支付宝</strong>扫上方二维码，跳转至本站 <strong>1688 合作店铺</strong>{{ isDirectItem ? '对应商品收银页' : '选择对应规格' }}；</span>
        </li>
        <li>
          <b class="tabular">2</b>
          <span>在 1688 页面点击「立即购买」，填写接收邮箱并完成微信支付；</span>
        </li>
        <li>
          <b class="tabular">3</b>
          <span>付款后直接在 <strong>1688 手机页面弹出提取兑换码</strong>，复制后回本站按教程自助秒充（无需在本站查单）。</span>
        </li>
      </ol>

      <footer class="cny-qr-foot">
        <button type="button" class="app-btn secondary sm" @click="copyLink">
          <component :is="copied ? Check : Copy" :size="14" />
          {{ copied ? '已复制链接' : '复制 1688 链接' }}
        </button>
        <a
          v-if="url"
          :href="url"
          target="_blank"
          rel="noopener noreferrer"
          class="app-btn sm"
        >
          <ExternalLink :size="14" />前往 1688 店铺页面
        </a>
      </footer>
    </div>
  </dialog>
</template>

<style scoped>
.cny-qr-dialog {
  width: min(430px, calc(100vw - 28px));
  padding: 0;
  border-radius: 18px;
  border: 1px solid var(--border-strong);
  background: var(--card);
  color: var(--ink);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.24);
}
.cny-qr-dialog::backdrop {
  background: rgba(9, 13, 22, 0.56);
  backdrop-filter: blur(5px);
}
.cny-qr-body {
  padding: 20px 20px 18px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.cny-qr-head {
  display: flex;
  align-items: flex-start;
  gap: 11px;
}
.cny-qr-icon {
  width: 38px;
  height: 38px;
  border-radius: 11px;
  background: var(--positive-bg);
  border: 1px solid var(--positive-border);
  color: var(--positive-ink);
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
}
.cny-qr-head-copy {
  flex: 1;
  min-width: 0;
}
.cny-qr-head-copy h2 {
  margin: 0;
  font-size: 16.5px;
  font-weight: 700;
  line-height: 1.25;
}
.cny-qr-head-copy p {
  margin: 3px 0 0;
  font-size: 12px;
  color: var(--muted);
}
.cny-qr-close {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  display: inline-grid;
  place-items: center;
  color: var(--muted);
  transition: background 0.14s ease, color 0.14s ease;
}
.cny-qr-close:hover {
  background: var(--card-subtle);
  color: var(--ink);
}

.cny-qr-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 13px;
  border-radius: var(--r-md);
  background: var(--card-subtle);
  border: 1px solid var(--border);
}
.cny-qr-spec {
  min-width: 0;
  flex: 1;
}
.cny-qr-spec small,
.cny-qr-price small {
  display: block;
  font-size: 11px;
  color: var(--muted);
  margin-bottom: 2px;
}
.cny-qr-spec strong {
  display: block;
  font-size: 13px;
  font-weight: 660;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.cny-qr-price {
  text-align: right;
  flex-shrink: 0;
}
.cny-qr-price strong {
  font-size: 18px;
  font-weight: 720;
  color: var(--price-ink);
}
.cny-qr-price strong.is-note {
  font-size: 13px;
  font-weight: 660;
}

.cny-qr-stage {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 11px;
  padding: 16px 14px 14px;
  border-radius: 14px;
  background: var(--card-subtle);
  border: 1px solid var(--border);
}
.cny-qr-frame {
  padding: 12px;
  border-radius: 12px;
  background: #ffffff;
  border: 1px solid rgba(15, 23, 42, 0.08);
  box-shadow: 0 6px 20px rgba(15, 23, 42, 0.08);
  display: inline-grid;
  place-items: center;
}
.cny-qr-badges {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  flex-wrap: wrap;
}
.pay-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 9px;
  border-radius: 999px;
  background: var(--card);
  border: 1px solid var(--border-strong);
  font-size: 11.5px;
  font-weight: 600;
  color: var(--ink-2);
}
.pay-pill i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
}
.pay-pill.is-wechat i {
  background: #07c160;
}
.pay-pill.is-alipay i {
  background: #1677ff;
}

.cny-qr-steps {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 7px;
  font-size: 12px;
  color: var(--ink-2);
  line-height: 1.55;
}
.cny-qr-steps li {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}
.cny-qr-steps b {
  width: 18px;
  height: 18px;
  border-radius: 5px;
  background: var(--positive-bg);
  border: 1px solid var(--positive-border);
  color: var(--positive-ink);
  font-size: 11px;
  font-weight: 700;
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
  margin-top: 1px;
}

.cny-qr-foot {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--border);
  flex-wrap: wrap;
}
</style>
