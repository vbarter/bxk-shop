import { productDeliveryMeta, productVariantLabel, type Package, type Product } from './api'

export type AccountTargetKind = 'own-account' | 'standalone' | 'sms' | 'other'

export interface AccountTargetTag {
  label: string
  kind: AccountTargetKind
}

export function productAccountTag(p: Product): AccountTargetTag {
  const s = `${p.name} ${p.category} ${p.provider}`.toLowerCase()
  if (/补差/.test(s)) return { label: '补差专拍', kind: 'other' }
  if (/接码|短信|实体卡/.test(s)) return { label: '手机接码', kind: 'sms' }
  if (/成品|账号/.test(s) && !/充值/.test(s)) return { label: '独享成品号', kind: 'standalone' }
  return { label: '充到自己号', kind: 'own-account' }
}

export interface OfficialSavings {
  officialCents: number
  officialLabel: string
  savedCents: number
  savedPct: number
}

export interface GroupOption {
  key: string
  product: Product
  pack: Package
  label: string
  hint: string
  savings: OfficialSavings | null
}

export interface ProductGroup {
  key: string
  order: number
  title: string
  cardTitle: string
  cardFeature: string
  coverBadge: string
  accountTag: AccountTargetTag
  leadProduct: Product
  leadPack: Package
  cateIds: number[]
  options: GroupOption[]
  minPrice: number | null
  maxPrice: number | null
  savings: OfficialSavings | null
  totalStock: number
  deliverySub: string
  deliveryBadge: string
  hasRefundable: boolean
  searchText: string
}

export function formatShortYuan(cents: number): string {
  const yuan = cents / 100
  return Number.isInteger(yuan) ? String(yuan) : yuan.toFixed(2).replace(/\.?0+$/, '')
}

export function computeOfficialSavings(p: Product, priceCents: number | null | undefined): OfficialSavings | null {
  if (priceCents == null || !Number.isFinite(priceCents) || priceCents <= 0) return null
  const s = `${p.name} ${p.category} ${p.provider}`.toLowerCase()
  if (/补差|接码|短信|实体卡/.test(s)) return null

  const isOpenAi = s.includes('chatgpt') || s.includes('openai') || s.includes('gpt')
  const isClaude = s.includes('claude') || s.includes('cluade') || s.includes('anthropic')
  const isGemini = s.includes('gemini')
  const isGrok = s.includes('grok') || s.includes('xai') || p.provider.startsWith('X')
  const multNum = Number(/\b(\d+)x\b/i.exec(p.name)?.[1] || 0)

  let officialCents = 0
  let officialLabel = ''

  if (isOpenAi) {
    if (multNum >= 50 || /500/.test(p.name)) {
      officialCents = 367500
      officialLabel = '官网 ¥3,675'
    } else if (multNum === 20 || /200/.test(p.name)) {
      officialCents = 147000
      officialLabel = '官网 ¥1,470'
    } else if (s.includes('pro') || multNum === 5 || multNum === 10 || /100/.test(p.name)) {
      officialCents = 73500
      officialLabel = '官网 ¥735'
    } else if (s.includes('plus')) {
      officialCents = 14800
      officialLabel = '官网 ¥148'
    }
  } else if (isClaude) {
    if (multNum >= 10) {
      officialCents = 147000
      officialLabel = '官网 ¥1,470'
    } else if (multNum >= 5 || s.includes('max')) {
      officialCents = 73500
      officialLabel = '官网 ¥735'
    } else {
      officialCents = 19800
      officialLabel = '官网 ¥198'
    }
  } else if (isGemini) {
    if (/12\s*个月/.test(s)) {
      officialCents = 176000
      officialLabel = '官网年付 ¥1,760'
    } else if (/3\s*个月/.test(s)) {
      officialCents = 44000
      officialLabel = '官网季付 ¥440'
    } else {
      officialCents = 14800
      officialLabel = '官网 ¥148'
    }
  } else if (isGrok) {
    officialCents = 29200
    officialLabel = '官网 ¥292'
  }

  if (!officialCents) return null
  const savedCents = officialCents - priceCents
  // Only surface savings when genuinely at least ¥5 cheaper than official retail
  if (savedCents < 500) return null
  const savedPct = Math.max(1, Math.min(95, Math.round((savedCents / officialCents) * 100)))
  return { officialCents, officialLabel, savedCents, savedPct }
}

function buildCleanCardCopy(metaKey: string, fullTitle: string, deliverySub: string): { cardTitle: string; cardFeature: string } {
  const map: Record<string, { cardTitle: string; cardFeature: string }> = {
    'chatgpt-plus': { cardTitle: 'ChatGPT Plus 月卡 · 官方直充', cardFeature: '零密码接触 · 1分钟秒充 · 质保30天' },
    'chatgpt-pro-100': { cardTitle: 'ChatGPT Pro 100 · 5X 官方直充', cardFeature: '5倍满血额度 · 支持续费 · 正规渠道' },
    'chatgpt-pro-200': { cardTitle: 'ChatGPT Pro 200 · 20X 直充', cardFeature: '20倍深度额度 · 自助秒充 · 质保订阅' },
    'chatgpt-pro-500': { cardTitle: 'ChatGPT Pro 500 · 50X 直充', cardFeature: '50倍顶配算力 · 自助秒充 · 质保订阅' },
    'chatgpt-plus-account': { cardTitle: 'ChatGPT Plus 独享成品号', cardFeature: '带2FA独立账号 · 自动发号即登即用' },
    'chatgpt-sms': { cardTitle: 'ChatGPT / Codex 美区短信接码', cardFeature: '美国实卡号码 · 24h 在线自动收码' },
    'claude-pro-topup': { cardTitle: 'Claude Pro 月卡 · iOS 直充', cardFeature: '仅填 UID 免密秒冲 · 质保30天' },
    'claude-pro-account': { cardTitle: 'Claude Pro 独享成品号', cardFeature: '满血订阅独立现号 · 免海外手机验证' },
    'claude-max-5x': { cardTitle: 'Claude Max (5X) 独享成品号', cardFeature: '5倍高频编码额度 · 独立现号质保' },
    'claude-max-10x': { cardTitle: 'Claude Max (20X) 旗舰成品号', cardFeature: '顶配 Claude Code 算力 · 独享质保' },
    'gemini-pro-topup': { cardTitle: 'Gemini Pro 月卡 · 官方直充', cardFeature: '零密码秒冲 · 官方正规订阅质保' },
    'gemini-pro-account': { cardTitle: 'Gemini Pro 独享成品号', cardFeature: 'Pixel 渠道老号 · 网页与 CLI 通用' },
    'grok-super': { cardTitle: 'SuperGrok 月卡 · iOS 直充', cardFeature: '自助卡密激活 · 支持提前续费质保' },
    'grok-super-account': { cardTitle: 'SuperGrok 独享成品号', cardFeature: '独立账号自动发 · 满血额度即买即用' },
  }
  if (map[metaKey]) return map[metaKey]
  const cleaned = fullTitle
    .replace(/【[^】]*】/g, '')
    .replace(/\s*｜\s*/g, ' · ')
    .trim()
  return {
    cardTitle: cleaned || fullTitle,
    cardFeature: deliverySub,
  }
}

export function productGroupMeta(p: Product): { key: string; order: number; title: string; coverBadge: string } {
  if (p.source === 'manual') {
    const firstPack = p.packages[0]
    const coverBadge =
      p.packages.length > 1
        ? `${p.category || '多规格'} · ${p.packages.length} 款可选`
        : (firstPack?.name && firstPack.name !== '默认' && firstPack.name !== p.name
            ? firstPack.name
            : p.category || '官方规格')
    return {
      key: `manual:${p.id}`,
      order: typeof p.displayOrder === 'number' && Number.isFinite(p.displayOrder) ? p.displayOrder : 45,
      title: p.name,
      coverBadge,
    }
  }

  const s = `${p.name} ${p.category} ${p.provider}`.toLowerCase()
  const isAccount = /成品|账号/.test(s) && !/充值/.test(s)

  if (/补差/.test(s)) {
    return { key: `single:${p.id}`, order: 950, title: p.name, coverBadge: '专属补差服务' }
  }
  if (/接码|短信|实体卡/.test(s)) {
    return {
      key: 'chatgpt-sms',
      order: 120,
      title: 'ChatGPT / Codex 接码｜美区短信验证与长效实体卡【自动发货】',
      coverBadge: '美区 / 美加区 · 短信接码',
    }
  }

  const isOpenAi = s.includes('chatgpt') || s.includes('openai') || s.includes('gpt')
  const isClaude = s.includes('claude') || s.includes('cluade') || s.includes('anthropic')
  const isGemini = s.includes('gemini')
  const isGrok = s.includes('grok') || s.includes('xai') || p.provider.startsWith('X')
  const multNum = Number(/\b(\d+)x\b/i.exec(p.name)?.[1] || 0)

  if (isOpenAi) {
    if (isAccount) {
      return {
        key: 'chatgpt-plus-account',
        order: 50,
        title: 'ChatGPT Plus 独享成品号｜月卡现号【自动发货 · 可选30天质保】',
        coverBadge: 'Plus · 独享成品账号',
      }
    }
    if (multNum >= 50 || /500/.test(p.name)) {
      return {
        key: 'chatgpt-pro-500',
        order: 40,
        title: 'ChatGPT Pro 500（50X）月卡｜菲区直充【自助卡密 · 质保订阅】',
        coverBadge: 'Pro 500 · 菲区官方充值',
      }
    }
    if (multNum === 20 || /200/.test(p.name)) {
      return {
        key: 'chatgpt-pro-200',
        order: 30,
        title: 'ChatGPT Pro 200（20X）月卡｜菲区直充【自助卡密 · 质保订阅】',
        coverBadge: 'Pro 200 · 菲区官方充值',
      }
    }
    if (s.includes('pro') || multNum === 5 || multNum === 10 || /100/.test(p.name)) {
      return {
        key: 'chatgpt-pro-100',
        order: 20,
        title: 'ChatGPT Pro 100（5X）月卡｜官方正规充值【秒冲 · 支持续费】',
        coverBadge: 'Pro 100 · 菲区 / iOS 区',
      }
    }
    if (s.includes('plus')) {
      return {
        key: 'chatgpt-plus',
        order: 10,
        title: 'ChatGPT Plus 月卡｜菲区 / iOS 官方正规充值【秒冲 · 质保30天】',
        coverBadge: 'Plus 月卡 · 菲区 / 土区 iOS',
      }
    }
  }

  if (isClaude) {
    if (!isAccount) {
      return {
        key: 'claude-pro-topup',
        order: 60,
        title: 'Claude Pro 月卡｜iOS 官方正规充值【UID免密秒冲 · 质保30天】',
        coverBadge: 'Pro 月卡 · iOS 官方直充',
      }
    }
    if (multNum >= 10) {
      return {
        key: 'claude-max-10x',
        order: 90,
        title: 'Claude Max（10X）独享成品号｜10倍旗舰额度【质保订阅 · 独立账号】',
        coverBadge: 'Max 10X · 独享成品号',
      }
    }
    if (multNum >= 5 || s.includes('max')) {
      return {
        key: 'claude-max-5x',
        order: 80,
        title: 'Claude Max（5X）独享成品号｜5倍额度现号【质保订阅 · 独立账号】',
        coverBadge: 'Max 5X · 独享成品号',
      }
    }
    return {
      key: 'claude-pro-account',
      order: 70,
      title: 'Claude Pro 独享成品号｜满血订阅现号【质保订阅 · 独立账号】',
      coverBadge: 'Pro · 独享成品账号',
    }
  }

  if (isGemini) {
    if (isAccount) {
      return {
        key: 'gemini-pro-account',
        order: 100,
        title: 'Gemini Pro 独享成品号｜Pixel 渠道老号【3个月 / 12个月可选】',
        coverBadge: '3个月 / 12个月成品号',
      }
    }
    return {
      key: 'gemini-pro-topup',
      order: 95,
      title: 'Gemini Pro 月卡｜官方正规充值【秒冲 · 质保订阅】',
      coverBadge: 'Pro · 官方充值',
    }
  }

  if (isGrok) {
    if (isAccount) {
      return {
        key: 'grok-super-account',
        order: 115,
        title: 'Grok Super 独享成品号｜月卡现号【自动发货 · 质保订阅】',
        coverBadge: 'Super · 独享成品号',
      }
    }
    return {
      key: 'grok-super',
      order: 110,
      title: 'Grok Super 月卡｜iOS 官方正规充值【自助卡密 · 质保订阅】',
      coverBadge: 'Super 月卡 · 印区 iOS 直充',
    }
  }

  const firstPack = p.packages[0]
  return {
    key: `single:${p.id}`,
    order: 500,
    title: p.name,
    coverBadge: firstPack ? productVariantLabel(p, firstPack) : '官方规格',
  }
}

function detectRegionTag(p: Product): string {
  const text = `${p.name} ${p.subtitle} ${p.description}`
  if (/菲律宾|菲区/.test(text) || /^chatgpt\s+plus$/i.test(p.name.trim())) return '菲律宾区'
  if (/土区|土耳其/.test(text)) return '土区 iOS'
  if (/印区|印度/.test(text)) return '印区'
  if (/埃及/.test(text)) return '埃及区'
  if (/美区.*加区|美加/.test(text)) return '美区 / 加区'
  if (/美国|美区/.test(text)) return '美区'
  if (/ios/i.test(p.name)) return 'iOS 官方区'
  return '全球通用区'
}

export function cleanOptionLabel(p: Product, k: Package): { label: string; hint: string } {
  if (p.source === 'manual') {
    return {
      label: k.name && k.name !== '默认' ? k.name : p.name,
      hint: [k.duration, k.region].filter(Boolean).join(' · ') || p.subtitle || '',
    }
  }
  if (k.name && k.name !== '默认' && k.name !== p.name) {
    return { label: k.name, hint: k.duration || '' }
  }
  const raw = p.name.trim()
  const s = raw.toLowerCase()
  const region = detectRegionTag(p)

  if (/接码|短信|实体卡/.test(s)) {
    if (/长效|无限/.test(s)) return { label: `${region} · Codex 长效接码实体卡`, hint: '25–29天无限接码 · 自动发货' }
    if (/实体卡/.test(s)) return { label: `${region} · 月卡实体卡接码`, hint: '有效期约1个月 · GPT专用' }
    return { label: `${region} · 单次短信接码`, hint: 'ChatGPT / Codex 验证' }
  }

  const isAccount = /成品|账号/.test(`${raw} ${p.category}`) && !/充值/.test(`${raw} ${p.category}`)
  if (isAccount) {
    if (/gemini/i.test(raw)) {
      if (/12\s*个月/.test(raw)) return { label: 'Gemini 3.1 Pro · 12个月成品号', hint: 'Pixel 渠道老号 · 质保首登' }
      if (/3\s*个月/.test(raw)) return { label: 'Gemini Pro · 3个月成品号', hint: '22–25年老号 · 网页/CLI通用' }
    }
    if (/claude|cluade/i.test(raw)) {
      const mult = /\b(\d+x)\b/i.exec(raw)?.[1]?.toUpperCase()
      if (mult) return { label: `Claude Max（${mult}）· 独享成品号`, hint: '付款后工单提取账号' }
      if (/实卡|免k/i.test(raw)) return { label: 'Claude Pro · 实卡免K成品号', hint: '微软邮箱 · 质保首登与订阅' }
      return { label: 'Claude Pro · 标准独享成品号', hint: '付款后工单提取账号' }
    }
    if (/质保30天|独家渠道/.test(raw)) return { label: `${region} · Plus 月卡成品号（质保30天）`, hint: '带2FA · 掉订阅封号均保' }
    return { label: 'Plus 独享成品号 · 高性价比', hint: 'iCloud 邮箱 · 质保首次登录' }
  }

  // Official subscription top-ups (Plus / Pro 100 / Pro 200 / Pro 500 / Claude Pro / Grok Super)
  if (/自助卡密/.test(raw)) {
    return { label: `${region} · 自助卡密直充`, hint: '1个月订阅 · 质保30天' }
  }
  if (/菲区/.test(raw) && /卡充/.test(raw)) {
    return { label: `${region} · 官方正规卡充`, hint: '秒冲 · 同步官方售后 · 卡密可囤5天' }
  }
  if (/ios/i.test(raw)) {
    return { label: `${region} · 官方正规直充`, hint: '1–3分钟秒冲 · 质保30天' }
  }
  if (/官方卡充/.test(raw)) {
    return { label: `${region} · 官方正规卡充`, hint: '支持续费 · 官方渠道质保' }
  }
  if (/质保订阅/.test(raw)) {
    return { label: `${region} · 质保订阅直充`, hint: '已有 Plus/Pro 可覆盖重置周期' }
  }
  return { label: `${region} · 官方标准代充`, hint: '自动发卡密 · 1分钟自助秒充 · 质保30天' }
}

export function groupCatalogProducts(products: Product[]): ProductGroup[] {
  const buckets = new Map<string, { meta: ReturnType<typeof productGroupMeta>; items: { product: Product; pack: Package }[] }>()

  for (const product of products) {
    const meta = productGroupMeta(product)
    let bucket = buckets.get(meta.key)
    if (!bucket) {
      bucket = { meta, items: [] }
      buckets.set(meta.key, bucket)
    }
    for (const pack of product.packages) {
      bucket.items.push({ product, pack })
    }
  }

  const groups: ProductGroup[] = []
  for (const { meta, items } of buckets.values()) {
    if (!items.length) continue
    const isLiveItem = (p: Product, k: Package) => !p.listingOnly && p.upstreamStatus === 'on_sale' && k.available !== false && (k.stock || 0) > 0
    // Sort options within each product card: in-stock options first, then by price ascending
    const sorted = [...items].sort((a, b) => {
      const stockA = isLiveItem(a.product, a.pack) ? 0 : 1
      const stockB = isLiveItem(b.product, b.pack) ? 0 : 1
      if (stockA !== stockB) return stockA - stockB
      const pa = a.pack.price ?? Infinity
      const pb = b.pack.price ?? Infinity
      if (pa !== pb) return pa - pb
      return 0
    })

    const options: GroupOption[] = sorted.map(({ product, pack }) => {
      const { label, hint } = cleanOptionLabel(product, pack)
      const savings = computeOfficialSavings(product, pack.price)
      return { key: `${product.id}:${pack.id}`, product, pack, label, hint, savings }
    })

    const inStockOpts = options.filter(o => isLiveItem(o.product, o.pack) && o.pack.price != null && o.pack.price > 0)
    const inStockPriced = inStockOpts.map(o => o.pack.price!)
    const allPriced = options.map(o => o.pack.price).filter((v): v is number => v != null && v > 0)
    const priced = inStockPriced.length ? inStockPriced : allPriced
    const minPrice = priced.length ? Math.min(...priced) : null
    const maxPrice = priced.length ? Math.max(...priced) : null
    const lead = options.find(o => isLiveItem(o.product, o.pack)) || options[0]
    const minOpt =
      inStockOpts.find(o => o.pack.price === minPrice) ||
      options.find(o => o.pack.price === minPrice) ||
      lead
    const groupSavings = minPrice != null ? computeOfficialSavings(minOpt.product, minPrice) : null
    const dm = productDeliveryMeta(lead.product)
    const accountTag = productAccountTag(lead.product)
    const cateIds = [...new Set(options.map(o => o.product.cateId))]
    const totalStock = options.reduce((sum, o) => sum + (isLiveItem(o.product, o.pack) ? (o.pack.stock || 0) : 0), 0)
    const builtCopy = buildCleanCardCopy(meta.key, meta.title, dm.sub)
    const isManualGroup = meta.key.startsWith('manual:')
    const customTitle = isManualGroup
      ? lead.product.name
      : (lead.product.customName || null)
    const finalTitle = customTitle || meta.title
    const cardTitle = customTitle || builtCopy.cardTitle
    const cardFeature = isManualGroup
      ? (lead.product.subtitle || dm.sub)
      : builtCopy.cardFeature

    // Summarize distinct regions on the card cover when multiple regions exist
    const regions = [...new Set(options.map(o => detectRegionTag(o.product)))]
    let coverBadge = meta.coverBadge
    if (!isManualGroup && meta.key === 'chatgpt-plus' && regions.length > 1) {
      coverBadge = `Plus 月卡 · ${regions.slice(0, 2).join(' / ')}`
    } else if (!isManualGroup && meta.key.startsWith('chatgpt-pro-') && regions.length >= 1) {
      const tierTag = meta.key === 'chatgpt-pro-100' ? 'Pro 100 (5X)' : meta.key === 'chatgpt-pro-200' ? 'Pro 200 (20X)' : 'Pro 500 (50X)'
      coverBadge = `${tierTag} · ${regions.slice(0, 2).join(' / ')}`
    }

    groups.push({
      key: meta.key,
      order: meta.order,
      title: finalTitle,
      cardTitle,
      cardFeature,
      coverBadge,
      accountTag,
      leadProduct: lead.product,
      leadPack: lead.pack,
      cateIds,
      options,
      minPrice,
      maxPrice,
      savings: groupSavings,
      totalStock,
      deliverySub: dm.sub,
      deliveryBadge: dm.badge,
      hasRefundable: options.some(o => o.product.refundSwitch === 1),
      searchText: options.map(o => `${finalTitle} ${cardTitle} ${accountTag.label} ${o.label} ${o.hint} ${o.product.name} ${o.pack.name} ${o.product.provider} ${o.product.category}`).join(' ').toLowerCase(),
    })
  }

  return groups.sort((a, b) => a.order - b.order)
}
