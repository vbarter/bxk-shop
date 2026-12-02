const SITE_NAME = '巴小卡AI小店 AI 订阅代充'
const DEFAULT_TITLE = '巴小卡AI小店 · ChatGPT Plus / Claude Pro / Gemini / Grok 官方正规代充商城'
const DEFAULT_DESC =
  '巴小卡AI小店 AI 订阅代充商城：支持 ChatGPT Plus / Pro、Claude Pro / Max、Google Gemini、SuperGrok 官方正规免密直充与 CDK 自助秒充，支持 USDT / USDC / 支付宝 / 微信扫码，免注册随时查单。'
const DEFAULT_KEYWORDS =
  'ChatGPT Plus代充,ChatGPT Pro充值,Claude Pro代充,Claude Max订阅,Gemini Advanced代充,SuperGrok会员,AI会员充值,Session免密直充,CDK自助秒充,巴小卡AI小店'

function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function escapeXml(raw) {
  return escapeHtml(raw)
}

function safeJsonForScript(data) {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

function formatYuan(cents) {
  if (!Number.isFinite(cents) || cents == null) return null
  return (cents / 100).toFixed(2)
}

function inferBrandName(product) {
  const s = `${product?.provider || ''} ${product?.name || ''}`.toLowerCase()
  if (s.includes('openai') || s.includes('chatgpt') || s.includes('gpt')) return 'OpenAI'
  if (s.includes('anthropic') || s.includes('claude')) return 'Anthropic'
  if (s.includes('gemini') || s.includes('google')) return 'Google'
  if (s.includes('grok') || s.includes('xai')) return 'xAI'
  return product?.provider || '巴小卡AI小店'
}

function productPriceStats(product) {
  const prices = (product?.packages || [])
    .filter(k => k.price != null && k.price > 0)
    .map(k => k.price)
  const inStock = !product?.listingOnly && (product?.packages || []).some(k => k.available !== false && (k.stock || 0) > 0 && k.price != null)
  if (!prices.length) {
    return { minCents: null, maxCents: null, offerCount: (product?.packages || []).length || 1, inStock }
  }
  return {
    minCents: Math.min(...prices),
    maxCents: Math.max(...prices),
    offerCount: prices.length,
    inStock,
  }
}

export function buildRobotsTxt(origin = 'https://www.bxkaishop.com') {
  const base = String(origin || 'https://www.bxkaishop.com').replace(/\/+$/, '')
  return [
    'User-agent: *',
    'Allow: /',
    'Allow: /products/',
    'Allow: /agent',
    'Allow: /help',
    'Allow: /s/',
    'Allow: /terms',
    'Allow: /privacy',
    'Disallow: /admin',
    'Disallow: /api/',
    'Disallow: /account',
    'Disallow: /agent/shop',
    'Disallow: /orders/',
    'Disallow: /s/*/orders',
    'Disallow: /login',
    '',
    `Sitemap: ${base}/sitemap.xml`,
    '',
  ].join('\n')
}

export function buildSitemapXml(origin = 'https://www.bxkaishop.com', snapshot = {}) {
  const base = String(origin || 'https://www.bxkaishop.com').replace(/\/+$/, '')
  const today = new Date().toISOString().slice(0, 10)
  const products = Array.isArray(snapshot.products) ? snapshot.products : []
  const shops = Array.isArray(snapshot.shops) ? snapshot.shops : []

  const urls = [
    { loc: `${base}/`, lastmod: today, changefreq: 'hourly', priority: '1.0' },
    { loc: `${base}/agent`, lastmod: today, changefreq: 'daily', priority: '0.85' },
    { loc: `${base}/help`, lastmod: today, changefreq: 'weekly', priority: '0.80' },
  ]

  for (const p of products) {
    urls.push({
      loc: `${base}/products/${encodeURIComponent(p.id)}`,
      lastmod: today,
      changefreq: 'hourly',
      priority: '0.90',
    })
  }

  for (const s of shops) {
    const mod = typeof s.updated_at === 'string' && s.updated_at.length >= 10 ? s.updated_at.slice(0, 10) : today
    urls.push({
      loc: `${base}/s/${encodeURIComponent(s.slug)}`,
      lastmod: mod,
      changefreq: 'daily',
      priority: '0.70',
    })
  }

  urls.push(
    { loc: `${base}/terms`, lastmod: today, changefreq: 'monthly', priority: '0.40' },
    { loc: `${base}/privacy`, lastmod: today, changefreq: 'monthly', priority: '0.40' },
  )

  const body = urls
    .map(
      u => `  <url>\n    <loc>${escapeXml(u.loc)}</loc>\n    <lastmod>${escapeXml(u.lastmod)}</lastmod>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`
    )
    .join('\n')

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`
}

const HELP_FAQS = [
  {
    q: 'ChatGPT Plus / Pro 免密 Session 直充安全吗？需要提供账号密码吗？',
    a: '全程零密码接触。您只需在自己浏览器登录目标 ChatGPT 账号并复制一次性结算凭证或使用本站自动发放的 CDK 兑换码，无需提供邮箱或登录密码，1–3 分钟自动完成官方正规开通。',
  },
  {
    q: '下单付款后多久可以收到充值卡密（CDK）或完成代充？',
    a: 'USDT / USDC 链上转账、支付宝扫码或 1688 微信扫码确认到账后，系统 24 小时全自动向供货网关提卡派单，自助卡密秒发并同步发送邮件通知，代充类订单约 1–5 分钟自动生效。',
  },
  {
    q: '支持哪些付款方式与区块链网络？',
    a: '支持免手续费 USDT / USDC 链上直付（覆盖 BSC BEP20、Arbitrum One USDT/USDC、Polygon、TRON TRC20、X Layer），以及支付宝扫码与 1688 合作店铺微信扫码支付。',
  },
  {
    q: '不注册账号可以下单和查询卡密吗？',
    a: '完全可以。下单时仅需填写联系邮箱与独立的查单密码，即可随时在「订单查询」页提取 CDK 兑换码、查看实时充值进度或发起售后工单。',
  },
  {
    q: '订阅有效期内遇到官方风控或异常掉单有质保吗？',
    a: '商城所有带质保标识的规格均享有对应周期（如 30 天）售后保障，若非人为违规导致订阅异常，可在订单详情页一键提交工单享受按比例退换或补发服务。',
  },
]

function buildHomeJsonLd(base, products) {
  const itemListElements = products.slice(0, 24).map((p, idx) => {
    const stats = productPriceStats(p)
    const offer = stats.minCents != null
      ? {
          '@type': 'AggregateOffer',
          priceCurrency: 'CNY',
          lowPrice: formatYuan(stats.minCents),
          highPrice: formatYuan(stats.maxCents),
          offerCount: stats.offerCount,
          availability: stats.inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
          url: `${base}/products/${encodeURIComponent(p.id)}`,
        }
      : undefined
    return {
      '@type': 'ListItem',
      position: idx + 1,
      item: {
        '@type': 'Product',
        name: p.name,
        description: p.subtitle || p.description || `${p.name} 官方正规代充服务`,
        image: p.logo?.startsWith('http') ? p.logo : `${base}${p.logo || '/og-cover.png'}`,
        url: `${base}/products/${encodeURIComponent(p.id)}`,
        brand: { '@type': 'Brand', name: inferBrandName(p) },
        ...(offer ? { offers: offer } : {}),
      },
    }
  })

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${base}/#organization`,
        name: '巴小卡AI小店',
        url: `${base}/`,
        logo: `${base}/apple-touch-icon.png`,
        contactPoint: {
          '@type': 'ContactPoint',
          contactType: 'customer support',
          url: `${base}/help`,
          availableLanguage: ['zh-CN', 'en'],
        },
      },
      {
        '@type': 'WebSite',
        '@id': `${base}/#website`,
        url: `${base}/`,
        name: SITE_NAME,
        description: DEFAULT_DESC,
        publisher: { '@id': `${base}/#organization` },
        inLanguage: 'zh-CN',
      },
      ...(itemListElements.length
        ? [
            {
              '@type': 'ItemList',
              name: 'AI 订阅官方代充热门商品',
              numberOfItems: itemListElements.length,
              itemListElement: itemListElements,
            },
          ]
        : []),
    ],
  }
}

function buildProductJsonLd(base, product, canonicalPath) {
  const stats = productPriceStats(product)
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: '订阅商城', item: `${base}/` },
          { '@type': 'ListItem', position: 2, name: product.category || 'AI 订阅', item: `${base}/` },
          { '@type': 'ListItem', position: 3, name: product.name, item: `${base}${canonicalPath}` },
        ],
      },
      {
        '@type': 'Product',
        name: product.name,
        description: product.subtitle || product.description || `${product.name} 官方正规免密代充，支持自动发卡与质保售后。`,
        sku: product.id,
        category: product.category || 'AI 订阅代充',
        image: product.logo?.startsWith('http') ? product.logo : `${base}${product.logo || '/og-cover.png'}`,
        brand: { '@type': 'Brand', name: inferBrandName(product) },
        ...(stats.minCents != null
          ? {
              offers: {
                '@type': 'AggregateOffer',
                url: `${base}${canonicalPath}`,
                priceCurrency: 'CNY',
                lowPrice: formatYuan(stats.minCents),
                highPrice: formatYuan(stats.maxCents),
                offerCount: stats.offerCount,
                availability: stats.inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
                seller: { '@type': 'Organization', name: '巴小卡AI小店' },
              },
            }
          : {}),
      },
    ],
  }
}

function buildHelpJsonLd(base) {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: '订阅商城', item: `${base}/` },
          { '@type': 'ListItem', position: 2, name: '充值教程与常见问题', item: `${base}/help` },
        ],
      },
      {
        '@type': 'FAQPage',
        mainEntity: HELP_FAQS.map(item => ({
          '@type': 'Question',
          name: item.q,
          acceptedAnswer: { '@type': 'Answer', text: item.a },
        })),
      },
    ],
  }
}

function buildAgentJsonLd(base) {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: '订阅商城', item: `${base}/` },
          { '@type': 'ListItem', position: 2, name: '一级代理与供货价目表', item: `${base}/agent` },
        ],
      },
      {
        '@type': 'Service',
        name: '巴小卡AI小店 AI 订阅一级代理与独立分店供货系统',
        provider: { '@type': 'Organization', name: '巴小卡AI小店', url: `${base}/` },
        serviceType: 'AI 会员代充批发与分销系统',
        description: '公开全站 ChatGPT Plus / Pro、Claude、Gemini、SuperGrok 代理采购底价，支付 5 USDT 自动秒开一级代理资格并支持免费开设独立品牌分店。',
        url: `${base}/agent`,
      },
    ],
  }
}

function buildSemanticAppShell(routeInfo, snapshot) {
  const products = Array.isArray(snapshot.products) ? snapshot.products : []
  if (routeInfo.noindex) return ''

  if (routeInfo.kind === 'home') {
    const itemsHtml = products
      .slice(0, 16)
      .map(p => {
        const stats = productPriceStats(p)
        const priceStr = stats.minCents != null ? `¥${formatYuan(stats.minCents)}${stats.minCents !== stats.maxCents ? ' 起' : ''}` : '查看实时报价'
        return `<li><a href="/products/${escapeHtml(encodeURIComponent(p.id))}"><strong>${escapeHtml(p.name)}</strong></a> — <span>${escapeHtml(p.category || 'AI 订阅')}</span> · <span>${escapeHtml(priceStr)}</span></li>`
      })
      .join('')
    return `<main class="xb-seo-shell">
      <h1>巴小卡AI小店 · AI 订阅官方正规代充商城</h1>
      <p>官方正规直充，全程零密码接触。支持 ChatGPT Plus / Pro、Claude Pro / Max、Google Gemini、SuperGrok 免密代充与 1 分钟 CDK 自助秒充，免注册即可凭邮箱与查单密码提取卡密。</p>
      <nav aria-label="快捷入口"><a href="/">选购商品</a> · <a href="/agent">一级代理价目表</a> · <a href="/help">充值教程与售后说明</a> · <a href="/orders">免登录查单</a></nav>
      <h2>热门 AI 会员订阅规格</h2>
      <ul>${itemsHtml}</ul>
    </main>`
  }

  if (routeInfo.kind === 'product' && routeInfo.product) {
    const p = routeInfo.product
    const stats = productPriceStats(p)
    const skusHtml = (p.packages || [])
      .map(k => `<li>${escapeHtml(k.name)}${k.price != null ? ` — ¥${formatYuan(k.price)}` : ''}（${(k.stock || 0) > 0 ? '现货秒发' : '补货中'}）</li>`)
      .join('')
    return `<main class="xb-seo-shell">
      <nav aria-label="面包屑"><a href="/">巴小卡AI小店 订阅商城</a> / <span>${escapeHtml(p.name)}</span></nav>
      <h1>${escapeHtml(p.name)}</h1>
      <p>${escapeHtml(p.subtitle || p.description || '官方正规渠道直充，全程零密码接触，自动发放充值卡密。')}</p>
      ${stats.minCents != null ? `<p>实时优惠价：<strong>¥${formatYuan(stats.minCents)}</strong> 起</p>` : ''}
      <h2>可选规格与渠道</h2>
      <ul>${skusHtml}</ul>
      <p><a href="/help">查看图文充值教程</a> · <a href="/agent">查看一级代理供货价</a></p>
    </main>`
  }

  if (routeInfo.kind === 'agent') {
    return `<main class="xb-seo-shell">
      <h1>巴小卡AI小店 一级代理合作与全站供货价目表</h1>
      <p>无需登录即可公开查阅全站 ChatGPT Plus / Pro、Claude Max、Gemini、SuperGrok 一级代理拿货底价。链上支付 5 USDT 开通费自动秒开代理权限，并可免费创建独立品牌分店自动赚取差价。</p>
      <p><a href="/">返回订阅商城</a> · <a href="/help">代充流程说明</a></p>
    </main>`
  }

  if (routeInfo.kind === 'help') {
    const faqHtml = HELP_FAQS.map(f => `<section><h2>${escapeHtml(f.q)}</h2><p>${escapeHtml(f.a)}</p></section>`).join('')
    return `<main class="xb-seo-shell">
      <h1>AI 会员免密代充教程与常见问题解答</h1>
      ${faqHtml}
      <p><a href="/">前往选购 AI 订阅</a></p>
    </main>`
  }

  if (routeInfo.kind === 'shop' && routeInfo.shop) {
    return `<main class="xb-seo-shell">
      <h1>${escapeHtml(routeInfo.shop.name)} · 巴小卡AI小店 认证分店</h1>
      <p>${escapeHtml(routeInfo.shop.description || '官方供货网关自动履约，全程零密码接触，免注册查单提卡。')}</p>
    </main>`
  }

  return ''
}

export function resolveSeoRoute(pathname, origin = 'https://www.bxkaishop.com', snapshot = {}) {
  const base = String(origin || 'https://www.bxkaishop.com').replace(/\/+$/, '')
  const cleanPath = (String(pathname || '/').split('?')[0].replace(/\/+$/, '') || '/')
  const products = Array.isArray(snapshot.products) ? snapshot.products : []
  const shops = Array.isArray(snapshot.shops) ? snapshot.shops : []

  if (cleanPath === '/') {
    return {
      statusCode: 200,
      kind: 'home',
      title: DEFAULT_TITLE,
      description: DEFAULT_DESC,
      keywords: DEFAULT_KEYWORDS,
      canonicalUrl: `${base}/`,
      ogType: 'website',
      noindex: false,
      includeBoot: true,
      jsonLd: buildHomeJsonLd(base, products),
    }
  }

  const prodMatch = /^\/products\/([^/]+)$/.exec(cleanPath)
  if (prodMatch) {
    const id = decodeURIComponent(prodMatch[1])
    const prod = products.find(p => p.id === id)
    if (!prod) {
      return {
        statusCode: 404,
        kind: 'notfound',
        title: '商品不存在或已下架 · 巴小卡AI小店',
        description: DEFAULT_DESC,
        keywords: DEFAULT_KEYWORDS,
        canonicalUrl: `${base}/`,
        ogType: 'website',
        noindex: true,
        includeBoot: true,
        jsonLd: null,
      }
    }
    const stats = productPriceStats(prod)
    const priceHint = stats.minCents != null ? `实时低至 ¥${formatYuan(stats.minCents)}，` : ''
    const desc = `${prod.name}：${priceHint}${prod.subtitle || '官方正规免密直充 / 自动发卡密，全程零密码接触，支持 USDT / 支付宝 / 微信支付，售后质保无忧。'}`.slice(0, 200)
    const canonicalPath = `/products/${encodeURIComponent(prod.id)}`
    return {
      statusCode: 200,
      kind: 'product',
      product: prod,
      title: `${prod.name} · 巴小卡AI小店 官方代充`,
      description: desc,
      keywords: `${prod.name},${inferBrandName(prod)}代充,${prod.category || 'AI会员充值'},免密直充,巴小卡AI小店`,
      canonicalUrl: `${base}${canonicalPath}`,
      ogType: 'product',
      noindex: false,
      includeBoot: true,
      jsonLd: buildProductJsonLd(base, prod, canonicalPath),
    }
  }

  if (cleanPath === '/agent') {
    return {
      statusCode: 200,
      kind: 'agent',
      title: 'AI 订阅一级代理与全站供货价目表 · 巴小卡AI小店',
      description: '免登录实时查看 巴小卡AI小店 全站 ChatGPT Plus / Pro、Claude、Gemini、SuperGrok 一级代理供货底价，5 USDT 链上自动秒开代理资格并免费开设独立品牌分店。',
      keywords: 'ChatGPT代充代理,AI会员货源,Claude代理供货价,ChatGPT Plus批发,巴小卡AI小店代理',
      canonicalUrl: `${base}/agent`,
      ogType: 'website',
      noindex: false,
      includeBoot: false,
      jsonLd: buildAgentJsonLd(base),
    }
  }

  if (cleanPath === '/help') {
    return {
      statusCode: 200,
      kind: 'help',
      title: 'AI 会员免密充值教程与售后质保说明 · 巴小卡AI小店',
      description: '详解 ChatGPT Plus / Pro Session 免密获取与 CDK 兑换码 1 分钟自助秒充步骤、Claude / Gemini / Grok 充值须知及质保退换政策。',
      keywords: 'ChatGPT充值教程,ChatGPT Session获取,CDK兑换码怎么用,Claude代充教程,巴小卡AI小店帮助',
      canonicalUrl: `${base}/help`,
      ogType: 'website',
      noindex: false,
      includeBoot: false,
      jsonLd: buildHelpJsonLd(base),
    }
  }

  if (cleanPath === '/terms' || cleanPath === '/privacy') {
    const isTerms = cleanPath === '/terms'
    return {
      statusCode: 200,
      kind: 'legal',
      title: `${isTerms ? '服务条款' : '隐私政策'} · 巴小卡AI小店`,
      description: isTerms
        ? '巴小卡AI小店 AI 订阅代充平台服务条款、自动发卡履约规范与退换保障说明。'
        : '巴小卡AI小店 零密码接触安全承诺、充值凭证加密存储与个人隐私保护政策。',
      keywords: DEFAULT_KEYWORDS,
      canonicalUrl: `${base}${cleanPath}`,
      ogType: 'website',
      noindex: false,
      includeBoot: false,
      jsonLd: null,
    }
  }

  const shopMatch = /^\/s\/([a-z][a-z0-9-]{2,31})(?:\/(products|orders|help|terms|privacy|manage)(?:\/([^/]+))?)?$/.exec(cleanPath)
  if (shopMatch) {
    const [, slug, subSection, subIdRaw] = shopMatch
    const shop = shops.find(s => s.slug === slug)
    if (!shop) {
      return {
        statusCode: 404,
        kind: 'notfound',
        title: '分店不存在或未开放 · 巴小卡AI小店',
        description: DEFAULT_DESC,
        keywords: DEFAULT_KEYWORDS,
        canonicalUrl: `${base}/`,
        ogType: 'website',
        noindex: true,
        includeBoot: false,
        jsonLd: null,
      }
    }
    if (subSection && subSection !== 'products') {
      if ((subSection === 'help' || subSection === 'terms' || subSection === 'privacy' || subSection === 'manage') && subIdRaw) {
        return {
          statusCode: 404,
          kind: 'notfound',
          title: '页面未找到 · 巴小卡AI小店',
          description: DEFAULT_DESC,
          keywords: DEFAULT_KEYWORDS,
          canonicalUrl: `${base}/s/${encodeURIComponent(slug)}`,
          ogType: 'website',
          noindex: true,
          includeBoot: false,
          jsonLd: null,
        }
      }
      const subTitle =
        subSection === 'help' ? `充值与使用教程 · ${shop.name}`
        : subSection === 'terms' ? `服务条款 · ${shop.name}`
        : subSection === 'privacy' ? `隐私政策 · ${shop.name}`
        : subSection === 'manage' ? `商品上架与分店管理 · ${shop.name}`
        : `订单查询 · ${shop.name}`
      return {
        statusCode: 200,
        kind: 'private',
        shop,
        title: subTitle,
        description: (shop.description || DEFAULT_DESC).slice(0, 200),
        keywords: DEFAULT_KEYWORDS,
        canonicalUrl: `${base}${cleanPath}`,
        ogType: 'website',
        noindex: true,
        includeBoot: false,
        jsonLd: null,
      }
    }
    const prodIdRaw = subSection === 'products' ? subIdRaw : undefined
    if (subSection === 'products' && !prodIdRaw) {
      return {
        statusCode: 404,
        kind: 'notfound',
        title: '商品不存在 · 巴小卡AI小店',
        description: DEFAULT_DESC,
        keywords: DEFAULT_KEYWORDS,
        canonicalUrl: `${base}/s/${encodeURIComponent(slug)}`,
        ogType: 'website',
        noindex: true,
        includeBoot: false,
        jsonLd: null,
      }
    }
    const prod = prodIdRaw ? products.find(p => p.id === decodeURIComponent(prodIdRaw)) : null
    if (prodIdRaw && !prod) {
      return {
        statusCode: 404,
        kind: 'notfound',
        title: '商品不存在 · 巴小卡AI小店',
        description: DEFAULT_DESC,
        keywords: DEFAULT_KEYWORDS,
        canonicalUrl: `${base}/s/${encodeURIComponent(slug)}`,
        ogType: 'website',
        noindex: true,
        includeBoot: false,
        jsonLd: null,
      }
    }
    const canonicalPath = prod
      ? `/s/${encodeURIComponent(slug)}/products/${encodeURIComponent(prod.id)}`
      : `/s/${encodeURIComponent(slug)}`
    return {
      statusCode: 200,
      kind: prod ? 'product' : 'shop',
      shop,
      product: prod || undefined,
      title: prod ? `${prod.name} · ${shop.name}` : `${shop.name} · 巴小卡AI小店 认证分店`,
      description: (shop.description || DEFAULT_DESC).slice(0, 200),
      keywords: DEFAULT_KEYWORDS,
      canonicalUrl: `${base}${canonicalPath}`,
      ogType: prod ? 'product' : 'website',
      noindex: false,
      includeBoot: false,
      jsonLd: prod ? buildProductJsonLd(base, prod, canonicalPath) : null,
    }
  }

  // Known private / transactional SPA routes (200 OK, noindex)
  if (
    cleanPath === '/login' ||
    cleanPath === '/orders' ||
    /^\/orders\/[^/]+$/.test(cleanPath) ||
    cleanPath === '/account' ||
    cleanPath === '/agent/shop' ||
    cleanPath === '/admin'
  ) {
    return {
      statusCode: 200,
      kind: 'private',
      title: '订单与账户中心 · 巴小卡AI小店',
      description: DEFAULT_DESC,
      keywords: DEFAULT_KEYWORDS,
      canonicalUrl: `${base}${cleanPath}`,
      ogType: 'website',
      noindex: true,
      includeBoot: false,
      jsonLd: null,
    }
  }

  // True 404 for unknown routes (prevents Soft 404 in Google Search Console)
  return {
    statusCode: 404,
    kind: 'notfound',
    title: '页面未找到 · 巴小卡AI小店',
    description: DEFAULT_DESC,
    keywords: DEFAULT_KEYWORDS,
    canonicalUrl: `${base}/`,
    ogType: 'website',
    noindex: true,
    includeBoot: false,
    jsonLd: null,
  }
}

export function renderSeoDocument(templateHtml, pathname, origin = 'https://www.bxkaishop.com', snapshot = {}) {
  const base = String(origin || 'https://www.bxkaishop.com').replace(/\/+$/, '')
  const routeInfo = resolveSeoRoute(pathname, base, snapshot)
  const ogImage = `${base}/og-cover.png`
  const robotsContent = routeInfo.noindex
    ? 'noindex, nofollow'
    : 'index, follow, max-image-preview:large, max-snippet:-1'

  const headBlock = [
    `<title>${escapeHtml(routeInfo.title)}</title>`,
    `<meta name="description" content="${escapeHtml(routeInfo.description)}" />`,
    `<meta name="keywords" content="${escapeHtml(routeInfo.keywords)}" />`,
    `<meta name="robots" content="${robotsContent}" />`,
    `<link rel="canonical" href="${escapeHtml(routeInfo.canonicalUrl)}" />`,
    `<meta property="og:type" content="${routeInfo.ogType}" />`,
    `<meta property="og:site_name" content="${escapeHtml(SITE_NAME)}" />`,
    `<meta property="og:locale" content="zh_CN" />`,
    `<meta property="og:title" content="${escapeHtml(routeInfo.title)}" />`,
    `<meta property="og:description" content="${escapeHtml(routeInfo.description)}" />`,
    `<meta property="og:url" content="${escapeHtml(routeInfo.canonicalUrl)}" />`,
    `<meta property="og:image" content="${escapeHtml(ogImage)}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeHtml(routeInfo.title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(routeInfo.description)}" />`,
    `<meta name="twitter:image" content="${escapeHtml(ogImage)}" />`,
    ...(routeInfo.jsonLd
      ? [`<script type="application/ld+json">${safeJsonForScript(routeInfo.jsonLd)}</script>`]
      : []),
  ].join('\n    ')

  const shellHtml = buildSemanticAppShell(routeInfo, snapshot)
  const bootScript = routeInfo.includeBoot
    ? `<script id="xbuding-boot" type="application/json">${safeJsonForScript({
        categories: snapshot.categories || [],
        products: snapshot.products || [],
        publicSession: snapshot.publicSession || {},
      })}</script>`
    : ''

  let html = templateHtml
  if (html.includes('<!-- SEO_HEAD_START -->') && html.includes('<!-- SEO_HEAD_END -->')) {
    html = html.replace(/<!-- SEO_HEAD_START -->[\s\S]*?<!-- SEO_HEAD_END -->/, headBlock)
  }
  if (html.includes('<!-- SEO_APP_SHELL -->')) {
    html = html.replace('<!-- SEO_APP_SHELL -->', shellHtml)
  }
  if (html.includes('<!-- SEO_BOOT_DATA -->')) {
    html = html.replace('<!-- SEO_BOOT_DATA -->', bootScript)
  }

  return {
    statusCode: routeInfo.statusCode,
    html,
  }
}
