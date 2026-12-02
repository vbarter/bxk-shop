export interface ClientSeoMeta {
  title: string
  description?: string
  canonicalPath?: string
  ogType?: 'website' | 'product'
  noindex?: boolean
}

const DEFAULT_DESC =
  '巴小卡AI小店 AI 订阅代充商城：支持 ChatGPT Plus / Pro、Claude Pro / Max、Google Gemini、SuperGrok 官方正规免密直充与 CDK 自助秒充，支持 USDT / USDC / 支付宝 / 微信扫码，免注册随时查单。'

function setMetaAttr(selector: string, attrName: 'name' | 'property', attrVal: string, content: string) {
  if (typeof document === 'undefined') return
  let el = document.head.querySelector<HTMLMetaElement>(selector)
  if (!el) {
    el = document.createElement('meta')
    el.setAttribute(attrName, attrVal)
    document.head.appendChild(el)
  }
  el.setAttribute('content', content)
}

function setCanonical(href: string) {
  if (typeof document === 'undefined') return
  let link = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')
  if (!link) {
    link = document.createElement('link')
    link.setAttribute('rel', 'canonical')
    document.head.appendChild(link)
  }
  link.setAttribute('href', href)
}

export function applySeoMeta(input: ClientSeoMeta) {
  if (typeof document === 'undefined') return
  const fullTitle = input.title.includes('巴小卡AI小店') ? input.title : `${input.title} · 巴小卡AI小店`
  const desc = (input.description || DEFAULT_DESC).trim().slice(0, 220)
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://www.bxkaishop.com'
  const cleanPath = (input.canonicalPath || (typeof window !== 'undefined' ? window.location.pathname : '/')).split('?')[0] || '/'
  const canonicalUrl = `${origin}${cleanPath.startsWith('/') ? cleanPath : '/' + cleanPath}`

  document.title = fullTitle
  setMetaAttr('meta[name="description"]', 'name', 'description', desc)
  setMetaAttr(
    'meta[name="robots"]',
    'name',
    'robots',
    input.noindex ? 'noindex, nofollow' : 'index, follow, max-image-preview:large, max-snippet:-1'
  )
  setCanonical(canonicalUrl)

  setMetaAttr('meta[property="og:type"]', 'property', 'og:type', input.ogType || 'website')
  setMetaAttr('meta[property="og:title"]', 'property', 'og:title', fullTitle)
  setMetaAttr('meta[property="og:description"]', 'property', 'og:description', desc)
  setMetaAttr('meta[property="og:url"]', 'property', 'og:url', canonicalUrl)
  setMetaAttr('meta[name="twitter:title"]', 'name', 'twitter:title', fullTitle)
  setMetaAttr('meta[name="twitter:description"]', 'name', 'twitter:description', desc)
}
