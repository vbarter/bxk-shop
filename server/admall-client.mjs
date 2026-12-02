import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

export class AdmallError extends Error {
  constructor(message, { status = 502, code = 'ADMALL_ERROR', uncertain = false, upstreamStatus = null } = {}) {
    super(message)
    this.name = 'AdmallError'
    this.status = status
    this.code = code
    this.uncertain = uncertain
    this.upstreamStatus = upstreamStatus
  }
}

export function formatPhpYmdHis(unixSeconds, tzOffsetHours = 8) {
  const shiftedMs = (Number(unixSeconds) + Number(tzOffsetHours) * 3600) * 1000
  const d = new Date(shiftedMs)
  const pad = n => String(n).padStart(2, '0')
  return (
    String(d.getUTCFullYear()) +
    pad(d.getUTCMonth() + 1) +
    pad(d.getUTCDate()) +
    pad(d.getUTCHours()) +
    pad(d.getUTCMinutes()) +
    pad(d.getUTCSeconds())
  )
}

export function encodeAdmallPolicy({ accessKey, expiration, unique, tzOffsetHours = 8 }) {
  const policy = {
    access_key: String(accessKey),
    conditions: `${accessKey}/platform/openapi`,
    expiration: formatPhpYmdHis(expiration, tzOffsetHours),
    unique: String(unique),
  }
  // PHP json_encode escapes '/' as '\/' by default and ksort orders keys alphabetically.
  return JSON.stringify(policy).replace(/\//g, '\\/')
}

export function signAdmallRequest({ accessKey, secretKey, expiration, unique, tzOffsetHours = 8 }) {
  const json = encodeAdmallPolicy({ accessKey, expiration, unique, tzOffsetHours })
  const b64 = Buffer.from(json, 'utf8').toString('base64')
  return createHmac('sha256', String(secretKey)).update(b64).digest('hex')
}

export function verifyAdmallSignature({ accessKey, secretKey, expiration, unique, signature, tzOffsetHours = 8, nowSec = Math.floor(Date.now() / 1000) }) {
  const exp = Number(expiration)
  if (!accessKey || !secretKey || !unique || !Number.isInteger(exp) || typeof signature !== 'string' || !/^[a-f0-9]{64}$/i.test(signature)) {
    return { ok: false, reason: '验证失败,请完善参数' }
  }
  if (Math.abs(nowSec - exp) > 300) {
    return { ok: false, reason: '签名已过期' }
  }
  const expected = signAdmallRequest({ accessKey, secretKey, expiration: exp, unique, tzOffsetHours })
  const a = Buffer.from(expected, 'hex')
  const b = Buffer.from(signature.toLowerCase(), 'hex')
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, reason: '签名验证失败' }
  }
  return { ok: true }
}

export function admallConfig(env = {}) {
  const mode = (env.ADMALL_MODE || 'disabled').trim()
  if (!['disabled', 'mock', 'readonly', 'live'].includes(mode)) {
    throw new Error('ADMALL_MODE must be disabled, mock, readonly, or live')
  }
  const baseUrl = (env.ADMALL_BASE_URL || (mode === 'mock' ? 'https://supplier.invalid' : '')).trim().replace(/\/+$/, '')
  const accessKey = (env.ADMALL_ACCESS_KEY || '').trim()
  const secretKey = (env.ADMALL_SECRET_KEY || '').trim()
  const tzOffsetHours = Number(env.ADMALL_SIGN_TZ_OFFSET ?? 8)
  const cnyMultiplier = Number(env.ADMALL_CNY_MULTIPLIER ?? 1)
  const minBalanceAlert = Number(env.ADMALL_MIN_BALANCE_ALERT ?? 50)
  const spendingEnabled = env.ADMALL_SPENDING_ENABLED === 'true'
  const rawRootCate = (env.ADMALL_ROOT_CATE_ID || '').trim()
  const rootCateId = rawRootCate ? Number(rawRootCate) : null
  if (rootCateId !== null && (!Number.isInteger(rootCateId) || rootCateId <= 0)) {
    throw new Error('ADMALL_ROOT_CATE_ID must be a positive integer when set')
  }

  if (!Number.isFinite(tzOffsetHours) || tzOffsetHours < -12 || tzOffsetHours > 14) {
    throw new Error('ADMALL_SIGN_TZ_OFFSET must be between -12 and 14')
  }
  if (!Number.isFinite(cnyMultiplier) || cnyMultiplier <= 0 || cnyMultiplier > 100) {
    throw new Error('ADMALL_CNY_MULTIPLIER must be between 0 and 100')
  }
  if (!Number.isFinite(minBalanceAlert) || minBalanceAlert < 0) {
    throw new Error('ADMALL_MIN_BALANCE_ALERT must be non-negative')
  }
  if (['readonly', 'live'].includes(mode)) {
    let parsed
    try { parsed = new URL(baseUrl) } catch { throw new Error('ADMALL_BASE_URL must be a valid URL') }
    if (parsed.protocol !== 'https:' && parsed.hostname !== '127.0.0.1') {
      throw new Error('ADMALL_BASE_URL must use HTTPS')
    }
    if (!accessKey || !secretKey) {
      throw new Error(`ADMALL_MODE=${mode} requires ADMALL_ACCESS_KEY and ADMALL_SECRET_KEY`)
    }
  }
  return {
    mode,
    enabled: mode !== 'disabled',
    canWrite: mode === 'mock' || (mode === 'live' && spendingEnabled),
    spendingEnabled,
    baseUrl,
    accessKey: mode === 'mock' ? (accessKey || 'mock_dealer_ak') : accessKey,
    secretKey: mode === 'mock' ? (secretKey || 'mock_dealer_sk') : secretKey,
    tzOffsetHours,
    cnyMultiplier,
    minBalanceAlert,
    rootCateId,
  }
}

export function createAdmallClient(config, { fetchImpl = fetch, now = Date.now, mockTransport = null } = {}) {
  function assertReadable() {
    if (config.mode === 'disabled') {
      throw new AdmallError('供货渠道当前未启用', { status: 503, code: 'ADMALL_DISABLED', uncertain: false })
    }
  }

  function assertWritable() {
    assertReadable()
    if (config.mode === 'readonly') {
      throw new AdmallError('供货渠道当前为只读模式，禁止发起下单扣款', { status: 403, code: 'ADMALL_READONLY', uncertain: false })
    }
    if (config.mode === 'live' && !config.spendingEnabled) {
      throw new AdmallError('生产环境尚未开启供货支出开关 (ADMALL_SPENDING_ENABLED)', { status: 403, code: 'ADMALL_SPENDING_DISABLED', uncertain: false })
    }
  }

  function signedUrl(path, query = {}) {
    const expiration = Math.floor(now() / 1000)
    const unique = randomBytes(10).toString('hex')
    const signature = signAdmallRequest({
      accessKey: config.accessKey,
      secretKey: config.secretKey,
      expiration,
      unique,
      tzOffsetHours: config.tzOffsetHours,
    })
    const url = new URL(config.baseUrl + path)
    url.searchParams.set('access_key', config.accessKey)
    url.searchParams.set('unique', unique)
    url.searchParams.set('expiration', String(expiration))
    url.searchParams.set('signature', signature)
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') {
        url.searchParams.set(k, String(v))
      }
    }
    return url
  }

  async function call(method, path, { query = {}, body = undefined, timeoutMs = 12000 } = {}) {
    if (method === 'POST') assertWritable()
    else assertReadable()

    const url = signedUrl(path, query)

    if (config.mode === 'mock') {
      if (!mockTransport) throw new AdmallError('本地仿真供货端未初始化', { status: 500, code: 'ADMALL_MOCK_MISSING' })
      return mockTransport(method, url, body)
    }

    let response
    try {
      response = await fetchImpl(url.toString(), {
        method,
        headers: {
          Accept: 'application/json',
          ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
        },
        body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (err) {
      throw new AdmallError('连接供货网关超时或网络中断', {
        status: 503,
        code: 'ADMALL_NETWORK_UNCERTAIN',
        uncertain: true,
      })
    }

    let rawText = ''
    try {
      rawText = await response.text()
    } catch {
      throw new AdmallError('读取供货网关响应中断', { status: 503, code: 'ADMALL_NETWORK_UNCERTAIN', uncertain: true })
    }

    if (response.status >= 500 || response.status === 429) {
      throw new AdmallError(`供货网关繁忙 (HTTP ${response.status})`, {
        status: 503,
        code: response.status === 429 ? 'ADMALL_RATE_LIMITED' : 'ADMALL_UPSTREAM_5XX',
        uncertain: true,
      })
    }

    let payload
    try {
      payload = JSON.parse(rawText)
    } catch {
      throw new AdmallError(
        rawText.trim().startsWith('<')
          ? '供货网关返回了网页而非 JSON，请核对 ADMALL_BASE_URL 是否指向正确的后端 API 域名'
          : '供货网关响应格式异常',
        { status: 502, code: 'ADMALL_NON_JSON_RESPONSE', uncertain: method === 'POST' }
      )
    }

    if (payload?.status === 200) {
      return payload.data
    }
    if (payload?.status === 40000) {
      throw new AdmallError(payload.message || '供货网关鉴权失败', {
        status: 403,
        code: 'ADMALL_AUTH_ERROR',
        uncertain: false,
        upstreamStatus: 40000,
      })
    }
    throw new AdmallError(payload?.message || '供货业务请求未通过', {
      status: 400,
      code: 'ADMALL_BUSINESS_ERROR',
      uncertain: false,
      upstreamStatus: payload?.status ?? null,
    })
  }

  return {
    config,
    getBalance: () => call('GET', '/openapi/dealer/account/now_money'),
    listCategories: (params = {}) => call('GET', '/openapi/dealer/category/lst', { query: params }),
    listProducts: (params = {}) => call('GET', '/openapi/dealer/product/lst', { query: params }),
    getProductDetail: id => {
      const pid = Number(id)
      if (!Number.isInteger(pid) || pid <= 0) throw new AdmallError('商品 ID 须为正整数', { status: 400, code: 'INVALID_PRODUCT_ID' })
      return call('GET', `/openapi/dealer/product/detail/${pid}`)
    },
    getProductOffers: productIds => {
      const ids = [...new Set((Array.isArray(productIds) ? productIds : [productIds]).map(Number).filter(n => Number.isInteger(n) && n > 0))]
      if (!ids.length || ids.length > 100) throw new AdmallError('拉价商品 ID 数量须为 1–100 个正整数', { status: 400, code: 'INVALID_OFFER_IDS' })
      return call('GET', '/openapi/dealer/product/offer', { query: { product_ids: ids.join(',') } })
    },
    getProductChanges: ({ updated_since = 0, page = 1, limit = 50 } = {}) =>
      call('GET', '/openapi/dealer/product/changes', { query: { updated_since, page, limit } }),
    getOrderStatuses: outOrderSns => {
      const sns = [...new Set((Array.isArray(outOrderSns) ? outOrderSns : [outOrderSns]).map(s => String(s || '').trim()).filter(Boolean))]
      if (!sns.length || sns.length > 20 || sns.some(s => s.length > 64)) {
        throw new AdmallError('单次查询订单标记须为 1–20 个且长度不超过 64', { status: 400, code: 'INVALID_ORDER_SNS' })
      }
      return call('GET', '/openapi/dealer/order/status', { query: { out_order_sns: sns.join(',') } })
    },
    createOrder: body => call('POST', '/openapi/dealer/order/create', { body, timeoutMs: 20000 }),
  }
}
