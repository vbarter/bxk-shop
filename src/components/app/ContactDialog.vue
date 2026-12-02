<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowUpRight, Check, ClipboardList, Copy, MessageCircle, X } from '@lucide/vue'
import type { Shop } from '../../lib/api'

const props = defineProps<{ shop?: Shop }>()
const emit = defineEmits<{ closed: [] }>()

interface ChannelItem {
  id: 'telegram' | 'wechat' | 'qq' | 'x'
  name: string
  account: string
  url?: string
  brandSvg?: string
  badgeText?: string
}

const DEFAULT_CHANNELS: ChannelItem[] = []

const channels = computed<ChannelItem[]>(() => {
  if (!props.shop) return DEFAULT_CHANNELS
  const c = props.shop.contacts
  const list: ChannelItem[] = []
  if (c?.telegram) {
    const clean = c.telegram.replace(/^@+/, '')
    list.push({
      id: 'telegram',
      name: 'Telegram 客服',
      account: `@${clean}`,
      url: `https://t.me/${clean}`,
      brandSvg: '/brands/telegram.svg',
    })
  }
  if (c?.wechat) {
    list.push({
      id: 'wechat',
      name: '微信客服',
      account: c.wechat,
      badgeText: '微',
    })
  }
  if (c?.qq) {
    list.push({
      id: 'qq',
      name: 'QQ 客服',
      account: c.qq,
      brandSvg: '/brands/qq.svg',
    })
  }
  if (c?.x) {
    const clean = c.x.replace(/^@+/, '')
    list.push({
      id: 'x',
      name: 'X 私信',
      account: `@${clean}`,
      url: `https://x.com/${clean}`,
      brandSvg: '/brands/x.svg',
    })
  }
  return list
})

const dialog = ref<HTMLDialogElement>()
const copied = ref('')
const status = ref('')

function open() {
  copied.value = ''
  status.value = ''
  dialog.value?.showModal()
}

function close() {
  dialog.value?.close()
  emit('closed')
}

async function copy(channel: ChannelItem) {
  copied.value = ''
  status.value = ''
  try {
    await navigator.clipboard.writeText(channel.account)
    copied.value = channel.id
    status.value = `已复制 ${channel.name} 账号`
  } catch {
    status.value = '复制失败，请选中账号手动复制。'
  }
}

defineExpose({ open, close })
</script>

<template>
  <dialog
    id="store-contact"
    ref="dialog"
    class="app-dialog contact-dialog"
    aria-labelledby="store-contact-title"
    @click.self="close"
    @close="$emit('closed')"
  >
    <div class="contact-dialog-body">
      <header class="contact-heading">
        <span class="contact-heading-icon"><MessageCircle :size="20" aria-hidden="true" /></span>
        <div>
          <h2 id="store-contact-title">{{ shop ? `${shop.name} · 联系客服` : '联系我们' }}</h2>
          <p>{{ shop ? '本店专属售后与订单咨询渠道' : '复制账号或打开平台。' }}</p>
        </div>
        <button type="button" class="contact-close" aria-label="关闭联系方式" autofocus @click="close">
          <X :size="18" aria-hidden="true" />
        </button>
      </header>

      <div v-if="shop?.support" class="shop-support-note">
        <strong>店主说明：</strong>{{ shop.support }}
      </div>

      <ul v-if="channels.length" class="contact-channels" role="list">
        <li
          v-for="channel in channels"
          :key="channel.id"
          class="contact-channel"
          :class="{ 'no-ext': !channel.url }"
        >
          <span :class="['social-icon', channel.id]">
            <img v-if="channel.brandSvg" :src="channel.brandSvg" alt="" width="19" height="19" />
            <b v-else class="social-text-glyph">{{ channel.badgeText }}</b>
          </span>
          <div class="contact-account">
            <strong>{{ channel.name }}</strong>
            <small class="tabular">{{ channel.account }}</small>
          </div>
          <button
            type="button"
            class="copy-contact"
            :class="{ 'is-copied': copied === channel.id }"
            :aria-label="'复制 ' + channel.name + ' 账号'"
            @click="copy(channel)"
          >
            <Check v-if="copied === channel.id" :size="14" aria-hidden="true" />
            <Copy v-else :size="14" aria-hidden="true" />
            {{ copied === channel.id ? '已复制' : '复制' }}
          </button>
          <a
            v-if="channel.url"
            class="contact-external"
            :href="channel.url"
            target="_blank"
            rel="noopener noreferrer"
            :aria-label="'打开 ' + channel.name"
          >
            <ArrowUpRight :size="17" aria-hidden="true" />
          </a>
        </li>
      </ul>

      <div v-else class="shop-ticket-guide">
        <p>已下单客户可直接凭「联系邮箱 + 查单密码」进入订单详情页发起售后工单，店主将在分店后台第一时间为您跟进回复。</p>
        <RouterLink :to="shop ? `/s/${encodeURIComponent(shop.slug)}/orders` : '/orders'" class="app-btn sm" @click="close">
          <ClipboardList :size="14" />前往订单查询 / 提交工单
        </RouterLink>
      </div>

      <p v-if="status" class="contact-status" role="status">{{ status }}</p>
    </div>
  </dialog>
</template>

<style scoped>
.contact-dialog {
  width: min(440px, calc(100vw - 28px));
  padding: 0;
  border-radius: 18px;
  background: var(--card);
}

.contact-dialog-body {
  padding: clamp(16px, 4vw, 24px);
}

.contact-heading {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;
}

.contact-heading-icon,
.social-icon {
  display: grid;
  place-items: center;
  flex: 0 0 38px;
  width: 38px;
  height: 38px;
  border-radius: 11px;
}

.contact-heading-icon {
  color: var(--positive-ink);
  background: var(--positive-bg);
  border: 1px solid var(--positive-border);
}

.contact-heading h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
  color: var(--ink);
}

.contact-heading p {
  margin: 3px 0 0;
  font-size: 12.5px;
  color: var(--muted);
}

.shop-support-note {
  margin-bottom: 12px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--card-subtle);
  border: 1px solid var(--border);
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--ink-2);
}

.shop-ticket-guide {
  padding: 12px 13px;
  border-radius: 11px;
  background: var(--surface);
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
}

.shop-ticket-guide p {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--ink-2);
}

.contact-close,
.contact-external,
.copy-contact {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 36px;
  color: var(--ink-2);
  border-radius: 8px;
  transition: background-color 0.14s ease, color 0.14s ease;
}

.contact-close {
  flex: 0 0 36px;
  width: 36px;
  margin-left: auto;
  color: var(--muted);
}

.contact-channels {
  display: grid;
  gap: 9px;
  padding: 0;
  margin: 0;
  list-style: none;
}

.contact-channel {
  display: grid;
  grid-template-columns: 38px minmax(0, 1fr) 70px 36px;
  align-items: center;
  gap: 9px;
  padding: 8px 9px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--card-subtle);
}

.contact-channel.no-ext {
  grid-template-columns: 38px minmax(0, 1fr) 74px;
}

.social-icon {
  background: var(--surface);
}
.social-icon.telegram {
  background: #229ed9;
}
.social-icon.telegram img {
  filter: brightness(0) invert(1) !important;
}
.social-icon.wechat {
  background: #07c160;
  color: #ffffff;
}
.social-text-glyph {
  font-size: 15px;
  font-weight: 700;
}
.social-icon.qq {
  background: #ffdf78;
}
.social-icon.qq img {
  filter: none !important;
}

.contact-account {
  display: grid;
  gap: 2px;
  min-width: 0;
}
.contact-account strong {
  font-size: 13px;
  font-weight: 660;
  color: var(--ink);
}
.contact-account small {
  font-size: 12px;
  color: var(--muted);
  overflow-wrap: anywhere;
  user-select: text;
}

.copy-contact {
  gap: 4px;
  padding: 0 8px;
  background: var(--surface);
  border: 1px solid var(--border);
  font-size: 12px;
  font-weight: 580;
  white-space: nowrap;
}
.copy-contact.is-copied {
  background: var(--positive-bg);
  border-color: var(--positive-border);
  color: var(--positive-ink);
}

.contact-close:hover,
.contact-external:hover,
.copy-contact:hover {
  background: var(--accent-tint);
  color: var(--accent);
}

.contact-status {
  min-height: 17px;
  margin: 10px 0 0;
  color: var(--positive-ink);
  font-size: 12px;
  font-weight: 560;
}

@media (max-width: 400px) {
  .contact-channel {
    grid-template-columns: 34px minmax(0, 1fr) 66px 32px;
    gap: 6px;
  }
  .contact-channel.no-ext {
    grid-template-columns: 34px minmax(0, 1fr) 68px;
  }
  .social-icon {
    width: 34px;
    height: 34px;
  }
  .copy-contact {
    padding-inline: 5px;
  }
}
</style>
