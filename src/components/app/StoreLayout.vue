<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ChevronDown, LayoutDashboard, LogOut, MessageCircle, QrCode, Store } from '@lucide/vue'
import ThemeToggle from './ThemeToggle.vue'
import ContactDialog from './ContactDialog.vue'
import CnyQrDialog from './CnyQrDialog.vue'
import BrandMark from './BrandMark.vue'
import { session, api, type Shop } from '../../lib/api'
import { shopAccent } from '../../lib/shop-style'
import {
  buildShopPrefix,
  ensureShopLoaded,
  getRememberedShopSlug,
  primeShopCache,
  shopCache,
} from '../../lib/shop-context'

const props = defineProps<{ shop?: Shop }>()
const route = useRoute()
const router = useRouter()

const activeSlug = computed(() => {
  if (props.shop?.slug) return props.shop.slug
  if (typeof route.params.slug === 'string' && route.params.slug) return route.params.slug
  if (route.path === '/login' || route.path === '/account') return getRememberedShopSlug()
  return ''
})

watch(
  () => props.shop,
  val => {
    if (val) primeShopCache(val)
  },
  { immediate: true }
)

watch(
  activeSlug,
  slug => {
    if (slug && !props.shop) {
      void ensureShopLoaded(slug)
    }
  },
  { immediate: true }
)

const activeShop = computed<Shop | undefined>(() => props.shop || (activeSlug.value ? shopCache.get(activeSlug.value) : undefined))
const shopPrefix = computed(() => buildShopPrefix(activeSlug.value))
const homePath = computed(() => shopPrefix.value || '/')
const ordersPath = computed(() => `${shopPrefix.value}/orders`)
const helpPath = computed(() => `${shopPrefix.value}/help`)
const termsPath = computed(() => `${shopPrefix.value}/terms`)
const agentManagePath = computed(() => {
  if (activeSlug.value && activeShop.value?.isOwner) {
    return `/s/${encodeURIComponent(activeSlug.value)}/manage?tab=pricing`
  }
  return '/agent/shop?tab=pricing'
})
const showTopAgentBtn = computed(() => {
  if (session.user?.role !== 'agent' || session.user?.agentStatus !== 'approved') return false
  if (activeSlug.value && activeShop.value && !activeShop.value.isOwner) return false
  return true
})
const privacyPath = computed(() => `${shopPrefix.value}/privacy`)

const shopStyle = computed(() => {
  if (!activeShop.value) return undefined
  const accent = shopAccent(activeShop.value.theme)
  return {
    '--accent': accent,
    '--accent-solid': accent,
    '--accent-hover': `color-mix(in srgb, ${accent} 84%, black)`,
  }
})

const menuOpen = ref(false)
const menuWrap = ref<HTMLDivElement>()
const error = ref('')
const contactDialog = ref<InstanceType<typeof ContactDialog>>()
const contactTrigger = ref<HTMLButtonElement>()
const storeCnyDialog = ref<InstanceType<typeof CnyQrDialog>>()

function onDocPointerDown(event: MouseEvent) {
  if (menuOpen.value && menuWrap.value && event.target instanceof Node && !menuWrap.value.contains(event.target)) {
    menuOpen.value = false
  }
}

function onDocKeyDown(event: KeyboardEvent) {
  if (event.key === 'Escape' && menuOpen.value) {
    menuOpen.value = false
  }
}

onMounted(() => {
  document.addEventListener('mousedown', onDocPointerDown)
  document.addEventListener('keydown', onDocKeyDown)
})

onUnmounted(() => {
  document.removeEventListener('mousedown', onDocPointerDown)
  document.removeEventListener('keydown', onDocKeyDown)
})

async function logout() {
  try {
    await api('/auth/logout', {})
    session.user = null
    menuOpen.value = false
    await router.push(homePath.value)
  } catch (e) {
    error.value = (e as Error).message
  }
}

const roleBadgeText = computed(() => {
  const role = session.user?.role
  if (role === 'admin') return '管理员'
  if (role === 'agent') return '一级代理'
  return '个人账户'
})

function openContact() {
  contactDialog.value?.open()
}

defineExpose({ openContact })
</script>

<template>
  <div class="store-shell" :style="shopStyle">
    <a href="#main" class="skip-link">跳到主要内容</a>

    <header class="site-header">
      <div class="site-header-inner">
        <RouterLink v-if="activeShop || activeSlug" :to="homePath" class="brand-link">
          <img v-if="activeShop?.logoUrl" :src="activeShop.logoUrl" alt="" class="shop-logo" referrerpolicy="no-referrer" />
          <BrandMark v-else :size="32" />
          <span class="brand-wordmark">
            <b>{{ activeShop?.name || activeSlug }}</b>
            <small>巴小卡AI小店 认证分店</small>
          </span>
        </RouterLink>
        <RouterLink v-else to="/" class="brand-link" aria-label="巴小卡AI小店 首页">
          <BrandMark :size="34" />
          <span class="brand-wordmark">
            <span><b>巴小卡</b>AI小店</span>
            <small>AI 订阅代充</small>
          </span>
        </RouterLink>

        <nav class="header-nav" aria-label="主导航">
          <RouterLink class="header-nav-item" :to="homePath" exact-active-class="is-active">
            选购商品
          </RouterLink>
          <RouterLink class="header-nav-item" :to="ordersPath" active-class="is-active">
            订单查询
          </RouterLink>
          <RouterLink class="header-nav-item" :to="helpPath" active-class="is-active">
            充值教程
          </RouterLink>
          <button
            ref="contactTrigger"
            type="button"
            class="header-nav-item"
            aria-haspopup="dialog"
            aria-controls="store-contact"
            @click="contactDialog?.open()"
          >
            <MessageCircle :size="14" aria-hidden="true" />支持
          </button>
        </nav>

        <div class="stayhere-header-prefs header-actions">
          <ThemeToggle />

          <RouterLink v-if="session.user?.role === 'admin'" to="/admin" class="stayhere-pref-btn">
            <LayoutDashboard :size="14" :stroke-width="1.8" />
            <span class="pref-text">后台</span>
          </RouterLink>

          <RouterLink
            v-else-if="showTopAgentBtn"
            :to="agentManagePath"
            class="stayhere-pref-btn agent-top-btn"
          >
            <Store :size="14" :stroke-width="1.8" />
            <span class="pref-text">分店上架</span>
          </RouterLink>

          <div v-if="session.user && !session.user.guest" ref="menuWrap" class="account-wrap">
            <button
              type="button"
              class="stayhere-pref-btn"
              :class="{ 'is-open': menuOpen }"
              :aria-expanded="menuOpen"
              aria-haspopup="menu"
              @click="menuOpen = !menuOpen"
            >
              <span class="avatar-dot">{{ session.user.name.slice(0, 1).toUpperCase() }}</span>
              <span class="account-name">{{ session.user.name }}</span>
              <ChevronDown :size="12" class="caret-icon" />
            </button>

            <div v-if="menuOpen" class="stayhere-pref-menu" role="menu" aria-label="账户菜单" @click="menuOpen = false">
              <div class="stayhere-pref-menu-title">
                <span>账户导航</span>
                <span>{{ roleBadgeText }}</span>
              </div>

              <RouterLink to="/account" class="stayhere-pref-option" role="menuitem">
                <span class="stayhere-lang-pill">账</span>
                <span class="stayhere-pref-option-copy">
                  <strong>个人中心</strong>
                  <small>密码、安全会话与 MFA</small>
                </span>
              </RouterLink>

              <RouterLink :to="ordersPath" class="stayhere-pref-option" role="menuitem">
                <span class="stayhere-lang-pill">单</span>
                <span class="stayhere-pref-option-copy">
                  <strong>我的订单</strong>
                  <small>进度追踪、凭证与售后</small>
                </span>
              </RouterLink>

              <RouterLink
                v-if="!activeSlug || session.user.role !== 'customer'"
                :to="session.user.role === 'agent' ? agentManagePath : '/agent'"
                class="stayhere-pref-option"
                role="menuitem"
              >
                <span class="stayhere-lang-pill">店</span>
                <span class="stayhere-pref-option-copy">
                  <strong>{{ session.user.role === 'agent' ? '代理与分店 · 商品上架' : session.user.role === 'admin' ? '代理与分店中心' : '申请一级代理' }}</strong>
                  <small>{{ session.user.role === 'agent' ? '一键同步上架、改价与收益' : '解锁代理供货价与分店' }}</small>
                </span>
              </RouterLink>

              <RouterLink v-if="session.user.role === 'admin'" to="/admin" class="stayhere-pref-option" role="menuitem">
                <span class="stayhere-lang-pill">台</span>
                <span class="stayhere-pref-option-copy">
                  <strong>进入管理后台</strong>
                  <small>供货网关、核账与审计</small>
                </span>
              </RouterLink>

              <div class="menu-logout-wrap">
                <button type="button" class="stayhere-pref-option logout-opt" role="menuitem" @click.stop="logout">
                  <span class="stayhere-lang-pill"><LogOut :size="11" /></span>
                  <span class="stayhere-pref-option-copy">
                    <strong>退出当前登录</strong>
                    <small>{{ session.user.email }}</small>
                  </span>
                </button>
              </div>
            </div>
          </div>

          <RouterLink v-else class="stayhere-pref-btn login-pill" :to="{ path: '/login', query: { next: $route.fullPath } }">
            <span>账户登录</span>
          </RouterLink>
        </div>
      </div>
    </header>

    <ContactDialog ref="contactDialog" :shop="activeShop" @closed="contactTrigger?.focus()" />
    <CnyQrDialog
      v-if="!activeSlug && session.cnyChannel?.enabled && session.cnyChannel.shopUrl"
      ref="storeCnyDialog"
      :url="session.cnyChannel.shopUrl"
      :title="`${session.cnyChannel.label || '支付宝 / 微信支付'}扫码下单`"
    />
    <div
      v-if="session.ready && !session.orderingOpen && ((!activeSlug && session.cnyChannel?.enabled) || session.orderingNotice)"
      class="ordering-banner"
      role="status"
    >
      <span class="ordering-dot" :class="{ 'is-positive': !activeSlug && session.cnyChannel?.enabled }" />
      <template v-if="!activeSlug && session.cnyChannel?.enabled">
        <span>当前开放{{ session.cnyChannel.label || '支付宝 / 微信' }}扫码购买通道，可在商品详情页点击扫码付款。</span>
        <button v-if="session.cnyChannel.shopUrl" type="button" class="banner-ext-link" @click="storeCnyDialog?.open()">
          <QrCode :size="12" />弹出扫码二维码
        </button>
      </template>
      <span v-else>{{ session.orderingNotice }}</span>
    </div>
    <div v-if="error" class="app-container" style="padding-bottom: 0">
      <p class="app-error" role="alert">{{ error }}</p>
    </div>

    <main id="main" class="store-main stayhere-view-stage" tabindex="-1">
      <slot />
    </main>

    <footer class="site-footer">
      <div class="site-footer-inner">
        <div class="footer-brand-col">
          <RouterLink :to="homePath" class="brand-link">
            <img v-if="activeShop?.logoUrl" :src="activeShop.logoUrl" alt="" class="shop-logo" style="width: 24px; height: 24px" referrerpolicy="no-referrer" />
            <BrandMark v-else :size="24" />
            <span class="brand-wordmark" style="font-size: 15px">
              <span v-if="activeShop || activeSlug"><b>{{ activeShop?.name || activeSlug }}</b></span>
              <span v-else><b>巴小卡</b>AI小店</span>
            </span>
          </RouterLink>
          <span class="site-footer-copy">{{ activeShop ? (activeShop.support || '官方渠道直连 · 零密码接触 · 自动派单交付') : '官方渠道直连 · 零密码接触 · 进度透明留档' }}</span>
        </div>
        <div class="site-footer-links">
          <RouterLink :to="homePath">订阅商城</RouterLink>
          <RouterLink :to="ordersPath">订单查询</RouterLink>
          <RouterLink :to="`${helpPath}#guide`">代充教程</RouterLink>
          <RouterLink :to="`${helpPath}#support`">售后与退款说明</RouterLink>
          <RouterLink v-if="!activeSlug" to="/agent">代理合作</RouterLink>
          <RouterLink :to="termsPath">服务条款</RouterLink>
          <RouterLink :to="privacyPath">隐私政策</RouterLink>
        </div>
        <div class="site-footer-copy tabular">© {{ new Date().getFullYear() }} {{ activeShop?.name || activeSlug || '巴小卡AI小店' }}</div>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.store-shell {
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
}
.store-main {
  flex: 1;
  outline: none;
}
.ordering-banner {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--border);
  background: var(--card);
  color: var(--ink-2);
  font-size: 12.5px;
  font-weight: 550;
  text-align: center;
}
.ordering-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--warn-ink);
  box-shadow: 0 0 0 3px var(--warn-bg);
  flex-shrink: 0;
}
.ordering-dot.is-positive {
  background: var(--positive-ink);
  box-shadow: 0 0 0 3px var(--positive-bg);
}
.banner-ext-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--accent);
  font-weight: 660;
}
.banner-ext-link:hover {
  text-decoration: underline;
  text-underline-offset: 2px;
}
.shop-logo {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  object-fit: contain;
  border: 1px solid var(--border);
}
.shop-fallback-icon {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  background: var(--accent-solid);
  color: var(--accent-ink);
  display: inline-grid;
  place-items: center;
}
.footer-brand-col {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.account-wrap {
  position: relative;
}
.avatar-dot {
  width: 17px;
  height: 17px;
  border-radius: 50%;
  background: var(--accent-solid);
  color: var(--accent-ink);
  font-size: 10px;
  font-weight: 700;
  display: inline-grid;
  place-items: center;
}
.account-name {
  max-width: 92px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
}
.caret-icon {
  opacity: 0.55;
}
.menu-logout-wrap {
  margin-top: 2px;
  padding-top: 4px;
  border-top: 1px solid var(--border);
}
.logout-opt:hover strong {
  color: var(--danger-ink);
}
.login-pill {
  color: var(--ink);
  font-weight: 600;
}
@media (max-width: 640px) {
  .pref-text {
    display: none;
  }
}
</style>
