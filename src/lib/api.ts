import { reactive } from 'vue'
import { request } from './transport'
import { verifyOperation } from './verification'

export interface User {
  id: string
  email: string
  name: string
  role: 'customer' | 'agent' | 'admin'
  agentStatus: string
  hasPassword: boolean
  guest?: boolean
}

export interface BuyerInfoField {
  field_key: string
  field_name: string
  field_type: 'text' | 'number' | 'link' | 'email'
  required: number
  placeholder: string
  sort: number
}

export interface Category {
  cateId: number
  name: string
  pid: number
  level: number
  pic: string
  sort: number
  needBuyerInfo: boolean
  buyerInfoConfig: BuyerInfoField[]
}

export interface Package {
  id: string
  valueId?: number
  skuKey: string
  name: string
  image?: string
  price: number | null
  retailPrice?: number | null
  agentPrice?: number | null
  dealerPriceCents?: number
  upstreamDealerPrice?: string
  stock: number
  cdkPoolAvailable?: number
  cdkPoolUsed?: number
  duration: string
  region: string
  available?: boolean
  costInverted?: boolean
  externalShopUrl?: string
  externalShopPrice?: number | null
}

export interface SalesPolicy {
  confirmed: boolean
  accountRequirements: string
  warrantySummary: string
  deliverySla: string
}

export interface Product {
  id: string
  source?: 'manual' | 'synced'
  fulfillmentMode?: 'cdk' | 'manual' | 'upstream'
  upstreamProductId?: number
  cateId: number
  category: string
  provider: string
  name: string
  customName?: string
  subtitle: string
  description: string
  logo: string
  type: number
  unitName: string
  specType: number
  attr: { attr_name: string; attr_values: string[] }[]
  active: boolean
  listingOnly: boolean
  displayOrder?: number | null
  upstreamStatus: string
  onceMinCount: number
  onceMaxCount: number
  payLimit: number
  refundSwitch: number
  needBuyerInfo: boolean
  buyerInfoConfig: BuyerInfoField[]
  salesPolicy?: SalesPolicy
  externalShopUrl?: string
  externalShopPrice?: number | null
  packages: Package[]
}

export interface ShopContacts {
  telegram: string
  qq: string
  wechat: string
  x: string
}

export interface Shop {
  id: string
  slug: string
  name: string
  description: string
  logoUrl: string
  theme: string
  support: string
  contacts?: ShopContacts
  available: boolean
  isOwner?: boolean
  status?: string
  reviewNote?: string
}

export interface UsdtInvoice {
  id: string
  network: string
  label: string
  asset?: string
  address: string
  amount: string
  amountMicro: number
  rate: number
  status: 'open' | 'paid' | 'superseded' | 'expired'
  expiresAt: number
  paidAt: number | null
  mode: string
  confirmations: number | null
}

export interface UsdtOptions {
  mode: string
  enabled: boolean
  rate: number | null
  rateSource: string | null
  rateUpdatedAt: number | null
  rateMode: string
  markupPercent: number
  networks: { key: string; label: string; asset?: string; confirmations: number }[]
}

export interface AlipayInvoice {
  id: string
  outTradeNo: string
  mode: string
  amountYuan: string
  amountCents: number
  baseAmountYuan?: string
  baseAmountCents?: number
  feeAmountYuan?: string
  feeAmountCents?: number
  feePercent?: number
  qrCode: string
  tradeNo: string | null
  status: 'open' | 'paid' | 'superseded' | 'expired'
  createdAt: number
  expiresAt: number
  paidAt: number | null
}

export interface AlipayOptions {
  mode: string
  enabled: boolean
  label: string
  invoiceMinutes: number
  feeBps: number
  feePercent: number
}

export interface CnyChannelOptions {
  enabled: boolean
  configured?: boolean
  shopUrl: string
  label: string
  hint: string
}

export interface SupplierView {
  state: string
  label: string
  terminal: boolean
  cartNum: number
  buyerInfoMasked: { label: string; value: string }[][]
  shippingMasked: string | null
  deliverySummary: string | null
  verifyCode: string | null
  updatedAt: string
  outOrderSn?: string
  mode?: string
  productId?: number
  skuKey?: string
  groupOrderSn?: string
  payPrice?: string
  attempts?: number
  lastError?: string | null
  subOrders?: {
    order_id: number
    order_sn: string
    status: string
    remark: string
    verify_code: string
    delivery_name: string
    delivery_id: string
  }[]
  upstreamRefunds?: {
    out_refund_sn: string
    refund_order_id: number
    status: number
    refund_num: number
    failure_reason: string
  }[]
}

export interface Refund {
  id: string
  orderId: string
  requestedAmount: number
  reason: string
  status: 'requested' | 'approved' | 'rejected' | 'canceled' | 'succeeded'
  amount: number | null
  reviewNote: string | null
  deliveryAction: 'stop' | 'continue' | null
  createdAt: string
  updatedAt: string
  execution: { reference: string; mode: string; at: string } | null
}

export interface Order {
  id: string
  amount: number
  contact: string
  note: string
  status: string
  payment: string
  paymentChannel: string | null
  fulfillment: string
  delivery_note: string | null
  created_at: string
  expires_at: string
  snapshot: {
    kind?: string
    fixedUsdtMicro?: number
    feeUsdt?: number
    productId: string
    name: string
    logo: string
    packageId: string
    skuKey: string
    packageName: string
    quantity: number
    unitPrice: number
    unitName: string
    duration: string
    region: string
    refundSwitch: number
    terms: string
    priceType: string
    shop?: Shop
  }
  events: { title: string; body: string; created_at: string }[]
  tickets: { id: string; message: string; reply: string | null; status: string; created_at: string }[]
  supplier: SupplierView | null
  refunds: Refund[]
  refundSummary: {
    refunded: number
    reserved: number
    remaining: number
    available: number
    pending: string | null
    deliveryHold: string | null
    canRequest: boolean
  }
  deliveryHold: string | null
  usdt: UsdtInvoice | null
  alipay?: AlipayInvoice | null
  cnyPurchaseUrl?: string | null
  cnyPurchasePrice?: number | null
  progress: { key: string; label: string; hint: string; tone: 'default' | 'info' | 'success' | 'warning' | 'error' }
  customer?: User | null
}

export const session = reactive({
  ready: false,
  user: null as User | null,
  testMode: false,
  demoAccounts: false,
  simulatedPayments: false,
  paymentEnabled: false,
  alipayEnabled: false,
  orderingOpen: false,
  orderingNotice: '',
  usdt: null as UsdtOptions | null,
  alipay: null as AlipayOptions | null,
  cnyChannel: null as CnyChannelOptions | null,
  paymentNetworks: [] as { key: string; label: string; confirmations: number }[],
  supplierMode: 'disabled',
  verificationMode: 'test',
})

export function resolveProductCnyUrl(product?: Product | null, pack?: Package | null, isSubShop = false): string {
  if (isSubShop || !session.cnyChannel?.enabled) return ''
  return pack?.externalShopUrl || product?.externalShopUrl || session.cnyChannel.shopUrl || ''
}

export function resolveProductCnyPrice(product?: Product | null, pack?: Package | null, isSubShop = false): number | null {
  if (isSubShop || !session.cnyChannel?.enabled) return null
  const cents = pack?.externalShopPrice ?? product?.externalShopPrice ?? null
  return typeof cents === 'number' && Number.isFinite(cents) && cents > 0 ? cents : null
}

interface BootPayload {
  categories?: Category[]
  products?: Product[]
  publicSession?: Partial<typeof session>
}

let bootCategories: Category[] | null = null
let bootProducts: Product[] | null = null

if (typeof document !== 'undefined') {
  try {
    const el = document.getElementById('xbuding-boot')
    if (el?.textContent) {
      const parsed = JSON.parse(el.textContent) as BootPayload
      if (Array.isArray(parsed.categories)) bootCategories = parsed.categories
      if (Array.isArray(parsed.products)) bootProducts = parsed.products
      if (parsed.publicSession && typeof parsed.publicSession === 'object') {
        Object.assign(session, parsed.publicSession)
      }
      el.remove()
    }
  } catch {
    /* ignore malformed boot payload */
  }
}

let sessionInflight: Promise<typeof session> | null = null

export async function refreshSession() {
  if (sessionInflight) return sessionInflight
  sessionInflight = request<Omit<typeof session, 'ready'>>('/session')
    .then(s => {
      Object.assign(session, s, { ready: true })
      if (s.user && s.user.role === 'agent' && s.user.agentStatus === 'approved') {
        bootProducts = null
      }
      return session
    })
    .finally(() => {
      sessionInflight = null
    })
  return sessionInflight
}

export async function api<T>(path: string, body?: Record<string, unknown>, idempotencyKey?: string): Promise<T> {
  if (body === undefined) {
    if (path === '/categories' && bootCategories) {
      const cached = bootCategories
      bootCategories = null
      return cached as unknown as T
    }
    if (path === '/products' && bootProducts && (!session.user || session.user.role !== 'agent')) {
      const cached = bootProducts
      bootProducts = null
      return cached as unknown as T
    }
    return request<T>(path)
  }
  if (path === '/auth/logout') return request<T>(path, body)
  const key = idempotencyKey || crypto.randomUUID()
  const _verification = await verifyOperation(path, body, key)
  return request<T>(path, { ...body, _verification }, { 'Idempotency-Key': key })
}

export const money = (cents: number | null | undefined) =>
  cents == null ? '—' : new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100)

export const date = (iso: string | number | null | undefined) => {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

export const paymentLabel = (p: string) =>
  ({ pending: '待付款', paid: '已付款', closed: '已关闭' }[p] || p)

export function productVariantLabel(p: Product, k: Package): string {
  if (k.name && k.name !== '默认' && k.name !== p.name) {
    return k.name.replace(/^(ChatGPT|Claude|Gemini|Grok)\s+/i, '')
  }
  const s = `${p.name} ${p.category}`.toLowerCase()
  if (/补差/.test(s)) return '专属补差服务'
  if (/codex.*接码|接码.*实体卡/.test(s)) return '长效接码实体卡'
  if (/接码|短信/.test(s)) return '美国号码接码'

  let tier = ''
  const mult = /\b(\d+x)\b/i.exec(p.name)?.[1]?.toUpperCase()
  if (/max/i.test(p.name)) tier = mult ? `Max ${mult}` : 'Max 会员'
  else if (/3\.1\s*pro/i.test(p.name)) tier = '3.1 Pro'
  else if (/pro/i.test(p.name)) tier = mult ? `Pro ${mult}` : 'Pro 会员'
  else if (/plus/i.test(p.name)) tier = 'Plus 会员'
  else if (/super/i.test(p.name)) tier = 'Super 会员'

  const months = /(\d+)\s*个月/.exec(p.name)?.[1]
  const isAccount = /成品|账号/.test(s) && !/充值/.test(s)
  if (isAccount) {
    const dur = months && months !== '1' ? `${months}个月成品号` : '独享成品号'
    return tier ? `${tier.replace(' 会员', '')} · ${dur}` : dur
  }

  let channel = '官方订阅直充'
  if (/菲区/.test(s)) channel = '菲区官方卡充'
  else if (/ios/i.test(s)) channel = 'iOS 官方直充'
  else if (/卡充/.test(s)) channel = '官方正规卡充'
  else if (/自助卡密/.test(s)) channel = '自助卡密充值'

  return tier ? `${tier.replace(' 会员', '')} · ${channel}` : channel
}

export function productDeliveryMeta(p: Product): { sub: string; badge: string } {
  if (p.source === 'manual') {
    if (p.fulfillmentMode === 'cdk') {
      return { sub: p.subtitle || '付款后自动发放兑换卡密', badge: '自动发卡' }
    }
    return { sub: p.subtitle || '付款后专人极速处理交付', badge: p.needBuyerInfo ? '官方代充' : '专人交付' }
  }
  const s = `${p.category} ${p.name}`.toLowerCase()
  if (p.needBuyerInfo) return { sub: '免密提交资料代充', badge: '官方代充' }
  if (/成品|账号/.test(s) && !/充值/.test(s)) return { sub: '24h 自动发放账号', badge: '自动发号' }
  if (/接码|短信|实体卡/.test(s)) return { sub: '24h 自动发放接码', badge: '即时发码' }
  if (/补差/.test(s)) return { sub: '按客服指引拍付', badge: '专属服务' }
  return { sub: '自动发卡密 · 1分钟自助秒充', badge: '自助秒充' }
}

export const orderLabel = (o: Order) => o.progress?.label || '处理中'
