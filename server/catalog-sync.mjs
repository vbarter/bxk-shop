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

export function createCatalogSync(db, { admall, config, env = {}, agentProgramEnabled = true, audit, now = Date.now } = {}) {
  function isSyncSwitchEnabled() {
    const row = db.prepare("SELECT value FROM operational_settings WHERE key='upstream_sync_enabled'").get()
    if (row) return row.value === 'true'
    if (env.UPSTREAM_SYNC_ENABLED === 'true') return true
    if (env.UPSTREAM_SYNC_ENABLED === 'false') return false
    return config.mode === 'mock'
  }

  function setSyncSwitchEnabled(user, enabled) {
    const next = enabled === true
    db.prepare("INSERT INTO operational_settings(key,value) VALUES ('upstream_sync_enabled',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .run(next ? 'true' : 'false')
    audit?.(user, next ? 'operations.sync_enable' : 'operations.sync_disable', 'catalog', `enabled=${next}`)
    return { syncSwitchEnabled: next }
  }

  function assertSyncSwitchEnabled() {
    if (!isSyncSwitchEnabled()) {
      fail(409, '代理商品同步开关当前为关闭状态，请先在「供货与同步」顶部开启开关后再操作')
    }
  }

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

  function getCdkPoolMap() {
    const rows = db.prepare(`
      SELECT product_id, sku_key, status, COUNT(*) AS cnt
      FROM local_cdk_pool
      GROUP BY product_id, sku_key, status
    `).all()
    const map = new Map()
    for (const r of rows) {
      let entry = map.get(r.product_id)
      if (!entry) {
        entry = { bySku: new Map(), wildcard: { available: 0, used: 0 } }
        map.set(r.product_id, entry)
      }
      if (r.sku_key === '*') {
        if (r.status === 'available') entry.wildcard.available += r.cnt
        else if (r.status === 'used') entry.wildcard.used += r.cnt
      } else {
        let skuEntry = entry.bySku.get(r.sku_key)
        if (!skuEntry) {
          skuEntry = { available: 0, used: 0 }
          entry.bySku.set(r.sku_key, skuEntry)
        }
        if (r.status === 'available') skuEntry.available += r.cnt
        else if (r.status === 'used') skuEntry.used += r.cnt
      }
    }
    return map
  }

  function rawProducts() {
    const poolMap = getCdkPoolMap()
    return db
      .prepare('SELECT data FROM products')
      .all()
      .map(r => {
        const p = JSON.parse(r.data)
        p.source = p.source || 'synced'
        p.fulfillmentMode = p.fulfillmentMode || (p.source === 'manual' ? 'manual' : 'upstream')
        const pool = p.upstreamProductId ? poolMap.get(p.upstreamProductId) : null
        for (const k of p.packages || []) {
          const skuStat = pool?.bySku.get(k.skuKey)
          k.cdkPoolAvailable = (skuStat?.available || 0) + (pool?.wildcard.available || 0)
          k.cdkPoolUsed = skuStat?.used || 0
        }
        return p
      })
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
        if ((k.price != null && k.price < k.dealerPriceCents) || (agentProgramEnabled && k.agentPrice != null && k.agentPrice < k.dealerPriceCents)) {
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
    assertSyncSwitchEnabled()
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
    assertSyncSwitchEnabled()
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
      const existingByUpstream = new Map(rawProducts().filter(p => p.upstreamProductId && p.source !== 'manual').map(p => [p.upstreamProductId, p]))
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
    if (!config.enabled || !isSyncSwitchEnabled()) return { updated: 0 }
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
        if (existing?.source === 'manual') continue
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
    assertSyncSwitchEnabled()
    const all = rawProducts().filter(p => p.upstreamProductId && p.source !== 'manual')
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
    const isAgent = agentProgramEnabled && user?.role === 'agent' && user?.agent_status === 'approved'
    const upstreamLive = p.upstreamStatus === 'on_sale'
    const isManualCdk = p.source === 'manual' && p.fulfillmentMode === 'cdk'
    const needBuyerInfo = p.source === 'manual'
      ? !!(p.needBuyerInfo && Array.isArray(p.buyerInfoConfig) && p.buyerInfoConfig.length)
      : !!cate?.needBuyerInfo
    const buyerInfoConfig = p.source === 'manual' ? (p.buyerInfoConfig || []) : (cate?.buyerInfoConfig || [])
    const packages = (p.packages || []).map(k => {
      const inverted = (k.price != null && k.price < k.dealerPriceCents) || (agentProgramEnabled && k.agentPrice != null && k.agentPrice < k.dealerPriceCents)
      const effectivePrice = isAgent ? k.agentPrice : k.price
      const rawStock = isManualCdk ? (k.cdkPoolAvailable ?? 0) : k.stock
      const exposedStock = upstreamLive ? rawStock : 0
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
      source: p.source || 'synced',
      fulfillmentMode: p.fulfillmentMode || (p.source === 'manual' ? 'manual' : 'upstream'),
      upstreamProductId: p.upstreamProductId,
      cateId: p.cateId,
      category: cate?.name || p.category,
      provider: p.provider,
      name: p.name,
      ...(p.customName && (p.source === 'manual' || p.customName !== p.upstreamName) ? { customName: p.customName } : {}),
      subtitle: p.subtitle,
      description: p.description,
      logo: p.logo,
      type: p.type,
      unitName: p.unitName,
      specType: p.specType,
      attr: p.attr || [],
      active: p.active,
      listingOnly: !!p.listingOnly,
      ...(p.customDisplayOrder && Number.isFinite(p.displayOrder) ? { displayOrder: p.displayOrder } : {}),
      upstreamStatus: p.upstreamStatus,
      onceMinCount: p.onceMinCount || 1,
      onceMaxCount: p.onceMaxCount || 0,
      payLimit: p.payLimit || 0,
      refundSwitch: p.refundSwitch || 0,
      needBuyerInfo,
      buyerInfoConfig,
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
        if ((k.price != null && k.price < k.dealerPriceCents) || (agentProgramEnabled && k.agentPrice != null && k.agentPrice < k.dealerPriceCents)) invertedCount++
      }
    }
    return {
      mode: config.mode,
      enabled: config.enabled,
      syncSwitchEnabled: isSyncSwitchEnabled(),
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

  function ensureLocalCategory(rawName) {
    const clean = String(rawName || '').trim().slice(0, 60)
    if (!clean) fail(400, '请填写或选择商品分类')
    const existing = db.prepare('SELECT cate_id, cate_name FROM admall_categories WHERE LOWER(TRIM(cate_name)) = LOWER(?) LIMIT 1').get(clean)
    if (existing) return { cateId: existing.cate_id, name: existing.cate_name }
    const maxRow = db.prepare('SELECT MAX(cate_id) AS m FROM admall_categories').get()
    const nextId = Math.max(900000, Number(maxRow?.m || 0)) + 1
    db.prepare(`
      INSERT INTO admall_categories(cate_id,cate_name,pid,level,pic,sort,is_show,need_buyer_info,buyer_info_config,updated_at,synced_at)
      VALUES (?,?,0,0,'',10,1,0,'[]',?,?)
    `).run(nextId, clean, Math.floor(now() / 1000), new Date(now()).toISOString())
    return { cateId: nextId, name: clean }
  }

  function normalizeManualLogo(raw, provider) {
    const s = String(raw || '').trim()
    if (!s) return defaultLogo(provider)
    if (/^\/brands\/[a-z0-9._/-]+\.(svg|png|webp|jpg|jpeg)$/i.test(s) && !s.includes('..')) return s
    try {
      const u = new URL(s)
      if (u.protocol === 'https:' && !u.username && !u.password && u.hostname.includes('.')) return u.toString().slice(0, 500)
    } catch {}
    fail(400, '商品图标请选用内置品牌图标或填写完整 HTTPS 图片链接')
  }

  function normalizeBuyerInfoConfig(rawList) {
    if (!Array.isArray(rawList)) return []
    if (rawList.length > 10) fail(400, '充值资料字段最多配置 10 项')
    const usedKeys = new Set()
    const out = []
    for (let i = 0; i < rawList.length; i++) {
      const item = rawList[i]
      if (!item || typeof item !== 'object') continue
      const fieldName = String(item.field_name || item.label || '').trim().slice(0, 40)
      if (!fieldName) continue
      let fieldKey = String(item.field_key || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 32)
      if (!fieldKey || usedKeys.has(fieldKey)) fieldKey = `field_${i + 1}`
      while (usedKeys.has(fieldKey)) fieldKey = `${fieldKey}_${usedKeys.size + 1}`
      usedKeys.add(fieldKey)
      const rawType = String(item.field_type || 'text').trim().toLowerCase()
      const fieldType = ['text', 'email', 'number', 'link'].includes(rawType) ? rawType : 'text'
      out.push({
        field_key: fieldKey,
        field_name: fieldName,
        field_type: fieldType,
        required: item.required === false || Number(item.required) === 0 ? 0 : 1,
        placeholder: String(item.placeholder || '').trim().slice(0, 120),
        sort: rawList.length - i,
      })
    }
    return out
  }

  function normalizeManualPackages(rawPackages, numId, logo, existingPackages = []) {
    if (!Array.isArray(rawPackages) || !rawPackages.length || rawPackages.length > 30) {
      fail(400, '请至少配置 1 个商品规格（最多 30 个）')
    }
    const existingById = new Map(existingPackages.map(k => [k.id, k]))
    let maxValId = existingPackages.reduce((m, k) => Math.max(m, Number(k.valueId || 0)), numId * 100)
    const usedSkuKeys = new Set()
    const out = []

    for (let i = 0; i < rawPackages.length; i++) {
      const u = rawPackages[i]
      if (!u || typeof u !== 'object') fail(400, '规格项格式不正确')
      const name = String(u.name || '').trim().slice(0, 80)
      if (!name) fail(400, `第 ${i + 1} 个规格名称不能为空`)
      const prev = u.id ? existingById.get(String(u.id)) : null

      const rawCost = u.dealerPriceCents === null || u.dealerPriceCents === undefined || u.dealerPriceCents === '' ? 0 : Number(u.dealerPriceCents)
      if (!Number.isSafeInteger(rawCost) || rawCost < 0 || rawCost > 100000000) {
        fail(400, `${name} 的成本价须为不小于 0 的人民币分`)
      }
      const price = u.price === null || u.price === undefined || u.price === '' ? null : Number(u.price)
      const agentPrice = !agentProgramEnabled || u.agentPrice === null || u.agentPrice === undefined || u.agentPrice === '' ? null : Number(u.agentPrice)
      for (const [val, label] of [[price, '零售价'], [agentPrice, '代理供货价']]) {
        if (val !== null && (!Number.isSafeInteger(val) || val < 1 || val > 100000000)) {
          fail(400, `${name} 的${label}须为有效人民币分，或留空待定`)
        }
        if (val !== null && val < rawCost) {
          fail(400, `${name} 的${label}不能低于成本价 ¥${(rawCost / 100).toFixed(2)}`)
        }
      }
      if (price !== null && agentPrice !== null && agentPrice > price) {
        fail(400, `${name} 的代理供货价不能高于零售价`)
      }

      const rawStock = u.stock === null || u.stock === undefined || u.stock === '' ? 0 : Number(u.stock)
      if (!Number.isSafeInteger(rawStock) || rawStock < 0 || rawStock > 999999) {
        fail(400, `${name} 的库存须为 0–999999 的整数`)
      }

      const valueId = prev?.valueId || ++maxValId
      const id = prev?.id || `sku-${numId}-${valueId}`
      let skuKey = prev?.skuKey || (rawPackages.length === 1 && name === '默认规格' ? 'default' : `规格:${name}`)
      if (usedSkuKeys.has(skuKey)) skuKey = `规格:${name}#${i + 1}`
      usedSkuKeys.add(skuKey)

      const skuShopUrl = u.externalShopUrl !== undefined ? normalizeExternalShopUrl(u.externalShopUrl, `${name} 的 1688 链接`) : ''
      const skuShopPrice = u.externalShopPrice !== undefined ? normalizeExternalShopPrice(u.externalShopPrice, `${name} 的 1688 同步售价`) : null

      out.push({
        id,
        valueId,
        skuKey,
        name,
        image: prev?.image || logo,
        dealerPriceCents: rawCost,
        upstreamDealerPrice: (rawCost / 100).toFixed(2),
        price,
        agentPrice,
        stock: rawStock,
        duration: String(u.duration || '标准规格').trim().slice(0, 120) || '标准规格',
        region: String(u.region || '全球通用').trim().slice(0, 120) || '全球通用',
        ...(skuShopUrl ? { externalShopUrl: skuShopUrl } : {}),
        ...(skuShopPrice !== null ? { externalShopPrice: skuShopPrice } : {}),
      })
    }
    return out
  }

  function createManualProduct(user, body = {}) {
    return transaction(db, () => {
      const name = String(body.name || '').trim().slice(0, 120)
      if (!name) fail(400, '请填写商品名称')
      const cate = ensureLocalCategory(body.category || 'AI 订阅服务')
      const provider = String(body.provider || '').trim().slice(0, 60) || inferProvider(name, cate.name)
      const logo = normalizeManualLogo(body.logo, provider)
      const fulfillmentMode = body.fulfillmentMode === 'cdk' ? 'cdk' : 'manual'
      const subtitle = String(body.subtitle || '').trim().slice(0, 200)
      const description = String(body.description || '').trim().slice(0, 5000)
      const unitName = String(body.unitName || '份').trim().slice(0, 16) || '份'
      const onceMinCount = Number(body.onceMinCount ?? 1)
      const onceMaxCount = Number(body.onceMaxCount ?? 5)
      if (!Number.isInteger(onceMinCount) || onceMinCount < 1 || onceMinCount > 99) fail(400, '最低起购数量须为 1–99 的整数')
      if (!Number.isInteger(onceMaxCount) || onceMaxCount < 0 || onceMaxCount > 99) fail(400, '单次限购数量须为 0–99 的整数（0 表示不限）')
      if (onceMaxCount > 0 && onceMaxCount < onceMinCount) fail(400, '单次限购数量不能小于最低起购数量')

      const maxRow = db.prepare('SELECT MAX(upstream_product_id) AS m FROM products').get()
      const numId = Math.max(900000, Number(maxRow?.m || 0)) + 1
      const id = `m-${numId}`
      const packages = normalizeManualPackages(body.packages, numId, logo)
      const buyerInfoConfig = normalizeBuyerInfoConfig(body.buyerInfoConfig)
      const needBuyerInfo = body.needBuyerInfo === true && buyerInfoConfig.length > 0

      let displayOrder = undefined
      let customDisplayOrder = false
      if (body.displayOrder !== undefined && body.displayOrder !== null && body.displayOrder !== '') {
        const ord = Number(body.displayOrder)
        if (!Number.isInteger(ord) || ord < -9999 || ord > 99999) fail(400, '排序权重须为 -9999 到 99999 的整数')
        displayOrder = ord
        customDisplayOrder = true
      }

      const externalShopUrl = body.externalShopUrl !== undefined ? normalizeExternalShopUrl(body.externalShopUrl, '商品 1688 专属链接') : ''
      const externalShopPrice = body.externalShopPrice !== undefined ? normalizeExternalShopPrice(body.externalShopPrice, '商品 1688 同步售价') : null

      const policy = body.salesPolicy && typeof body.salesPolicy === 'object' ? body.salesPolicy : {}
      const product = {
        id,
        source: 'manual',
        fulfillmentMode,
        upstreamProductId: numId,
        cateId: cate.cateId,
        category: cate.name,
        provider,
        name,
        customName: name,
        subtitle: subtitle || (fulfillmentMode === 'cdk' ? '付款后自动发放兑换卡密，24 小时秒发。' : '正规渠道专人代充，支持订单页实时查看进度。'),
        description,
        logo,
        type: fulfillmentMode === 'cdk' ? 2 : 1,
        unitName,
        specType: packages.length > 1 ? 1 : 0,
        attr: packages.length > 1 ? [{ attr_name: '规格', attr_values: packages.map(k => k.name) }] : [],
        active: body.active !== false,
        listingOnly: body.listingOnly === true,
        upstreamStatus: 'on_sale',
        onceMinCount,
        onceMaxCount,
        payLimit: onceMaxCount > 0 ? 1 : 0,
        refundSwitch: body.refundSwitch === 0 ? 0 : 1,
        needBuyerInfo,
        buyerInfoConfig,
        ...(customDisplayOrder ? { displayOrder, customDisplayOrder: true } : {}),
        ...(externalShopUrl ? { externalShopUrl } : {}),
        ...(externalShopPrice !== null ? { externalShopPrice } : {}),
        salesPolicy: {
          confirmed: policy.confirmed !== false,
          accountRequirements: String(policy.accountRequirements || '').trim().slice(0, 600),
          warrantySummary: String(policy.warrantySummary || '交付失败全额原路退回。').trim().slice(0, 600),
          deliverySla: String(policy.deliverySla || (fulfillmentMode === 'cdk' ? '付款确认后自动秒发卡密。' : '付款确认后 1–15 分钟内人工处理。')).trim().slice(0, 300),
        },
        packages,
        createdAt: new Date(now()).toISOString(),
        updatedAt: Math.floor(now() / 1000),
      }

      db.prepare('INSERT INTO products(id,upstream_product_id,data) VALUES (?,?,?)').run(id, numId, JSON.stringify(product))
      checkInversionAlerts()
      audit?.(user, 'product.create', id, JSON.stringify({ name, category: cate.name, fulfillmentMode, skus: packages.length }))
      return rawProducts().find(x => x.id === id) || product
    })
  }

  function updateAdminProduct(user, productId, body) {
    return transaction(db, () => {
      const row = db.prepare('SELECT data FROM products WHERE id=?').get(productId)
      if (!row) fail(404, '商品不存在')
      const p = JSON.parse(row.data)
      const isManual = p.source === 'manual'

      if (typeof body.active !== 'boolean' || typeof body.listingOnly !== 'boolean' || !Array.isArray(body.packages)) {
        fail(400, '商品配置格式不正确')
      }
      if (!isManual && body.packages.length !== p.packages.length) {
        fail(400, '同步商品不支持增删规格，仅可调整定价与展示规则')
      }
      if (typeof body.name === 'string' && body.name.trim()) {
        const nextName = body.name.trim().slice(0, 120)
        p.name = nextName
        if (isManual || nextName !== p.upstreamName) {
          p.customName = nextName
        } else {
          delete p.customName
        }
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

      if (isManual) {
        if (typeof body.category === 'string' && body.category.trim()) {
          const cate = ensureLocalCategory(body.category)
          p.cateId = cate.cateId
          p.category = cate.name
        }
        if (typeof body.provider === 'string' && body.provider.trim()) {
          p.provider = body.provider.trim().slice(0, 60)
        }
        if (body.logo !== undefined) {
          p.logo = normalizeManualLogo(body.logo, p.provider || inferProvider(p.name, p.category))
        }
        if (typeof body.subtitle === 'string') p.subtitle = body.subtitle.trim().slice(0, 200)
        if (typeof body.description === 'string') p.description = body.description.trim().slice(0, 5000)
        if (typeof body.unitName === 'string' && body.unitName.trim()) p.unitName = body.unitName.trim().slice(0, 16)
        if (body.fulfillmentMode === 'cdk' || body.fulfillmentMode === 'manual') {
          p.fulfillmentMode = body.fulfillmentMode
          p.type = body.fulfillmentMode === 'cdk' ? 2 : 1
        }
        if (body.onceMinCount !== undefined) {
          const minC = Number(body.onceMinCount)
          if (!Number.isInteger(minC) || minC < 1 || minC > 99) fail(400, '最低起购数量须为 1–99 的整数')
          p.onceMinCount = minC
        }
        if (body.onceMaxCount !== undefined) {
          const maxC = Number(body.onceMaxCount)
          if (!Number.isInteger(maxC) || maxC < 0 || maxC > 99) fail(400, '单次限购数量须为 0–99 的整数')
          if (maxC > 0 && maxC < (p.onceMinCount || 1)) fail(400, '单次限购数量不能小于最低起购数量')
          p.onceMaxCount = maxC
          p.payLimit = maxC > 0 ? 1 : 0
        }
        if (body.buyerInfoConfig !== undefined || body.needBuyerInfo !== undefined) {
          const cfgList = body.buyerInfoConfig !== undefined ? normalizeBuyerInfoConfig(body.buyerInfoConfig) : (p.buyerInfoConfig || [])
          p.buyerInfoConfig = cfgList
          p.needBuyerInfo = (body.needBuyerInfo ?? p.needBuyerInfo) === true && cfgList.length > 0
        }
        p.packages = normalizeManualPackages(body.packages, p.upstreamProductId, p.logo, p.packages || [])
        p.specType = p.packages.length > 1 ? 1 : 0
        p.attr = p.packages.length > 1 ? [{ attr_name: '规格', attr_values: p.packages.map(k => k.name) }] : []
        p.updatedAt = Math.floor(now() / 1000)
      } else {
        for (const k of p.packages) {
          const u = body.packages.find(x => x.id === k.id)
          if (!u) fail(400, '缺少规格项配置')
          const nextAgentPrice = agentProgramEnabled ? (u.agentPrice ?? null) : null
          for (const [val, label] of [[u.price, '零售价'], [nextAgentPrice, '代理供货价']]) {
            if (val !== null && (!Number.isSafeInteger(val) || val < 1 || val > 100000000)) fail(400, `${label}须为有效人民币分，或留空待定`)
            if (val !== null && val < k.dealerPriceCents) fail(400, `${k.name} 的${label}不能低于上游经销成本 ¥${(k.dealerPriceCents / 100).toFixed(2)}`)
          }
          if (u.price !== null && nextAgentPrice !== null && nextAgentPrice > u.price) {
            fail(400, `${k.name} 的代理供货价不能高于零售价`)
          }
          k.price = u.price
          k.agentPrice = nextAgentPrice
          if (typeof u.duration === 'string' && u.duration.trim()) k.duration = u.duration.trim().slice(0, 120)
          if (typeof u.region === 'string' && u.region.trim()) k.region = u.region.trim().slice(0, 120)
          if (u.externalShopUrl !== undefined) {
            const skuShopUrl = normalizeExternalShopUrl(u.externalShopUrl, `${k.name} 的 1688 链接`)
            if (skuShopUrl) k.externalShopUrl = skuShopUrl
            else delete k.externalShopUrl
          }
          if (u.externalShopPrice !== undefined) {
            const skuShopPrice = normalizeExternalShopPrice(u.externalShopPrice, `${k.name} 的 1688 同步售价`)
            if (skuShopPrice !== null) k.externalShopPrice = skuShopPrice
            else delete k.externalShopPrice
          }
        }
      }

      if (body.externalShopUrl !== undefined) {
        const prodShopUrl = normalizeExternalShopUrl(body.externalShopUrl, '商品 1688 专属链接')
        if (prodShopUrl) p.externalShopUrl = prodShopUrl
        else delete p.externalShopUrl
      }
      if (body.externalShopPrice !== undefined) {
        const prodShopPrice = normalizeExternalShopPrice(body.externalShopPrice, '商品 1688 同步售价')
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
      return rawProducts().find(x => x.id === p.id) || p
    })
  }

  function deleteManualProduct(user, productId) {
    return transaction(db, () => {
      const row = db.prepare('SELECT id, upstream_product_id, data FROM products WHERE id=?').get(productId)
      if (!row) fail(404, '商品不存在')
      const p = JSON.parse(row.data)
      const isOfflineSeed = p.id === 'p-2001' && p.listingOnly === true && config.mode === 'disabled'
      if (p.source !== 'manual' && !isOfflineSeed) {
        fail(400, '仅支持删除自营发布商品（同步商品请改为隐藏下架）')
      }
      if (row.upstream_product_id) {
        db.prepare("DELETE FROM local_cdk_pool WHERE product_id=? AND status='available'").run(row.upstream_product_id)
      }
      db.prepare('DELETE FROM products WHERE id=?').run(productId)
      checkInversionAlerts()
      audit?.(user, 'product.delete', productId, p.name || '')
      return { ok: true, id: productId }
    })
  }

  function decrementManualStock(productId, packageId, qty) {
    const row = db.prepare('SELECT data FROM products WHERE id=?').get(productId)
    if (!row) return
    const p = JSON.parse(row.data)
    if (p.source !== 'manual' || p.fulfillmentMode !== 'manual') return
    const pkg = (p.packages || []).find(k => k.id === packageId)
    if (!pkg) return
    pkg.stock = Math.max(0, Number(pkg.stock || 0) - Number(qty || 1))
    db.prepare('UPDATE products SET data=? WHERE id=?').run(JSON.stringify(p), p.id)
  }

  function resolveProductForCdk(productIdOrNum) {
    const all = rawProducts()
    return all.find(p => p.id === String(productIdOrNum) || String(p.upstreamProductId) === String(productIdOrNum)) || null
  }

  function listCdkPool({ productId = '', skuKey = '', status = '', limit = 200 } = {}) {
    const lim = Math.min(500, Math.max(1, Number(limit) || 200))
    const allProds = rawProducts()
    const prodByNum = new Map(allProds.filter(p => p.upstreamProductId).map(p => [p.upstreamProductId, p]))
    let filterNumId = null
    if (productId) {
      const target = resolveProductForCdk(productId)
      if (!target || !target.upstreamProductId) return { items: [], summary: [] }
      filterNumId = target.upstreamProductId
    }
    const where = []
    const params = []
    if (filterNumId != null) { where.push('product_id=?'); params.push(filterNumId) }
    if (skuKey) { where.push('sku_key=?'); params.push(String(skuKey)) }
    if (status && ['available', 'used'].includes(status)) { where.push('status=?'); params.push(status) }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''
    const rows = db.prepare(`SELECT * FROM local_cdk_pool ${whereSql} ORDER BY CASE WHEN status='available' THEN 0 ELSE 1 END, id DESC LIMIT ?`).all(...params, lim)
    const items = rows.map(r => {
      const p = prodByNum.get(r.product_id)
      const pkg = p?.packages?.find(k => k.skuKey === r.sku_key)
      return {
        id: r.id,
        productId: p?.id || String(r.product_id),
        upstreamProductId: r.product_id,
        productName: p?.name || `#${r.product_id}`,
        skuKey: r.sku_key,
        skuName: r.sku_key === '*' ? '全部规格通用' : (pkg?.name || r.sku_key),
        code: r.code,
        status: r.status,
        orderId: r.order_id || null,
        note: r.note || '',
        createdAt: r.created_at,
        usedAt: r.used_at || null,
      }
    })
    const summaryRows = db.prepare(`
      SELECT product_id, sku_key,
        SUM(CASE WHEN status='available' THEN 1 ELSE 0 END) AS available,
        SUM(CASE WHEN status='used' THEN 1 ELSE 0 END) AS used
      FROM local_cdk_pool
      ${filterNumId != null ? 'WHERE product_id=?' : ''}
      GROUP BY product_id, sku_key
      ORDER BY product_id DESC, sku_key ASC
    `).all(...(filterNumId != null ? [filterNumId] : []))
    const summary = summaryRows.map(s => {
      const p = prodByNum.get(s.product_id)
      const pkg = p?.packages?.find(k => k.skuKey === s.sku_key)
      return {
        productId: p?.id || String(s.product_id),
        upstreamProductId: s.product_id,
        productName: p?.name || `#${s.product_id}`,
        skuKey: s.sku_key,
        skuName: s.sku_key === '*' ? '全部规格通用' : (pkg?.name || s.sku_key),
        available: Number(s.available || 0),
        used: Number(s.used || 0),
      }
    })
    return { items, summary }
  }

  function importCdkCodes(user, { productId, skuKey, codesText, note = '' } = {}) {
    const prod = resolveProductForCdk(productId)
    if (!prod || !prod.upstreamProductId) fail(404, '目标商品不存在')
    const cleanSku = String(skuKey || '').trim()
    if (cleanSku !== '*' && !(prod.packages || []).some(k => k.skuKey === cleanSku)) {
      fail(400, '请选择有效的商品规格')
    }
    const rawLines = String(codesText || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean)
    if (!rawLines.length) fail(400, '请粘贴至少一条卡密（每行一条）')
    if (rawLines.length > 2000) fail(400, '单次最多导入 2000 条卡密')
    for (const line of rawLines) {
      if (line.length > 500) fail(400, '单条卡密长度不能超过 500 字符')
    }
    const cleanNote = String(note || '').trim().slice(0, 120)
    const iso = new Date(now()).toISOString()
    let imported = 0
    let duplicates = 0
    transaction(db, () => {
      const stmt = db.prepare(`
        INSERT OR IGNORE INTO local_cdk_pool(product_id, sku_key, code, status, note, created_at)
        VALUES (?, ?, ?, 'available', ?, ?)
      `)
      for (const code of rawLines) {
        const res = stmt.run(prod.upstreamProductId, cleanSku, code, cleanNote, iso)
        if (res.changes === 1) imported++
        else duplicates++
      }
    })
    const totalAvailable = db.prepare("SELECT COUNT(*) n FROM local_cdk_pool WHERE product_id=? AND status='available' AND (sku_key=? OR sku_key='*')")
      .get(prod.upstreamProductId, cleanSku).n
    audit?.(user, 'cdk.import', prod.id, JSON.stringify({ skuKey: cleanSku, imported, duplicates }))
    return { imported, duplicates, totalAvailable }
  }

  function deleteCdkCode(user, cdkId) {
    const idNum = Number(cdkId)
    if (!Number.isInteger(idNum) || idNum <= 0) fail(400, '卡密编号无效')
    const existing = db.prepare('SELECT id, product_id, sku_key, status FROM local_cdk_pool WHERE id=?').get(idNum)
    if (!existing) fail(404, '卡密不存在')
    if (existing.status !== 'available') fail(409, '已发放的卡密不能删除')
    db.prepare("DELETE FROM local_cdk_pool WHERE id=? AND status='available'").run(idNum)
    audit?.(user, 'cdk.delete', String(idNum), `${existing.product_id}/${existing.sku_key}`)
    return { ok: true, id: idNum }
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
          if (!agentProgramEnabled) {
            nextAgent = null
          } else if (nextPrice != null && nextAgent != null && nextAgent > nextPrice) {
            nextAgent = nextPrice
          }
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
    isSyncSwitchEnabled,
    setSyncSwitchEnabled,
    refreshBalance,
    syncAll,
    syncChanges,
    refreshOffers,
    adminOverview,
    createManualProduct,
    updateAdminProduct,
    deleteManualProduct,
    decrementManualStock,
    listCdkPool,
    importCdkCodes,
    deleteCdkCode,
    getPricingRule,
    applyPricingRule,
  }
}
