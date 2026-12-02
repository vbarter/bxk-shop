import { createRouter, createWebHistory } from 'vue-router'
import { refreshSession, session } from './lib/api'
import { trackPageView } from './lib/tracker'
import { applySeoMeta } from './lib/seo-head'
import { clearRememberedShopSlug, rememberShopSlug } from './lib/shop-context'

import HomePage from './pages/HomePage.vue'

const loadProductPage = () => import('./pages/ProductPage.vue')

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      component: HomePage,
      meta: {
        title: 'ChatGPT Plus / Claude Pro / Gemini / Grok 官方正规代充商城',
        description: 'XBuding AI 订阅代充商城：支持 ChatGPT Plus / Pro、Claude Pro / Max、Google Gemini、SuperGrok 官方正规免密直充与 CDK 自助秒充，支持 USDT / USDC / 支付宝 / 微信扫码，免注册随时查单。',
      },
    },
    {
      path: '/products/:id',
      component: loadProductPage,
      meta: { title: '选择规格与下单', ogType: 'product' },
    },
    {
      path: '/login',
      component: () => import('./pages/LoginPage.vue'),
      meta: { title: '登录与注册', noindex: true },
    },
    {
      path: '/orders',
      component: () => import('./pages/OrdersPage.vue'),
      meta: {
        title: '免登录订单查询',
        description: '使用下单联系邮箱与独立查单密码随时查询 XBuding 订单进度、提取 CDK 兑换码与发起售后支持。',
        noindex: true,
      },
    },
    {
      path: '/orders/:id',
      component: () => import('./pages/OrderPage.vue'),
      meta: { title: '订单收银台与详情', noindex: true },
    },
    {
      path: '/account',
      component: () => import('./pages/AccountPage.vue'),
      meta: { auth: true, title: '个人中心', noindex: true },
    },
    {
      path: '/agent',
      component: () => import('./pages/AgentPage.vue'),
      meta: {
        title: 'AI 订阅一级代理与供货价目表',
        description: '公开透明查看 XBuding 全站 ChatGPT Plus / Pro、Claude、Gemini、SuperGrok 一级代理供货底价，5 USDT 自动秒开一级代理并免费开设独立分店。',
      },
    },
    {
      path: '/agent/shop',
      component: () => import('./pages/AgentShopPage.vue'),
      meta: { auth: true, title: '分店工作台', noindex: true },
    },
    {
      path: '/s/:slug',
      component: () => import('./pages/ShopPage.vue'),
      meta: { title: '认证分店商城' },
    },
    {
      path: '/s/:slug/products/:id',
      component: loadProductPage,
      meta: { title: '商品详情', ogType: 'product' },
    },
    {
      path: '/s/:slug/orders',
      component: () => import('./pages/OrdersPage.vue'),
      meta: { title: '本店订单查询', noindex: true },
    },
    {
      path: '/s/:slug/orders/:id',
      component: () => import('./pages/OrderPage.vue'),
      meta: { title: '订单收银台与详情', noindex: true },
    },
    {
      path: '/s/:slug/help',
      component: () => import('./pages/HelpPage.vue'),
      meta: { title: '充值与使用教程', noindex: true },
    },
    {
      path: '/s/:slug/manage',
      component: () => import('./pages/AgentShopPage.vue'),
      meta: { auth: true, title: '分店商品上架与改价', noindex: true },
    },
    {
      path: '/s/:slug/terms',
      component: () => import('./pages/LegalPage.vue'),
      props: { doc: 'terms' },
      meta: { title: '服务条款', noindex: true },
    },
    {
      path: '/s/:slug/privacy',
      component: () => import('./pages/LegalPage.vue'),
      props: { doc: 'privacy' },
      meta: { title: '隐私政策', noindex: true },
    },
    {
      path: '/help',
      component: () => import('./pages/HelpPage.vue'),
      meta: {
        title: 'AI 会员充值教程与售后说明',
        description: 'XBuding 官方代充图文指南：ChatGPT Session 免密获取与 CDK 自助秒充教程、Claude 专属充值步骤、USDT / 支付宝 / 微信付款说明及质保退换规则。',
      },
    },
    {
      path: '/terms',
      component: () => import('./pages/LegalPage.vue'),
      props: { doc: 'terms' },
      meta: {
        title: '服务条款',
        description: 'XBuding 数字订阅代充服务条款、交付标准与用户权益保障说明。',
      },
    },
    {
      path: '/privacy',
      component: () => import('./pages/LegalPage.vue'),
      props: { doc: 'privacy' },
      meta: {
        title: '隐私政策',
        description: 'XBuding 零密码接触原则、充值资料 AES-GCM 加密留档与用户隐私保护政策。',
      },
    },
    {
      path: '/admin',
      component: () => import('./pages/AdminShellPage.vue'),
      meta: { auth: true, admin: true, title: '管理后台', noindex: true },
    },
    {
      path: '/:pathMatch(.*)*',
      component: () => import('./pages/NotFoundPage.vue'),
      meta: { title: '页面未找到', noindex: true },
    },
  ],
  scrollBehavior(to, _from, saved) {
    if (saved) return saved
    return to.hash ? { el: to.hash, top: 80 } : { top: 0 }
  },
})

router.beforeEach(async to => {
  if (to.meta.auth) {
    try {
      if (!session.ready) await refreshSession()
    } catch {
      /* Pages surface retryable service state */
    }
    const realUser = session.user && !session.user.guest ? session.user : null
    if (!realUser) return { path: '/login', query: { next: to.fullPath } }
    if (to.meta.admin && realUser.role !== 'admin') return { path: '/account', query: { denied: '1' } }
    return
  }

  // Non-blocking session hydration on public routes so initial render never stalls on /api/session RTT
  if (!session.ready) {
    void refreshSession().catch(() => {})
  }
})

let prefetchedProductChunk = false

router.afterEach((to, from) => {
  if (typeof to.params.slug === 'string' && to.params.slug) {
    rememberShopSlug(to.params.slug)
  } else if (to.path === '/') {
    clearRememberedShopSlug()
  }

  applySeoMeta({
    title: typeof to.meta.title === 'string' ? to.meta.title : 'AI 订阅服务',
    description: typeof to.meta.description === 'string' ? to.meta.description : undefined,
    canonicalPath: to.path,
    ogType: to.meta.ogType === 'product' ? 'product' : 'website',
    noindex: Boolean(to.meta.noindex),
  })

  if (!to.path.startsWith('/admin')) {
    const referrer = from?.matched?.length ? `${window.location.origin}${from.fullPath}` : document.referrer
    void trackPageView({
      pagePath: to.fullPath,
      eventName: typeof to.meta.title === 'string' ? `访问 · ${to.meta.title}` : '',
      referrer,
    })
  }

  if (to.path === '/' && !prefetchedProductChunk && typeof window !== 'undefined') {
    prefetchedProductChunk = true
    const runPrefetch = () => { void loadProductPage().catch(() => {}) }
    if ('requestIdleCallback' in window) {
      (window as Window & { requestIdleCallback: (cb: () => void) => void }).requestIdleCallback(runPrefetch)
    } else {
      setTimeout(runPrefetch, 1200)
    }
  }
})

const CHUNK_RELOAD_KEY = 'xbuding:chunk-reload-at'

function isDynamicChunkError(err: unknown): boolean {
  const msg = String((err as Error)?.message || err || '')
  return /Failed to fetch dynamically imported module|Importing a module script failed|Unable to preload CSS|error loading dynamically imported module/i.test(msg)
}

function reloadOnceForFreshBuild(targetHref?: string) {
  if (typeof window === 'undefined') return
  try {
    const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0)
    if (Date.now() - last < 15000) return
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()))
  } catch {
    /* private mode fallback */
  }
  window.location.assign(targetHref || window.location.href)
}

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', event => {
    event.preventDefault()
    reloadOnceForFreshBuild()
  })
}

router.onError((err, to) => {
  if (isDynamicChunkError(err)) {
    reloadOnceForFreshBuild(to?.fullPath || window.location.href)
  }
})
