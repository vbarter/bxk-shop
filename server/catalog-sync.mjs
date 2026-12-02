import { transaction } from './database.mjs'
import { raiseAlert, resolveAlert } from './operational-alerts.mjs'

const fail = (status, message) => { throw Object.assign(new Error(message), { status }) }

export function normalizeExternalShopUrl(raw, label = '16688 链接') {
  if (raw === undefined || raw === null || raw === '') return ''
  if (typeof raw !== 'string') fail(400, `${label}格式不正确`)
  const trimmed = raw.trim()
  if (!trimmed) return ''
  if (trimmed.length > 500) fail(400, `${label}长度不能超过 500 个字符`)
  let u
  try {
    u = new URL(trimmed)
  } catch {
    fail(400, `${label}请填写完整 HTTPS 网址（如 https://www.16688.com.cn/shop/...）`)
  }
  if (u.protocol !== 'https:' || u.username || u.password || !u.hostname.includes('.')) {
    fail(400, `${label}仅支持不含登录凭证的 HTTPS 域名地址`)
  }
  return u.toString()
}

export function normalizeExternalShopPrice(raw, label = '16688 同步售价') {
  if (raw === undefined || raw === null || raw === '') return null
  const num = Number(raw)
  if (!Number.isSafeInteger(num) || num < 1 || num > 100000000) {
    fail(400, `${label}须为有效人民币分，或留空`)
  }
  return num
}

function extractRawContent(content) {
  if (!content) return ''
  if (typeof content === 'string') return content === '[object Object]' ? '' : content
  if (typeof content === 'object') {
    return String(content.content || content.content_en || content.content_vn || '')
  }
  return ''
}

function sanitizeHtmlText(html = '') {
  return extractRawContent(html)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|h[1-6]|div|li|tr)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&rarr;|--&gt;/g, ' → ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/联系客服\s*tg[:：]?\s*@[A-Za-z0-9_]+/gi, '在订单详情页提交售后工单联系本站客服')
    .replace(/@admall[A-Za-z0-9_]*/gi, '本站订单客服')
    .split('\n')
    .map(l => l.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function inferProvider(name = '', cateName = '') {
  const s = `${name} ${cateName}`.toLowerCase()
  if (s.includes('chatgpt') || s.includes('openai') || s.includes('gpt') || s.includes('codex')) return 'OpenAI'
  if (s.includes('claude') || s.includes('anthropic') || s.includes('cluade')) return 'Anthropic'
  if (s.includes('gemini')) return 'Google Gemini'
  if (s.includes('grok') || s.includes('x ') || s.startsWith('x')) return 'X / xAI'
  return cateName || 'AI 服务'
}

function isPlaceholderImage(url = '') {
  if (!url) return true
  return url.includes('/def/')
}

function defaultLogo(provider, upstreamImage = '') {
  if (provider === 'OpenAI') return !isPlaceholderImage(upstreamImage) && upstreamImage.startsWith('/brands/') ? upstreamImage : '/brands/openai.svg'
  if (provider === 'Anthropic') return !isPlaceholderImage(upstreamImage) && upstreamImage.startsWith('/brands/') ? upstreamImage : '/brands/claude.svg'
  if (provider === 'Google Gemini') return !isPlaceholderImage(upstreamImage) && upstreamImage.startsWith('/brands/') ? upstreamImage : '/brands/gemini.svg'
  if (provider === 'X / xAI') return !isPlaceholderImage(upstreamImage) && upstreamImage.startsWith('/brands/') ? upstreamImage : '/brands/x.svg'
  if (upstreamImage && !isPlaceholderImage(upstreamImage) && (upstreamImage.startsWith('/brands/') || upstreamImage.startsWith('https://'))) return upstreamImage
  return '/brands/creative-cloud.svg'
}

export function createCatalogSync(db, { admall, config, audit, now = Date.now } = {}) {
  function setSyncState(key, value) {
    db.prepare('INSERT INTO admall_sync_state(key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at')
      .run(key, String(value), now())
  }

  function getSyncState(key, fallback = null) {
    return db.prepare('SELECT value FROM admall_sync_state WHERE key=?').get(key)?.value ?? fallback
  }

  function dealerToCnyCents(dealerPriceStr) {
    const num = Number(dealerPriceStr)
    if (!Number.isFinite(num) || num < 0) return 0
    return Math.round(num * 100 * (config.cnyMultiplier || 1))
  }

  function resolveCategoryDisplayName(row, rawById) {
    const own = String(row.cate_name || '').trim()
    if (!row.pid) return own
    const parent = rawById.get(row.pid)
    if (!parent) return own
    const pName = String(parent.cate_name || '').trim()
    if (!pName || pName.toUpperCase() === 'AI' || own.toLowerCase().includes(pName.toLowerCase())) return own
    return `${pName} · ${own}`
  }

  function categorySortRank(name = '') {
    const s = String(name || '').toLowerCase()
    const sub = s.includes('充值') ? 0 : s.includes('成品') ? 1 : s.includes('服务') ? 2 : 5
    if (s.includes('chatgpt') || s.includes('openai') || s.includes('gpt')) return 10 + sub
    if (s.includes('claude') || s.includes('cluade') || s.includes('anthropic')) return 20 + sub
    if (s.includes('gemini')) return 30 + sub
    if (s.includes('grok') || s.includes('xai')) return 40 + sub
    return 90 + sub
  }

  function defaultProductRank(p) {
    const s = `${p.name || ''} ${p.category || ''} ${p.provider || ''}`.toLowerCase()
    if (/接码|短信|实体卡|补差/.test(s)) return 800
    const isAccount = /成品|账号/.test(s) && !/充值/.test(s)
    const tierMul = s.includes('50x') ? 4 : s.includes('20x') ? 3 : s.includes('10x') ? 2 : s.includes('5x') ? 1 : 0

    if (s.includes('chatgpt') || s.includes('openai') || s.includes('gpt')) {
      const openAiTier = s.includes('50x') ? 3 : s.includes('20x') ? 2 : (s.includes('5x') || s.includes('10x') || s.includes('pro')) ? 1 : 0
      if (s.includes('plus') && !isAccount) return 100
      if (openAiTier > 0 && !isAccount) return 120 + openAiTier
      if (s.includes('plus') && isAccount) return 150
      if (openAiTier > 0 && isAccount) return 160 + openAiTier
      return 180
    }
    if (s.includes('claude') || s.includes('cluade') || s.includes('anthropic')) {
      const accOffset = isAccount ? 10 : 0
      if (s.includes('pro') && tierMul === 0) return 200 + accOffset
      if (s.includes('max') || tierMul > 0) return 205 + tierMul + accOffset
      return 230
    }
    if (s.includes('gemini')) return isAccount ? 310 : 300
    if (s.includes('grok') || s.includes('xai') || String(p.provider || '').startsWith('X')) return isAccount ? 410 : 400
    return 500
  }

  function listCategoriesFromDb() {
    const rows = db.prepare('SELECT * FROM admall_categories WHERE is_show=1 ORDER BY sort DESC, cate_id DESC').all()
    const rawById = new Map(rows.map(r => [r.cate_id, r]))
    return rows
      .map(row => ({
        cateId: row.cate_id,
        name: resolveCategoryDisplayName(row, rawById),
        pid: row.pid,
        level: row.level,
        pic: isPlaceholderImage(row.pic) ? '' : row.pic,
        sort: row.sort,
        needBuyerInfo: row.need_buyer_info === 1,
        buyerInfoConfig: JSON.parse(row.buyer_info_config || '[]').sort((a, b) => (b.sort || 0) - (a.sort || 0)),
      }))
      .sort((a, b) => {
        if ((b.sort || 0) !== (a.sort || 0)) return (b.sort || 0) - (a.sort || 0)
        const ra = categorySortRank(a.name), rb = categorySortRank(b.name)
        if (ra !== rb) return ra - rb
        return a.cateId - b.cateId
      })
  }

  function getCategoryMap() {
    const rows = db.prepare('SELECT * FROM admall_categories').all()
    const rawById = new Map(rows.map(r => [r.cate_id, r]))
    return new Map(
      rows.map(r => [
        r.cate_id,
        {
          cateId: r.cate_id,
          pid: r.pid,
          name: resolveCategoryDisplayName(r, rawById),
          pic: isPlaceholderImage(r.pic) ? '' : r.pic,
          needBuyerInfo: r.need_buyer_info === 1,
          buyerInfoConfig: JSON.parse(r.buyer_info_config || '[]').sort((a, b) => (b.sort || 0) - (a.sort || 0)),
        },
      ])
    )
  }

  function allowedCategorySet(cateMap) {
    if (!config.rootCateId) return null
    const allowed = new Set([config.rootCateId])
    let added = true
    while (added) {
      added = false
      for (const [id, c] of cateMap.entries()) {
        if (!allowed.has(id) && c.pid && allowed.has(c.pid)) {
          allowed.add(id)
          added = true
        }
      }
    }
    return allowed
  }

  function rawProducts() {
    return db
      .prepare('SELECT data FROM products')
      .all()
      .map(r => JSON.parse(r.data))
      .sort((a, b) => {
        const oa = a.customDisplayOrder && Number.isFinite(a.displayOrder) ? Number(a.displayOrder) : null
        const ob = b.customDisplayOrder && Number.isFinite(b.displayOrder) ? Number(b.displayOrder) : null
        if (oa !== null || ob !== null) {
          if (oa === null) return 1
          if (ob === null) return -1
          if (oa !== ob) return oa - ob
        }
        if (!!a.active !== !!b.active) return a.active ? -1 : 1
        const ra = defaultProductRank(a), rb = defaultProductRank(b)
        if (ra !== rb) return ra - rb
        const pa = Math.min(...(a.packages || []).map(k => k.price ?? k.dealerPriceCents ?? Infinity))
        const pb = Math.min(...(b.packages || []).map(k => k.price ?? k.dealerPriceCents ?? Infinity))
        if (pa !== pb) return pa - pb
        return (a.upstreamProductId || 0) - (b.upstreamProductId || 0)
      })
  }

  function checkInversionAlerts() {
    maybeAutoReprice()
    const inverted = []
    for (const p of rawProducts()) {
      if (!p.active) continue
      for (const k of p.packages || []) {
        if ((k.price != null && k.price < k.dealerPriceCents) || (k.agentPrice != null && k.agentPrice < k.dealerPriceCents)) {
          inverted.push(`${p.name}(${k.name})`)
        }
      }
    }
    if (inverted.length) raiseAlert(db, 'admall:price_inverted', 'ADMALL_PRICE_INVERTED', inverted.slice(0, 3).join(', '), now())
    else resolveAlert(db, 'admall:price_inverted', now())
  }

  function mergeUpstreamProduct(detail, existing, cateMap, autoPriceForMock = false) {
    const cate = cateMap.get(detail.cate_id)
    const provider = existing?.provider || inferProvider(detail.store_name, cate?.name || '')
    const id = existing?.id || `p-${detail.product_id}`
    const oldPackages = new Map((existing?.packages || []).map(k => [k.skuKey, k]))

    const packages = Array.isArray(detail.sku)
      ? detail.sku.map(s => {
          const skuKey = s.sku_key || 'default'
          const prev = oldPackages.get(skuKey)
          const dealerCents = dealerToCnyCents(s.dealer_price)
          const suggestedRetailCents = dealerToCnyCents(s.price || s.dealer_price)

          let price = prev ? prev.price : null
          let agentPrice = prev ? prev.agentPrice : null

          if (!prev && autoPriceForMock) {
            price = Math.max(dealerCents + 500, suggestedRetailCents)
            agentPrice = Math.max(dealerCents + 200, Math.round((dealerCents + price) / 2))
          }

          return {
            id: prev?.id || `sku-${detail.product_id}-${s.value_id}`,
            valueId: s.value_id,
            skuKey,
            unique: s.unique || '',
            name: s.sku && s.sku !== '默认' ? s.sku : detail.store_name,
            image: s.image || detail.image || defaultLogo(provider),
            dealerPriceCents: dealerCents,
            upstreamPrice: s.price || s.dealer_price,
            upstreamDealerPrice: s.dealer_price,
            price,
            agentPrice,
            stock: Number(s.stock ?? 0),
            duration: prev?.duration || (/(\d+\s*个?月|月度|季度|年度|年卡|月卡)/.exec(s.sku || '')?.[0] || `按${detail.unit_name || '份'}交付`),
            region: prev?.region || '全球通用（以平台规则为准）',
            ...(prev?.externalShopUrl ? { externalShopUrl: prev.externalShopUrl } : {}),
            ...(Number.isSafeInteger(prev?.externalShopPrice) && prev.externalShopPrice > 0
              ? { externalShopPrice: prev.externalShopPrice }
              : {}),
          }
        })
      : (existing?.packages || [])

    const plainContent = sanitizeHtmlText(detail.content || detail.store_info || '')
    const prevDesc = existing?.description && existing.description !== '[object Object]' ? existing.description : ''
    const prevSub = existing?.subtitle && existing.subtitle !== '[object Object]' ? existing.subtitle : ''
    const firstSummaryLine = plainContent
      .split('\n')
      .map(l => l.trim())
      .find(l => l.length >= 4 && !/^(商品详情[:：]?|下单须知[:：]?|充值流程[:：]?)$/i.test(l)) || ''
    return {
      id,
      upstreamProductId: detail.product_id,
      cateId: detail.cate_id,
      category: cate?.name || existing?.category || 'AI 订阅',
      provider,
      name: existing?.customName || detail.store_name,
      upstreamName: detail.store_name,
      subtitle: detail.store_info || firstSummaryLine.slice(0, 90) || prevSub || '自动对接供货渠道，按单提交处理。',
      description: plainContent || prevDesc || '下单付款后自动提交供货商处理，进度在订单详情实时更新。',
      logo: existing?.logo || defaultLogo(provider, detail.image || cate?.pic),
      type: Number(detail.type ?? 1), // 0 = 实体商品需收货地址，非 0 = 虚拟商品
      unitName: detail.unit_name || '份',
      specType: Number(detail.spec_type ?? 0),
      specVersion: Number(detail.spec_version ?? 1),
      offerVersion: Number(detail.offer_version ?? 1),
      upstreamStatus: detail.status || 'on_sale',
      onceMinCount: Math.max(1, Number(detail.once_min_count || 1)),
      onceMaxCount: Number(detail.once_max_count || 0),
      payLimit: Number(detail.pay_limit || 0),
      refundSwitch: Number(detail.refund_switch ?? 0),
      attr: Array.isArray(detail.attr) ? detail.attr : [],
      active: existing ? existing.active : autoPriceForMock,
      listingOnly: existing ? !!existing.listingOnly : false,
      ...(existing?.customDisplayOrder && Number.isFinite(existing.displayOrder)
        ? { displayOrder: existing.displayOrder, customDisplayOrder: true }
        : {}),
      ...(existing?.externalShopUrl ? { externalShopUrl: existing.externalShopUrl } : {}),
      ...(Number.isSafeInteger(existing?.externalShopPrice) && existing.externalShopPrice > 0
        ? { externalShopPrice: existing.externalShopPrice }
        : {}),
      updatedAt: Number(detail.updated_at || Math.floor(now() / 1000)),
      salesPolicy: existing?.salesPolicy || {
        confirmed: autoPriceForMock,
        accountRequirements: cate?.needBuyerInfo ? '请准确填写目标充值账号或结算链接，切勿在任何字段填写登录密码。' : '数字兑换商品，无需提供账号密码。',
        warrantySummary: detail.refund_switch === 1 ? '支持异常核实后按平台规则申请售后退换。' : '数字直充/定制发码商品，充值成功后不支持无理由退换；如遇充值失败可全额退回。',
        deliverySla: '付款确认后系统立即向供货端派单，通常 1–15 分钟内完成交付。',
      },
      packages,
    }
  }

  async function refreshBalance() {
    const data = await admall.getBalance()
    const moneyStr = String(data?.now_money ?? '0.00')
    setSyncState('last_balance', moneyStr)
    setSyncState('last_balance_at', String(now()))
    resolveAlert(db, 'admall:auth', now())
    if (Number(moneyStr) < config.minBalanceAlert) {
      raiseAlert(db, 'admall:low_balance', 'ADMALL_LOW_BALANCE', moneyStr, now())
    } else {
      resolveAlert(db, 'admall:low_balance', now())
    }
    return { nowMoney: moneyStr, updatedAt: now() }
  }

  async function syncAll({ actor = null } = {}) {
    const startedSec = Math.floor(now() / 1000)
    try {
      const catList = []
      for (let catPage = 1; catPage <= 10; catPage++) {
        const catRes = await admall.listCategories({ page: catPage, limit: 50 })
        const batch = Array.isArray(catRes?.list) ? catRes.list : []
        catList.push(...batch)
        if (batch.length < 50) break
      }
      transaction(db, () => {
        const upCat = db.prepare(`
          INSERT INTO admall_categories(cate_id,cate_name,pid,level,pic,sort,is_show,need_buyer_info,buyer_info_config,updated_at,synced_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(cate_id) DO UPDATE SET
            cate_name=excluded.cate_name,pid=excluded.pid,level=excluded.level,pic=excluded.pic,
            sort=excluded.sort,is_show=excluded.is_show,need_buyer_info=excluded.need_buyer_info,
            buyer_info_config=excluded.buyer_info_config,updated_at=excluded.updated_at,synced_at=excluded.synced_at
        `)
        const iso = new Date(now()).toISOString()
        for (const c of catList) {
          upCat.run(
            Number(c.cate_id),
            String(c.cate_name || ''),
            Number(c.pid || 0),
            Number(c.level || 0),
            String(c.pic || ''),
            Number(c.sort || 0),
            Number(c.is_show ?? 1),
            Number(c.need_buyer_info ?? 0),
            JSON.stringify(Array.isArray(c.buyer_info_config) ? c.buyer_info_config : []),
            Number(c.updated_at || 0),
            iso
          )
        }
      })

      const cateMap = getCategoryMap()
      const allowedCates = allowedCategorySet(cateMap)
      const existingByUpstream = new Map(rawProducts().filter(p => p.upstreamProductId).map(p => [p.upstreamProductId, p]))
      const candidates = []

      for (let page = 1; page <= 25; page++) {
        const prodRes = await admall.listProducts({ page, limit: 50 })
        const list = Array.isArray(prodRes?.list) ? prodRes.list : []
        if (!list.length) break
        for (const item of list) {
          if (allowedCates && !allowedCates.has(Number(item.cate_id))) continue
          candidates.push(item)
        }
        if (list.length < 50) break
      }

      // Fetch product details with bounded concurrency (6) so 25–700 items sync in seconds without timeout
      const details = new Array(candidates.length)
      let cursor = 0
      async function worker() {
        while (cursor < candidates.length) {
          const idx = cursor++
          const item = candidates[idx]
          const existing = existingByUpstream.get(item.product_id)
          const needsDetail =
            !existing ||
            existing.specVersion !== item.spec_version ||
            existing.updatedAt !== item.updated_at ||
            !existing.packages?.length ||
            !existing.description ||
            existing.description === '[object Object]' ||
            existing.description.startsWith('下单付款后自动提交供货商处理')
          if (needsDetail) {
            try { details[idx] = await admall.getProductDetail(item.product_id) } catch { details[idx] = item }
          } else {
            details[idx] = item
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(6, Math.max(1, candidates.length)) }, () => worker()))

      let syncedCount = 0
      transaction(db, () => {
        const upProd = db.prepare(`
          INSERT INTO products(id,upstream_product_id,data) VALUES (?,?,?)
          ON CONFLICT(id) DO UPDATE SET upstream_product_id=excluded.upstream_product_id,data=excluded.data
        `)
        for (let i = 0; i < candidates.length; i++) {
          const item = candidates[i]
          const detail = details[i] || item
          const existing = existingByUpstream.get(item.product_id)
          const merged = mergeUpstreamProduct(detail, existing, cateMap, config.mode === 'mock')
          upProd.run(merged.id, merged.upstreamProductId, JSON.stringify(merged))
          syncedCount++
        }
      })

      setSyncState('changes_cursor', String(startedSec))
      setSyncState('last_full_sync', String(now()))
      setSyncState('last_error', '')
      resolveAlert(db, 'admall:auth', now())
      await refreshOffers().catch(() => {})
      checkInversionAlerts()
      await refreshBalance().catch(() => {})
      if (actor) audit?.(actor, 'admall.sync_all', 'catalog', `categories=${catList.length},products=${syncedCount}`)
      return { categories: catList.length, products: syncedCount }
    } catch (err) {
      setSyncState('last_error', err.message || '同步失败')
      if (err.code === 'ADMALL_AUTH_ERROR') raiseAlert(db, 'admall:auth', 'ADMALL_AUTH_FAILED', err.message, now())
      throw err
    }
  }

  async function syncChanges() {
    if (!config.enabled) return { updated: 0 }
    const since = Number(getSyncState('changes_cursor', '0'))
    const startedSec = Math.floor(now() / 1000)
    const cateMap = getCategoryMap()
    const allowedCates = allowedCategorySet(cateMap)
    let page = 1
    let updated = 0

    while (page <= 30) {
      const res = await admall.getProductChanges({ updated_since: since, page, limit: 50 })
      const list = Array.isArray(res?.list) ? res.list : []
      if (!list.length) break
      for (const ch of list) {
        if (allowedCates && ch.cate_id && !allowedCates.has(Number(ch.cate_id))) continue
        const row = db.prepare('SELECT data FROM products WHERE upstream_product_id=?').get(ch.product_id)
        const existing = row ? JSON.parse(row.data) : null
        if (ch.status === 'on_sale' && (!existing || ch.spec_version > (existing.specVersion || 0))) {
          try {
            const detail = await admall.getProductDetail(ch.product_id)
            if (allowedCates && !allowedCates.has(Number(detail.cate_id))) continue
            const merged = mergeUpstreamProduct(detail, existing, cateMap, config.mode === 'mock')
            db.prepare('INSERT INTO products(id,upstream_product_id,data) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data')
              .run(merged.id, merged.upstreamProductId, JSON.stringify(merged))
            updated++
            continue
          } catch { /* fall through to offer patch */ }
        }
        if (existing) {
          existing.upstreamStatus = ch.status
          existing.specVersion = ch.spec_version
          existing.offerVersion = ch.offer_version
          existing.updatedAt = ch.updated_at
          existing.onceMaxCount = ch.once_max_count
          existing.onceMinCount = Math.max(1, ch.once_min_count || 1)
          existing.refundSwitch = ch.refund_switch
          existing.payLimit = ch.pay_limit
          const offerSkus = new Map((ch.sku || []).map(s => [s.sku_key, s]))
          for (const k of existing.packages) {
            const os = offerSkus.get(k.skuKey)
            if (os) {
              k.dealerPriceCents = dealerToCnyCents(os.dealer_price)
              k.upstreamDealerPrice = os.dealer_price
              k.stock = Number(os.stock ?? 0)
            } else if (ch.status === 'deleted') {
              k.stock = 0
            }
          }
          db.prepare('UPDATE products SET data=? WHERE id=?').run(JSON.stringify(existing), existing.id)
          updated++
        }
      }
      if (list.length < 50) break
      page++
    }
    setSyncState('changes_cursor', String(startedSec))
    checkInversionAlerts()
    return { updated }
  }

  async function refreshOffers({ actor = null, productIds = null } = {}) {
    const all = rawProducts().filter(p => p.upstreamProductId)
    const ids = productIds?.length ? productIds : all.map(p => p.upstreamProductId)
    if (!ids.length) return { refreshed: 0 }
    let refreshed = 0
    for (let i = 0; i < ids.length; i += 100) {
      const chunk = ids.slice(i, i + 100)
      const res = await admall.getProductOffers(chunk)
      for (const item of res?.list || []) {
        const row = db.prepare('SELECT data FROM products WHERE upstream_product_id=?').get(item.product_id)
        if (!row) continue
        const p = JSON.parse(row.data)
        p.upstreamStatus = item.status
        if (item.status !== 'deleted') {
          p.specVersion = item.spec_version
          p.offerVersion = item.offer_version
          p.updatedAt = item.updated_at
          p.onceMaxCount = item.once_max_count
          p.onceMinCount = Math.max(1, item.once_min_count || 1)
          p.refundSwitch = item.refund_switch
          p.payLimit = item.pay_limit
          const skus = new Map((item.sku || []).map(s => [s.sku_key, s]))
          for (const k of p.packages) {
            const s = skus.get(k.skuKey)
            if (s) {
              k.dealerPriceCents = dealerToCnyCents(s.dealer_price)
              k.upstreamDealerPrice = s.dealer_price
              k.stock = Number(s.stock ?? 0)
            }
          }
        } else {
          for (const k of p.packages) k.stock = 0
        }
        db.prepare('UPDATE products SET data=? WHERE id=?').run(JSON.stringify(p), p.id)
        refreshed++
      }
    }
    setSyncState('last_offer_sync', String(now()))
    checkInversionAlerts()
    if (actor) audit?.(actor, 'admall.refresh_offers', 'catalog', `refreshed=${refreshed}`)
    return { refreshed }
  }

  function exposeProduct(p, user = null) {
    const cate = getCategoryMap().get(p.cateId)
    const isAgent = user?.role === 'agent' && user?.agent_status === 'approved'
    const upstreamLive = p.upstreamStatus === 'on_sale'
    const packages = (p.packages || []).map(k => {
      const inverted = (k.price != null && k.price < k.dealerPriceCents) || (k.agentPrice != null && k.agentPrice < k.dealerPriceCents)
      const effectivePrice = isAgent ? k.agentPrice : k.price
      const exposedStock = upstreamLive ? k.stock : 0
      const canBuy =
        p.active &&
        !p.listingOnly &&
        upstreamLive &&
        !inverted &&
        exposedStock >= (p.onceMinCount || 1) &&
        Number.isSafeInteger(effectivePrice) &&
        effectivePrice > 0

      return {
        id: k.id,
        valueId: k.valueId,
        skuKey: k.skuKey,
        name: k.name,
        image: k.image,
        price: effectivePrice ?? null,
        retailPrice: k.price ?? null,
        stock: exposedStock,
        duration: k.duration,
        region: k.region,
        available: canBuy,
        costInverted: inverted,
        ...(k.externalShopUrl ? { externalShopUrl: k.externalShopUrl } : {}),
        ...(Number.isSafeInteger(k.externalShopPrice) && k.externalShopPrice > 0
          ? { externalShopPrice: k.externalShopPrice }
          : {}),
      }
    })

    return {
      id: p.id,
      upstreamProductId: p.upstreamProductId,
      cateId: p.cateId,
      category: cate?.name || p.category,
      provider: p.provider,
      name: p.name,
      subtitle: p.subtitle,
      description: p.description,
      logo: p.logo,
      type: p.type,
      unitName: p.unitName,
      specType: p.specType,
      attr: p.attr || [],
      active: p.active,
      listingOnly: !!p.listingOnly,
      upstreamStatus: p.upstreamStatus,
      onceMinCount: p.onceMinCount || 1,
      onceMaxCount: p.onceMaxCount || 0,
      payLimit: p.payLimit || 0,
      refundSwitch: p.refundSwitch || 0,
      needBuyerInfo: !!cate?.needBuyerInfo,
      buyerInfoConfig: cate?.buyerInfoConfig || [],
      salesPolicy: p.salesPolicy,
      ...(p.externalShopUrl ? { externalShopUrl: p.externalShopUrl } : {}),
      ...(Number.isSafeInteger(p.externalShopPrice) && p.externalShopPrice > 0
        ? { externalShopPrice: p.externalShopPrice }
        : {}),
      packages,
    }
  }

  function adminOverview() {
    const prods = rawProducts()
    let invertedCount = 0
    for (const p of prods) {
      for (const k of p.packages || []) {
        if ((k.price != null && k.price < k.dealerPriceCents) || (k.agentPrice != null && k.agentPrice < k.dealerPriceCents)) invertedCount++
      }
    }
    return {
      mode: config.mode,
      enabled: config.enabled,
      canWrite: config.canWrite,
      spendingEnabled: config.spendingEnabled,
      spendingPaused: db.prepare("SELECT value FROM operational_settings WHERE key='spending_paused'").get()?.value === 'true',
      baseUrl: config.baseUrl,
      cnyMultiplier: config.cnyMultiplier,
      balance: getSyncState('last_balance', null),
      balanceUpdatedAt: Number(getSyncState('last_balance_at', '0')) || null,
      lastFullSyncAt: Number(getSyncState('last_full_sync', '0')) || null,
      lastOfferSyncAt: Number(getSyncState('last_offer_sync', '0')) || null,
      changesCursor: Number(getSyncState('changes_cursor', '0')) || 0,
      lastError: getSyncState('last_error', '') || null,
      categoryCount: db.prepare('SELECT COUNT(*) n FROM admall_categories').get().n,
      productCount: prods.length,
      invertedSkuCount: invertedCount,
    }
  }

  function updateAdminProduct(user, productId, body) {
    return transaction(db, () => {
      const row = db.prepare('SELECT data FROM products WHERE id=?').get(productId)
      if (!row) fail(404, '商品不存在')
      const p = JSON.parse(row.data)
      if (typeof body.active !== 'boolean' || typeof body.listingOnly !== 'boolean' || !Array.isArray(body.packages) || body.packages.length !== p.packages.length) {
        fail(400, '商品配置格式不正确')
      }
      if (typeof body.name === 'string' && body.name.trim()) {
        p.name = body.name.trim().slice(0, 120)
        p.customName = p.name
      }
      if (body.displayOrder === null || body.displayOrder === '') {
        delete p.displayOrder
        delete p.customDisplayOrder
      } else if (body.displayOrder !== undefined && (Number(body.displayOrder) !== p.upstreamProductId || p.customDisplayOrder)) {
        const ord = Number(body.displayOrder)
        if (!Number.isInteger(ord) || ord < -9999 || ord > 99999) fail(400, '排序权重须为 -9999 到 99999 的整数')
        p.displayOrder = ord
        p.customDisplayOrder = true
      }
      for (const k of p.packages) {
        const u = body.packages.find(x => x.id === k.id)
        if (!u) fail(400, '缺少规格项配置')
        for (const [val, label] of [[u.price, '零售价'], [u.agentPrice, '代理供货价']]) {
          if (val !== null && (!Number.isSafeInteger(val) || val < 1 || val > 100000000)) fail(400, `${label}须为有效人民币分，或留空待定`)
          if (val !== null && val < k.dealerPriceCents) fail(400, `${k.name} 的${label}不能低于上游经销成本 ¥${(k.dealerPriceCents / 100).toFixed(2)}`)
        }
        if (u.price !== null && u.agentPrice !== null && u.agentPrice > u.price) {
          fail(400, `${k.name} 的代理供货价不能高于零售价`)
        }
        k.price = u.price
        k.agentPrice = u.agentPrice
        if (typeof u.duration === 'string' && u.duration.trim()) k.duration = u.duration.trim().slice(0, 120)
        if (typeof u.region === 'string' && u.region.trim()) k.region = u.region.trim().slice(0, 120)
        if (u.externalShopUrl !== undefined) {
          const skuShopUrl = normalizeExternalShopUrl(u.externalShopUrl, `${k.name} 的 16688 链接`)
          if (skuShopUrl) k.externalShopUrl = skuShopUrl
          else delete k.externalShopUrl
        }
        if (u.externalShopPrice !== undefined) {
          const skuShopPrice = normalizeExternalShopPrice(u.externalShopPrice, `${k.name} 的 16688 同步售价`)
          if (skuShopPrice !== null) k.externalShopPrice = skuShopPrice
          else delete k.externalShopPrice
        }
      }
      if (body.externalShopUrl !== undefined) {
        const prodShopUrl = normalizeExternalShopUrl(body.externalShopUrl, '商品 16688 专属链接')
        if (prodShopUrl) p.externalShopUrl = prodShopUrl
        else delete p.externalShopUrl
      }
      if (body.externalShopPrice !== undefined) {
        const prodShopPrice = normalizeExternalShopPrice(body.externalShopPrice, '商品 16688 同步售价')
        if (prodShopPrice !== null) p.externalShopPrice = prodShopPrice
        else delete p.externalShopPrice
      }
      if (body.salesPolicy && typeof body.salesPolicy === 'object') {
        p.salesPolicy = {
          confirmed: !!body.salesPolicy.confirmed,
          accountRequirements: String(body.salesPolicy.accountRequirements || '').trim().slice(0, 600),
          warrantySummary: String(body.salesPolicy.warrantySummary || '').trim().slice(0, 600),
          deliverySla: String(body.salesPolicy.deliverySla || '').trim().slice(0, 300),
        }
      }
      p.active = body.active
      p.listingOnly = body.listingOnly
      db.prepare('UPDATE products SET data=? WHERE id=?').run(JSON.stringify(p), p.id)
      checkInversionAlerts()
      audit?.(user, 'product.update', p.id, JSON.stringify({ active: p.active, listingOnly: p.listingOnly }))
      return p
    })
  }

  // ---------------------------------------------------------------------------
  // Bulk pricing rule: retail/agent = max(cost × (1 + markup%), cost + min profit), rounded up.
  // ---------------------------------------------------------------------------
  const DEFAULT_RULE = {
    retailMarkupPercent: 20,
    retailMinProfitYuan: 5,
    agentMarkupPercent: 8,
    agentMinProfitYuan: 2,
    rounding: 'yuan',
    autoRepriceInverted: false,
  }

  function normalizePricingRule(input = {}) {
    const num = (v, label, min, max) => {
      const n = Number(v)
      if (!Number.isFinite(n) || n < min || n > max) fail(400, `${label}须在 ${min}–${max} 之间`)
      return Math.round(n * 100) / 100
    }
    const rule = {
      retailMarkupPercent: num(input.retailMarkupPercent ?? DEFAULT_RULE.retailMarkupPercent, '零售加价比例', 0, 500),
      retailMinProfitYuan: num(input.retailMinProfitYuan ?? DEFAULT_RULE.retailMinProfitYuan, '零售最低利润', 0, 100000),
      agentMarkupPercent: num(input.agentMarkupPercent ?? DEFAULT_RULE.agentMarkupPercent, '代理加价比例', 0, 500),
      agentMinProfitYuan: num(input.agentMinProfitYuan ?? DEFAULT_RULE.agentMinProfitYuan, '代理最低利润', 0, 100000),
      rounding: ['none', 'yuan', 'ninety'].includes(input.rounding) ? input.rounding : 'yuan',
      autoRepriceInverted: input.autoRepriceInverted === true,
    }
    if (rule.retailMarkupPercent === 0 && rule.retailMinProfitYuan === 0) fail(400, '零售加价比例与最低利润不能同时为 0')
    return rule
  }

  function getPricingRule() {
    const raw = db.prepare("SELECT value FROM operational_settings WHERE key='pricing_rule'").get()?.value
    if (!raw) return { ...DEFAULT_RULE, saved: false }
    try { return { ...DEFAULT_RULE, ...JSON.parse(raw), saved: true } } catch { return { ...DEFAULT_RULE, saved: false } }
  }

  function roundUpCents(cents, mode) {
    if (mode === 'yuan') return Math.ceil(cents / 100) * 100
    if (mode === 'ninety') {
      const base = Math.floor(cents / 100) * 100 + 90
      return base >= cents ? base : base + 100
    }
    return Math.ceil(cents)
  }

  function priceFor(costCents, markupPercent, minProfitYuan, rounding) {
    const byMarkup = costCents * (1 + markupPercent / 100)
    const byProfit = costCents + Math.round(minProfitYuan * 100)
    return roundUpCents(Math.max(byMarkup, byProfit), rounding)
  }

  function computeSkuPrices(costCents, rule) {
    const retail = priceFor(costCents, rule.retailMarkupPercent, rule.retailMinProfitYuan, rule.rounding)
    let agent = priceFor(costCents, rule.agentMarkupPercent, rule.agentMinProfitYuan, rule.rounding)
    if (agent > retail) agent = retail
    if (agent < costCents) agent = costCents
    return { retail, agent }
  }

  /**
   * scope: 'unpriced' fills only empty prices; 'inverted' reprices fields below cost; 'all' overwrites.
   */
  function applyPricingRule({ actor = null, rule: ruleInput, scope = 'unpriced', activate = false, categoryId = null, dryRun = false } = {}) {
    if (!['unpriced', 'inverted', 'all'].includes(scope)) fail(400, '应用范围不正确')
    const rule = normalizePricingRule(ruleInput)
    const changes = []
    const skipped = []
    const activated = []
    const cate = categoryId == null || categoryId === '' ? null : Number(categoryId)

    const run = () => {
      for (const p of rawProducts()) {
        if (cate != null && p.cateId !== cate) continue
        let touched = false
        for (const k of p.packages || []) {
          const cost = Number(k.dealerPriceCents)
          if (!Number.isSafeInteger(cost) || cost <= 0) {
            skipped.push({ productId: p.id, sku: k.name, reason: '缺少有效经销成本' })
            continue
          }
          const target = computeSkuPrices(cost, rule)
          let nextPrice = k.price
          let nextAgent = k.agentPrice
          if (scope === 'all') {
            nextPrice = target.retail
            nextAgent = target.agent
          } else if (scope === 'unpriced') {
            if (k.price == null) nextPrice = target.retail
            if (k.agentPrice == null) nextAgent = Math.min(target.agent, nextPrice ?? target.agent)
          } else {
            if (k.price != null && k.price < cost) nextPrice = target.retail
            if (k.agentPrice != null && k.agentPrice < cost) nextAgent = Math.min(target.agent, nextPrice ?? target.agent)
          }
          if (nextPrice != null && nextAgent != null && nextAgent > nextPrice) nextAgent = nextPrice
          if (nextPrice === k.price && nextAgent === k.agentPrice) continue
          changes.push({
            productId: p.id,
            productName: p.name,
            sku: k.name,
            costCents: cost,
            oldPrice: k.price ?? null,
            newPrice: nextPrice ?? null,
            oldAgentPrice: k.agentPrice ?? null,
            newAgentPrice: nextAgent ?? null,
          })
          if (!dryRun) {
            k.price = nextPrice ?? null
            k.agentPrice = nextAgent ?? null
            touched = true
          }
        }
        const fullyPriced = (p.packages || []).length > 0 && p.packages.every(k => Number.isSafeInteger(k.price) && k.price >= k.dealerPriceCents)
        const isTestItem = /测试/i.test(`${p.upstreamName || ''} ${p.name || ''}`)
        if (activate && fullyPriced && !p.active && p.upstreamStatus === 'on_sale' && !isTestItem) {
          activated.push({ productId: p.id, productName: p.name })
          if (!dryRun) {
            p.active = true
            p.listingOnly = false
            if (p.salesPolicy) p.salesPolicy.confirmed = true
            touched = true
          }
        }
        if (touched) db.prepare('UPDATE products SET data=? WHERE id=?').run(JSON.stringify(p), p.id)
      }
      if (!dryRun) {
        db.prepare("INSERT INTO operational_settings(key,value) VALUES ('pricing_rule',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
          .run(JSON.stringify(rule))
      }
    }

    if (dryRun) run()
    else transaction(db, run)

    if (!dryRun && actor) {
      audit?.(actor, 'pricing.apply', scope, JSON.stringify({ changed: changes.length, activated: activated.length, rule }))
    }
    return { rule, scope, dryRun, changed: changes.length, changes: changes.slice(0, 200), activated, skipped: skipped.slice(0, 50) }
  }

  let repricing = false
  function maybeAutoReprice() {
    if (repricing) return
    const rule = getPricingRule()
    if (!rule.saved || !rule.autoRepriceInverted) return
    repricing = true
    try {
      const res = applyPricingRule({ actor: { id: 'system' }, rule, scope: 'inverted' })
      if (res.changed) audit?.({ id: 'system' }, 'pricing.auto_reprice', 'inverted', `changed=${res.changed}`)
    } catch {
      // Never break sync because of pricing errors; inversion guard keeps blocking unsafe SKUs.
    } finally {
      repricing = false
    }
  }

  return {
    rawProducts,
    listCategoriesFromDb,
    getCategoryMap,
    exposeProduct,
    dealerToCnyCents,
    refreshBalance,
    syncAll,
    syncChanges,
    refreshOffers,
    adminOverview,
    updateAdminProduct,
    getPricingRule,
    applyPricingRule,
  }
}
