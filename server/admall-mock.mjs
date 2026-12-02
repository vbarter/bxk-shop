import { AdmallError, verifyAdmallSignature } from './admall-client.mjs'

const INITIAL_CATEGORIES = [
  {
    cate_id: 101,
    cate_name: 'ChatGPT 会员代充',
    pid: 0,
    level: 0,
    pic: '/brands/openai.svg',
    sort: 100,
    is_show: 1,
    need_buyer_info: 1,
    buyer_info_config: [
      {
        field_key: 'bi_openai_email',
        field_name: 'OpenAI 账号邮箱',
        field_type: 'email',
        required: 1,
        placeholder: '请输入需要充值的 ChatGPT 登录邮箱（勿填密码）',
        sort: 20,
      },
      {
        field_key: 'bi_checkout_link',
        field_name: '充值结算链接 / 标识',
        field_type: 'link',
        required: 1,
        placeholder: 'https://pay.openai.com/... 或官方订阅结算链接',
        sort: 10,
      },
    ],
    updated_at: 1761800000,
  },
  {
    cate_id: 102,
    cate_name: 'Claude 订阅代充',
    pid: 0,
    level: 0,
    pic: '/brands/claude.svg',
    sort: 90,
    is_show: 1,
    need_buyer_info: 1,
    buyer_info_config: [
      {
        field_key: 'bi_claude_email',
        field_name: 'Claude 账号邮箱',
        field_type: 'email',
        required: 1,
        placeholder: '请输入目标 Claude 账户邮箱',
        sort: 10,
      },
    ],
    updated_at: 1761800000,
  },
  {
    cate_id: 103,
    cate_name: 'X / Grok 与创作工具',
    pid: 0,
    level: 0,
    pic: '/brands/x.svg',
    sort: 80,
    is_show: 1,
    need_buyer_info: 1,
    buyer_info_config: [
      {
        field_key: 'bi_handle',
        field_name: '平台账号 / 用户名',
        field_type: 'text',
        required: 1,
        placeholder: '例如 @username 或绑定邮箱',
        sort: 10,
      },
    ],
    updated_at: 1761800000,
  },
  {
    cate_id: 104,
    cate_name: 'AI 官方礼品卡 / 兑换码',
    pid: 0,
    level: 0,
    pic: '/brands/creative-cloud.svg',
    sort: 70,
    is_show: 1,
    need_buyer_info: 0,
    buyer_info_config: [],
    updated_at: 1761800000,
  },
]

const INITIAL_PRODUCTS = [
  {
    product_id: 2001,
    mer_id: 12,
    store_name: 'ChatGPT Plus / Pro 官方会员直充',
    store_info: '官方正规渠道代付开通，无需提供账号密码，提交结算链接快速到账。',
    keyword: 'ChatGPT,OpenAI,Plus,Pro,GPT-5',
    type: 1, // 1 = 虚拟代充商品（无需收货地址）
    product_type: 0,
    image: '/brands/openai.svg',
    slider_image: '',
    cate_id: 101,
    unit_name: '份',
    spec_type: 1,
    spec_version: 1,
    offer_version: 1,
    updated_at: 1761800100,
    status: 'on_sale',
    once_max_count: 5,
    once_min_count: 1,
    refund_switch: 1,
    pay_limit: 1,
    content: '<p>支持未订阅或已到期的 OpenAI 个人账号开通。下单后系统自动推送至供货商处理，处理结果实时回传至订单详情。</p>',
    attr: [
      { attr_name: '订阅档位', attr_values: ['Plus 月度会员', 'Pro 5X 算力月卡', 'Pro 20X 旗舰月卡'] },
    ],
    sku: [
      {
        value_id: 9001,
        sku_key: '订阅档位:Plus 月度会员',
        unique: 'gpt_plus_1m',
        sku: 'Plus 月度会员',
        image: '/brands/openai.svg',
        price: '145.00',
        dealer_price: '96.00',
        ot_price: '158.00',
        stock: 80,
      },
      {
        value_id: 9002,
        sku_key: '订阅档位:Pro 5X 算力月卡',
        unique: 'gpt_pro5x_1m',
        sku: 'Pro 5X 算力月卡',
        image: '/brands/openai.svg',
        price: '699.00',
        dealer_price: '540.00',
        ot_price: '750.00',
        stock: 30,
      },
      {
        value_id: 9003,
        sku_key: '订阅档位:Pro 20X 旗舰月卡',
        unique: 'gpt_pro20x_1m',
        sku: 'Pro 20X 旗舰月卡',
        image: '/brands/openai.svg',
        price: '1450.00',
        dealer_price: '1260.00',
        ot_price: '1499.00',
        stock: 15,
      },
    ],
  },
  {
    product_id: 2002,
    mer_id: 15,
    store_name: 'Claude Pro / Max 官方订阅代充',
    store_info: 'Anthropic Claude 个人专业版与高阶额度订阅，稳定开发与写作主力。',
    keyword: 'Claude,Anthropic,Pro,Max,Sonnet,Opus',
    type: 1,
    product_type: 0,
    image: '/brands/claude.svg',
    slider_image: '',
    cate_id: 102,
    unit_name: '份',
    spec_type: 1,
    spec_version: 1,
    offer_version: 1,
    updated_at: 1761800200,
    status: 'on_sale',
    once_max_count: 3,
    once_min_count: 1,
    refund_switch: 1,
    pay_limit: 1,
    content: '<p>支持正常状态的 Claude 个人账号代充升级，全程零密码接触。</p>',
    attr: [
      { attr_name: '套餐类型', attr_values: ['Claude Pro 1个月', 'Claude Max 5X 1个月'] },
    ],
    sku: [
      {
        value_id: 9101,
        sku_key: '套餐类型:Claude Pro 1个月',
        unique: 'claude_pro_1m',
        sku: 'Claude Pro 1个月',
        image: '/brands/claude.svg',
        price: '148.00',
        dealer_price: '108.00',
        ot_price: '165.00',
        stock: 50,
      },
      {
        value_id: 9102,
        sku_key: '套餐类型:Claude Max 5X 1个月',
        unique: 'claude_max5x_1m',
        sku: 'Claude Max 5X 1个月',
        image: '/brands/claude.svg',
        price: '720.00',
        dealer_price: '610.00',
        ot_price: '760.00',
        stock: 20,
      },
    ],
  },
  {
    product_id: 2003,
    mer_id: 18,
    store_name: 'X Premium / SuperGrok 联合订阅',
    store_info: '解锁 X 蓝标认证权益与 Grok 高级推理模型额度。',
    keyword: 'X,Twitter,Grok,SuperGrok,Premium',
    type: 1,
    product_type: 0,
    image: '/brands/x.svg',
    slider_image: '',
    cate_id: 103,
    unit_name: '份',
    spec_type: 1,
    spec_version: 1,
    offer_version: 1,
    updated_at: 1761800300,
    status: 'on_sale',
    once_max_count: 5,
    once_min_count: 1,
    refund_switch: 0,
    pay_limit: 0,
    content: '<p>请准确填写 X 用户名（@handle），直充完成后可在账号设置内查看订阅有效期。</p>',
    attr: [
      { attr_name: '周期', attr_values: ['Premium 3个月', 'Premium 12个月'] },
    ],
    sku: [
      {
        value_id: 9201,
        sku_key: '周期:Premium 3个月',
        unique: 'x_prem_3m',
        sku: 'Premium 3个月',
        image: '/brands/x.svg',
        price: '89.00',
        dealer_price: '58.00',
        ot_price: '99.00',
        stock: 60,
      },
      {
        value_id: 9202,
        sku_key: '周期:Premium 12个月',
        unique: 'x_prem_12m',
        sku: 'Premium 12个月',
        image: '/brands/x.svg',
        price: '299.00',
        dealer_price: '215.00',
        ot_price: '339.00',
        stock: 40,
      },
    ],
  },
  {
    product_id: 2004,
    mer_id: 20,
    store_name: 'Universal AI API 算力兑换卡（自动发码）',
    store_info: '免填账号信息，下单后自动在订单备注与核销码栏发放充值兑换码。',
    keyword: 'API,兑换码,GiftCard,CDK',
    type: 1,
    product_type: 0,
    image: '/brands/creative-cloud.svg',
    slider_image: '',
    cate_id: 104,
    unit_name: '张',
    spec_type: 0,
    spec_version: 1,
    offer_version: 1,
    updated_at: 1761800400,
    status: 'on_sale',
    once_max_count: 10,
    once_min_count: 1,
    refund_switch: 0,
    pay_limit: 0,
    content: '<p>标准单规格自动发码数字商品，付款后自动返回核销兑换凭证。</p>',
    attr: [],
    sku: [
      {
        value_id: 9301,
        sku_key: 'default',
        unique: 'ai_card_20',
        sku: '默认',
        image: '/brands/creative-cloud.svg',
        price: '148.00',
        dealer_price: '112.00',
        ot_price: '155.00',
        stock: 100,
      },
    ],
  },
]

function minDealerPrice(skus) {
  if (!skus.length) return '0.00'
  const min = Math.min(...skus.map(s => Number(s.dealer_price)))
  return min.toFixed(2)
}

function totalStock(skus) {
  return skus.reduce((sum, s) => sum + Number(s.stock || 0), 0)
}

export function createAdmallMock({ accessKey = 'mock_dealer_ak', secretKey = 'mock_dealer_sk', tzOffsetHours = 8, initialBalance = 5000.0, now = Date.now, autoShipAfterPolls = 1 } = {}) {
  let balanceCents = Math.round(initialBalance * 100)
  const categories = structuredClone(INITIAL_CATEGORIES)
  const products = new Map(structuredClone(INITIAL_PRODUCTS).map(p => [p.product_id, p]))
  const orders = new Map() // out_order_sn -> { out_order_sn, group_order_id, group_order_sn, pay_price, paid, polls, subOrders }
  let seq = 88000

  function businessFail(message) {
    throw new AdmallError(message, { status: 400, code: 'ADMALL_BUSINESS_ERROR', uncertain: false, upstreamStatus: 400 })
  }

  function authFail(message) {
    throw new AdmallError(message, { status: 403, code: 'ADMALL_AUTH_ERROR', uncertain: false, upstreamStatus: 40000 })
  }

  function checkAuth(url) {
    const q = url.searchParams
    const check = verifyAdmallSignature({
      accessKey: q.get('access_key') || '',
      secretKey,
      expiration: Number(q.get('expiration')),
      unique: q.get('unique') || '',
      signature: q.get('signature') || '',
      tzOffsetHours,
      nowSec: Math.floor(now() / 1000),
    })
    if (q.get('access_key') !== accessKey || !check.ok) {
      authFail(check.reason || '验证失败,请完善参数')
    }
  }

  function formatProductListItem(p) {
    return {
      product_id: p.product_id,
      store_name: p.store_name,
      type: p.type,
      image: p.image,
      slider_image: p.slider_image || '',
      cate_id: p.cate_id,
      unit_name: p.unit_name,
      spec_type: p.spec_type,
      spec_version: p.spec_version,
      offer_version: p.offer_version,
      updated_at: p.updated_at,
      status: 'on_sale',
      stock: totalStock(p.sku),
      dealer_price: minDealerPrice(p.sku),
      once_max_count: p.once_max_count,
      once_min_count: p.once_min_count,
      refund_switch: p.refund_switch,
      pay_limit: p.pay_limit,
      sku: p.sku.map(s => ({
        value_id: s.value_id,
        sku_key: s.sku_key,
        unique: s.unique,
        sku: s.sku,
        image: s.image,
        price: s.price,
        dealer_price: s.dealer_price,
        stock: s.stock,
      })),
    }
  }

  function formatProductDetail(p) {
    return {
      ...formatProductListItem(p),
      mer_id: p.mer_id,
      store_info: p.store_info,
      keyword: p.keyword,
      brand_id: 0,
      bar_code: '',
      product_type: p.product_type,
      video_link: '',
      ot_price: p.sku[0]?.ot_price || p.sku[0]?.price || '0.00',
      sales: 26,
      ficti: 0,
      rate: 0,
      extension_type: 0,
      integral_rate: 0,
      delivery_way: [1],
      delivery_free: 1,
      temp_id: 0,
      guarantee_template_id: 0,
      mer_form_id: 0,
      param_temp_id: 0,
      custom_attributes: [],
      order_refund_timer: 0,
      svip_price: '0.00',
      svip_price_type: 0,
      mer_svip_status: 0,
      content: p.content,
      attr: p.attr,
      sku: p.sku.map(s => ({
        value_id: s.value_id,
        sku_key: s.sku_key,
        unique: s.unique,
        sku: s.sku,
        image: s.image,
        price: s.price,
        dealer_price: s.dealer_price,
        stock: s.stock,
        ot_price: s.ot_price || s.price,
        weight: 0,
        volume: 0,
        bar_code: '',
      })),
    }
  }

  async function transport(method, url, body) {
    checkAuth(url)
    const pathname = url.pathname
    const q = url.searchParams

    if (method === 'GET' && pathname === '/openapi/dealer/account/now_money') {
      return { now_money: (balanceCents / 100).toFixed(2) }
    }

    if (method === 'GET' && pathname === '/openapi/dealer/category/lst') {
      const page = Math.max(1, Number(q.get('page') || 1))
      const limit = Number(q.get('limit') || 100)
      if (limit < 1 || limit > 100) businessFail('每页条数必须在 1-100 之间')
      const isShow = q.has('is_show') ? Number(q.get('is_show')) : null
      const pid = q.has('pid') ? Number(q.get('pid')) : null
      const filtered = categories
        .filter(c => (isShow === null || c.is_show === isShow) && (pid === null || c.pid === pid))
        .sort((a, b) => b.sort - a.sort || b.cate_id - a.cate_id)
      const list = filtered.slice((page - 1) * limit, page * limit)
      return { count: filtered.length, list }
    }

    if (method === 'GET' && pathname === '/openapi/dealer/product/lst') {
      const page = Math.max(1, Number(q.get('page') || 1))
      const limit = Math.min(50, Math.max(1, Number(q.get('limit') || 20)))
      const keyword = (q.get('keyword') || '').trim().toLowerCase()
      const cateId = q.get('cate_id') ? Number(q.get('cate_id')) : null
      const productId = q.get('product_id') ? Number(q.get('product_id')) : null
      const priceMin = q.get('price_min') ? Number(q.get('price_min')) : null
      const priceMax = q.get('price_max') ? Number(q.get('price_max')) : null

      const filtered = [...products.values()]
        .filter(p => p.status === 'on_sale')
        .filter(p => !cateId || p.cate_id === cateId)
        .filter(p => !productId || p.product_id === productId)
        .filter(p => !keyword || p.store_name.toLowerCase().includes(keyword) || String(p.product_id) === keyword)
        .filter(p => priceMin === null || p.sku.some(s => Number(s.dealer_price) >= priceMin))
        .filter(p => priceMax === null || p.sku.some(s => Number(s.dealer_price) <= priceMax))
        .sort((a, b) => b.product_id - a.product_id)

      return {
        count: filtered.length,
        list: filtered.slice((page - 1) * limit, page * limit).map(formatProductListItem),
      }
    }

    const detailMatch = /^\/openapi\/dealer\/product\/detail\/(\d+)$/.exec(pathname)
    if (method === 'GET' && detailMatch) {
      const p = products.get(Number(detailMatch[1]))
      if (!p || p.status !== 'on_sale') businessFail('数据不存在')
      return formatProductDetail(p)
    }

    if (method === 'GET' && pathname === '/openapi/dealer/product/offer') {
      const rawIds = (q.get('product_ids') || '').split(',').map(s => Number(s.trim())).filter(n => Number.isInteger(n) && n > 0)
      const ids = [...new Set(rawIds)]
      if (!ids.length) businessFail('商品ID不能为空')
      return {
        list: ids.map(id => {
          const p = products.get(id)
          if (!p) {
            return {
              product_id: id, status: 'deleted', spec_version: 0, offer_version: 0,
              updated_at: 0, once_max_count: 0, once_min_count: 0, refund_switch: 0, pay_limit: 0, sku: [],
            }
          }
          return {
            product_id: p.product_id,
            status: p.status,
            spec_version: p.spec_version,
            offer_version: p.offer_version,
            updated_at: p.updated_at,
            once_max_count: p.once_max_count,
            once_min_count: p.once_min_count,
            refund_switch: p.refund_switch,
            pay_limit: p.pay_limit,
            sku: p.sku.map(s => ({
              value_id: s.value_id,
              sku_key: s.sku_key,
              unique: s.unique,
              dealer_price: s.dealer_price,
              stock: s.stock,
            })),
          }
        }),
      }
    }

    if (method === 'GET' && pathname === '/openapi/dealer/product/changes') {
      if (!q.has('updated_since')) businessFail('变更起始时间不能为空')
      const since = Number(q.get('updated_since'))
      const page = Math.max(1, Number(q.get('page') || 1))
      const limit = Math.min(50, Math.max(1, Number(q.get('limit') || 50)))
      const filtered = [...products.values()]
        .filter(p => since === 0 || p.updated_at > since)
        .sort((a, b) => a.updated_at - b.updated_at || a.product_id - b.product_id)
      return {
        count: filtered.length,
        list: filtered.slice((page - 1) * limit, page * limit).map(p => ({
          product_id: p.product_id,
          status: p.status,
          spec_version: p.spec_version,
          offer_version: p.offer_version,
          updated_at: p.updated_at,
          once_max_count: p.once_max_count,
          once_min_count: p.once_min_count,
          refund_switch: p.refund_switch,
          pay_limit: p.pay_limit,
          sku: p.sku.map(s => ({
            value_id: s.value_id,
            sku_key: s.sku_key,
            unique: s.unique,
            dealer_price: s.dealer_price,
            stock: s.stock,
            sku: s.sku,
          })),
        })),
      }
    }

    if (method === 'POST' && pathname === '/openapi/dealer/order/create') {
      const sn = String(body?.out_order_sn || '').trim()
      if (!sn || sn.length > 64) businessFail('下游订单标记不合法')
      if (orders.has(sn)) businessFail('请勿重复下单')
      const items = Array.isArray(body?.items) ? body.items : []
      if (!items.length) businessFail('商品行不能为空')

      let totalCents = 0
      let needsAddress = false
      const resolvedItems = []

      for (const item of items) {
        const p = products.get(Number(item.product_id))
        if (!p || p.status !== 'on_sale') businessFail('商品不可售或已下架')
        const cartNum = Number(item.cart_num)
        if (!Number.isInteger(cartNum) || cartNum <= 0) businessFail('购买件数必须大于 0')
        if (p.once_min_count > 0 && cartNum < p.once_min_count) businessFail(`低于起购件数 ${p.once_min_count}`)
        if (p.pay_limit > 0 && p.once_max_count > 0 && cartNum > p.once_max_count) businessFail(`超过限购件数 ${p.once_max_count}`)

        let skuObj = null
        if (item.sku_key) skuObj = p.sku.find(s => s.sku_key === item.sku_key)
        else if (item.value_id) skuObj = p.sku.find(s => s.value_id === Number(item.value_id))
        else if (p.spec_type === 0) skuObj = p.sku[0]
        if (!skuObj) businessFail('规格不存在或未指定规格')
        if (skuObj.stock < cartNum) businessFail('商品库存不足')
        if (p.type === 0) needsAddress = true

        const cate = categories.find(c => c.cate_id === p.cate_id)
        if (cate?.need_buyer_info === 1) {
          const buyerEntry = (Array.isArray(body?.buyer_info) ? body.buyer_info : []).find(b => Number(b.product_id) === p.product_id)
          if (!buyerEntry || !Array.isArray(buyerEntry.list) || buyerEntry.list.length !== cartNum) {
            businessFail('买家资料份数必须等于购买件数')
          }
          const allowedKeys = new Map(cate.buyer_info_config.map(f => [f.field_key, f]))
          for (const unitFields of buyerEntry.list) {
            if (!Array.isArray(unitFields)) businessFail('买家资料格式不正确')
            for (const f of unitFields) {
              if (!allowedKeys.has(f.field_key)) businessFail(`存在未配置的买家资料字段: ${f.field_key}`)
            }
            for (const [k, cfg] of allowedKeys.entries()) {
              if (cfg.required === 1) {
                const submitted = unitFields.find(x => x.field_key === k)
                if (!submitted || !String(submitted.value ?? '').trim()) {
                  businessFail(`请完整填写必填项: ${cfg.field_name}`)
                }
              }
            }
          }
        }

        totalCents += Math.round(Number(skuObj.dealer_price) * 100) * cartNum
        resolvedItems.push({ product: p, skuObj, cartNum })
      }

      if (needsAddress) {
        for (const field of ['real_name', 'phone', 'province', 'city', 'district', 'detail']) {
          if (!String(body?.[field] || '').trim()) businessFail('实体商品必须填写完整收货地址')
        }
      }

      if (balanceCents < totalCents) businessFail('余额不足')
      balanceCents -= totalCents
      for (const r of resolvedItems) r.skuObj.stock -= r.cartNum

      const groupId = ++seq
      const orderId = ++seq
      const createdSec = Math.floor(now() / 1000)
      const record = {
        out_order_sn: sn,
        group_order_id: groupId,
        group_order_sn: `g${createdSec}${groupId}`,
        pay_price: (totalCents / 100).toFixed(2),
        paid: 1,
        polls: 0,
        subOrders: [
          {
            order_id: orderId,
            order_sn: `ad${createdSec}${orderId}`,
            mer_id: resolvedItems[0].product.mer_id,
            pay_price: (totalCents / 100).toFixed(2),
            paid: 1,
            status: 'paid_unshipped',
            delivery_type: 3,
            delivery_name: '',
            delivery_id: '',
            delivery_time: 0,
            remark: '',
            kuaidi_label: '',
            task_id: '',
            kuaidi_order_id: '',
            merchant_take_info: [],
            verify_code: '',
            verify_time: 0,
            delivery_order: null,
            items: resolvedItems.map((r, idx) => ({
              order_product_id: orderId * 10 + idx + 1,
              product_id: r.product.product_id,
              sku_key: r.skuObj.sku_key,
              cart_num: r.cartNum,
              status: 'paid_unshipped',
              refund_num: 0,
              refunding_num: 0,
              refund_time: 0,
              cate_id: r.product.cate_id,
            })),
            refunds: [],
          },
        ],
      }
      orders.set(sn, record)

      return {
        out_order_sn: record.out_order_sn,
        group_order_id: record.group_order_id,
        group_order_sn: record.group_order_sn,
        pay_price: record.pay_price,
        paid: 1,
        orders: record.subOrders.map(o => ({
          order_id: o.order_id,
          order_sn: o.order_sn,
          mer_id: o.mer_id,
          pay_price: o.pay_price,
        })),
      }
    }

    if (method === 'GET' && pathname === '/openapi/dealer/order/status') {
      const sns = [...new Set((q.get('out_order_sns') || '').split(',').map(s => s.trim()).filter(Boolean))]
      if (!sns.length) businessFail('订单标记不能为空')
      if (sns.length > 20) businessFail('单次最多查询20个订单')
      return {
        list: sns.map(sn => {
          const rec = orders.get(sn)
          if (!rec) return { out_order_sn: sn, status: 'not_found', orders: [] }
          rec.polls++
          if (autoShipAfterPolls > 0 && rec.polls >= autoShipAfterPolls) {
            for (const o of rec.subOrders) {
              if (o.status === 'paid_unshipped') {
                const nowSec = Math.floor(now() / 1000)
                const isCard = o.items.some(i => i.cate_id === 104)
                o.status = 'received'
                o.delivery_time = nowSec
                o.verify_code = isCard ? `XB-CARD-${o.order_id}-9F2A` : ''
                o.remark = isCard
                  ? `官方算力兑换码已发放：XB-CARD-${o.order_id}-9F2A（请在有效期内使用）`
                  : `目标账号代充已完成（供货单号 ${o.order_sn}），请刷新对应平台订阅状态查看。`
                for (const it of o.items) it.status = 'received'
              }
            }
          }
          return {
            out_order_sn: sn,
            orders: rec.subOrders.map(o => ({
              order_id: o.order_id,
              order_sn: o.order_sn,
              paid: o.paid,
              status: o.status,
              delivery_type: o.delivery_type,
              delivery_name: o.delivery_name,
              delivery_id: o.delivery_id,
              delivery_time: o.delivery_time,
              remark: o.remark,
              kuaidi_label: o.kuaidi_label,
              task_id: o.task_id,
              kuaidi_order_id: o.kuaidi_order_id,
              merchant_take_info: o.merchant_take_info,
              verify_code: o.verify_code,
              verify_time: o.verify_time,
              delivery_order: o.delivery_order,
              items: o.items.map(({ cate_id, ...rest }) => rest),
              refunds: o.refunds,
            })),
          }
        }),
      }
    }

    throw new AdmallError('接口不存在', { status: 404, code: 'ADMALL_NOT_FOUND' })
  }

  return {
    transport,
    setBalanceCents(cents) { balanceCents = cents },
    updateProduct(productId, mutator) {
      const p = products.get(Number(productId))
      if (!p) throw new Error('Mock product not found')
      mutator(p)
      p.updated_at = Math.floor(now() / 1000)
    },
    simulateUpstreamRefund(outOrderSn, { status = 3, failureReason = '' } = {}) {
      const rec = orders.get(outOrderSn)
      if (!rec) throw new Error('Mock order not found')
      const nowSec = Math.floor(now() / 1000)
      for (const o of rec.subOrders) {
        o.status = status === 3 ? 'refunded' : 'refunding'
        for (const it of o.items) {
          it.status = o.status
          it.refund_num = status === 3 ? it.cart_num : 0
          it.refunding_num = status === 3 ? 0 : it.cart_num
          it.refund_time = status === 3 ? nowSec : 0
        }
        o.refunds = [{
          out_refund_sn: `rf_${o.order_sn}`,
          refund_order_id: o.order_id + 50000,
          status,
          refund_type: 1,
          refund_num: o.items.reduce((s, i) => s + i.cart_num, 0),
          refund_time: status === 3 ? nowSec : 0,
          failure_reason: failureReason,
          products: o.items.map(i => ({ product_id: i.product_id, sku_key: i.sku_key, refund_num: i.cart_num })),
        }]
      }
    },
  }
}
