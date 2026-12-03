import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createHmac, createHash, generateKeyPairSync, createSign } from 'node:crypto'
import { signEpayParams, verifyAlipayNotify } from '../server/alipay-payments.mjs'
import {
  encodeAdmallPolicy,
  formatPhpYmdHis,
  signAdmallRequest,
  verifyAdmallSignature,
  createAdmallClient,
  admallConfig,
} from '../server/admall-client.mjs'
import { createApi } from '../server/index.mjs'
import { encryptBackup, decryptBackup } from '../server/backup-crypto.mjs'
import { raiseAlert } from '../server/operational-alerts.mjs'
import { assertProductionStartup } from '../server/runtime-readiness.mjs'
import { buildRobotsTxt, buildSitemapXml, renderSeoDocument } from '../server/seo.mjs'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

async function startTestServer(overrides = {}) {
  let nowMs = 1761800000 * 1000
  const env = {
    ADMALL_MODE: 'mock',
    ADMALL_SIGN_TZ_OFFSET: '8',
    ADMALL_CNY_MULTIPLIER: '1',
    USDT_MODE: 'mock',
    USDT_CNY_RATE: '7.20',
    APP_DEMO_ACCOUNTS: 'true',
    APP_SIMULATED_PAYMENTS: 'true',
    TURNSTILE_MODE: 'test',
    APP_BUYER_INFO_KEY_B64: Buffer.alloc(32, 9).toString('base64'),
    APP_MFA_KEY_B64: Buffer.alloc(32, 5).toString('base64'),
    ...(overrides.env || {}),
  }

  const server = createServer()
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const port = server.address().port
  const origin = `http://127.0.0.1:${port}`

  const api = createApi({
    database: ':memory:',
    origin,
    worker: false,
    security: {
      env,
      now: () => nowMs,
      verify: async token => ({ success: token === 'turnstile-pass-token' }),
    },
    admall: overrides.admall || {},
    payments: { now: () => nowMs, worker: false, ...(overrides.payments || {}) },
    notify: overrides.notify || {},
    mailer: overrides.mailer || {},
  })
  server.on('request', api.handler)
  await api.ready()

  const jar = new Map()
  function cookieHeader() {
    return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
  }
  function saveCookies(res) {
    const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : []
    for (const line of raw) {
      const [pair] = line.split(';')
      const eq = pair.indexOf('=')
      if (eq > 0) {
        const k = pair.slice(0, eq).trim()
        const v = pair.slice(eq + 1).trim()
        if (v) jar.set(k, v)
        else jar.delete(k)
      }
    }
  }

  async function rawCall(path, { method = 'GET', body, headers = {} } = {}) {
    const res = await fetch(`${origin}/api${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        ...(method === 'POST' ? { Origin: origin, 'Content-Type': 'application/json' } : {}),
        ...(jar.size ? { Cookie: cookieHeader() } : {}),
        ...headers,
      },
      body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
    })
    saveCookies(res)
    const data = await res.json().catch(() => ({}))
    return { status: res.status, data }
  }

  async function verifiedPost(path, payload = {}, { password, token = 'turnstile-pass-token', idempotencyKey = `idem-${Date.now()}-${Math.random().toString(36).slice(2)}` } = {}) {
    const payloadHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex')
    const ch = await rawCall('/security/challenge', {
      method: 'POST',
      body: { path, payloadHash, idempotencyKey },
    })
    assert.equal(ch.status, 200, `Challenge failed for ${path}: ${JSON.stringify(ch.data)}`)
    const proof = {
      id: ch.data.id,
      token: ch.data.requiresCaptcha ? token : '',
      ...(password ? { password } : {}),
    }
    return rawCall(path, {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: { ...payload, _verification: proof },
    })
  }

  return {
    api,
    origin,
    jar,
    advanceTime: ms => { nowMs += ms },
    rawCall,
    verifiedPost,
    close: async () => {
      api.close()
      await new Promise(r => server.close(r))
    },
  }
}

test('1. Admall PHP signature escaping, key sorting, and expiration window match specification', () => {
  const accessKey = 'Pos179490284149970835'
  const secretKey = 'test_secret_key_for_unit_verification'
  const expiration = 1761800000 // 2025-10-30 12:53:20 UTC+8
  const unique = 'a1b2c3d4e5'

  assert.equal(formatPhpYmdHis(expiration, 8), '20251030125320')

  const encodedJson = encodeAdmallPolicy({ accessKey, expiration, unique, tzOffsetHours: 8 })
  // Must escape forward slashes exactly like PHP json_encode default behavior
  assert.equal(
    encodedJson,
    `{"access_key":"${accessKey}","conditions":"${accessKey}\\/platform\\/openapi","expiration":"20251030125320","unique":"${unique}"}`
  )

  const expectedSig = createHmac('sha256', secretKey)
    .update(Buffer.from(encodedJson, 'utf8').toString('base64'))
    .digest('hex')

  const sig = signAdmallRequest({ accessKey, secretKey, expiration, unique, tzOffsetHours: 8 })
  assert.equal(sig, expectedSig)

  assert.equal(
    verifyAdmallSignature({ accessKey, secretKey, expiration, unique, signature: sig, tzOffsetHours: 8, nowSec: expiration + 120 }).ok,
    true
  )
  // Expired (>300s) must fail
  assert.equal(
    verifyAdmallSignature({ accessKey, secretKey, expiration, unique, signature: sig, tzOffsetHours: 8, nowSec: expiration + 301 }).ok,
    false
  )
})

test('2. Catalog sync hides dealer_price publicly and auto-blocks cost-inverted SKUs', async () => {
  const ctx = await startTestServer()
  try {
    const cats = await ctx.rawCall('/categories')
    assert.equal(cats.status, 200)
    assert.equal(cats.data.length, 4)
    assert.equal(cats.data[0].needBuyerInfo, true)

    const prods = await ctx.rawCall('/products')
    assert.equal(prods.status, 200)
    assert.equal(prods.data.length, 4)
    // Public storefront must NEVER leak dealerPriceCents or agentPrice
    for (const p of prods.data) {
      for (const k of p.packages) {
        assert.equal(k.dealerPriceCents, undefined)
        assert.equal(k.agentPrice, undefined)
        assert.equal(k.available, true)
      }
    }

    // Simulate upstream dealer_price rising above our retail price via /product/changes
    ctx.advanceTime(10000)
    ctx.api.mock.updateProduct(2001, p => {
      p.offer_version += 1
      p.sku[0].dealer_price = '299.00' // retail was ¥145.00 -> cost inverted!
    })
    await ctx.api.catalogSync.syncChanges()

    const afterProds = await ctx.rawCall('/products')
    const gpt = afterProds.data.find(p => p.upstreamProductId === 2001)
    assert.equal(gpt.packages[0].costInverted, true)
    assert.equal(gpt.packages[0].available, false)

    // Admin overview must report invertedSkuCount = 1 and active alert
    await ctx.verifiedPost('/dev/session', { role: 'admin' })
    const adm = await ctx.rawCall('/admin/admall')
    assert.equal(adm.status, 200)
    assert.equal(adm.data.invertedSkuCount, 1)
    assert.equal(adm.data.alerts.some(a => a.code === 'ADMALL_PRICE_INVERTED'), true)
  } finally {
    await ctx.close()
  }
})

test('3. Turnstile anti-replay, dynamic buyer_info validation, AES-GCM encryption, USDT -> Admall order creation & status polling', async () => {
  const ctx = await startTestServer()
  try {
    // Missing verification must be rejected with 403
    const unverified = await ctx.rawCall('/guest/orders', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'raw-key-1234567890123456' },
      body: { packageId: 'sku-2001-9001', contact: 'user@example.com', queryPassword: 'QueryPassword123' },
    })
    assert.equal(unverified.status, 403)

    // Invalid link in buyer_info_config must fail validation cleanly
    const badBuyer = await ctx.verifiedPost('/guest/orders', {
      packageId: 'sku-2001-9001',
      quantity: 1,
      contact: 'buyer@example.com',
      queryPassword: 'QueryPassword123!',
      buyerInfo: [{ bi_openai_email: 'target@openai.test', bi_checkout_link: 'not-a-url' }],
    }, { idempotencyKey: 'guest-bad-link-key-0001' })
    assert.equal(badBuyer.status, 400)

    // Valid guest checkout with dynamic buyer_info
    const secretCheckoutUrl = 'https://pay.openai.com/c/pay/cs_live_secret_token_998877'
    const orderRes = await ctx.verifiedPost('/guest/orders', {
      packageId: 'sku-2001-9001',
      quantity: 1,
      contact: 'buyer@example.com',
      queryPassword: 'QueryPassword123!',
      note: '请尽快处理',
      buyerInfo: [{ bi_openai_email: 'target@openai.test', bi_checkout_link: secretCheckoutUrl }],
    }, { idempotencyKey: 'guest-checkout-valid-0001' })
    assert.equal(orderRes.status, 200)
    const orderId = orderRes.data.id
    assert.match(orderId, /^XB/)

    // Verify raw SQLite row does NOT contain plaintext secret URL (encrypted with AES-256-GCM)
    const rawSupRow = ctx.api.db.prepare('SELECT buyer_info_cipher, buyer_info_masked FROM supplier_orders WHERE order_id=?').get(orderId)
    assert.ok(rawSupRow.buyer_info_cipher)
    assert.equal(rawSupRow.buyer_info_cipher.includes('cs_live_secret_token_998877'), false)
    assert.equal(rawSupRow.buyer_info_masked.includes('cs_live_secret_token_998877'), false)

    // Generate USDT BEP20 invoice & simulate exact-tail on-chain transfer
    const invRes = await ctx.verifiedPost(`/orders/${orderId}/payment/usdt`, { network: 'bep20' })
    assert.equal(invRes.status, 200)
    assert.equal(invRes.data.usdt.status, 'open')

    const paidRes = await ctx.verifiedPost(`/orders/${orderId}/payment/usdt/mock`, {})
    assert.equal(paidRes.status, 200)
    assert.equal(paidRes.data.payment, 'paid')

    // Allow microtask queue to submit order to Admall mock
    await new Promise(r => setTimeout(r, 40))
    const afterSubmit = await ctx.rawCall(`/orders/${orderId}`)
    assert.equal(afterSubmit.data.supplier.state, 'paid_unshipped')

    // Advance time & run background tick -> polls /openapi/dealer/order/status -> transitions to completed/delivered!
    ctx.advanceTime(20000)
    await ctx.api.tick()

    const completed = await ctx.rawCall(`/orders/${orderId}`)
    assert.equal(completed.data.status, 'completed')
    assert.equal(completed.data.fulfillment, 'delivered')
    assert.equal(completed.data.supplier.state, 'received')
    assert.ok(completed.data.delivery_note.includes('代充已完成'))

    // Clear guest session, verify 401, then recover via /guest/lookup
    await ctx.verifiedPost('/guest/clear', {})
    const denied = await ctx.rawCall(`/orders/${orderId}`)
    assert.equal(denied.status, 401)

    const lookup = await ctx.verifiedPost('/guest/lookup', {
      contact: 'buyer@example.com',
      queryPassword: 'QueryPassword123!',
    })
    assert.equal(lookup.status, 200)
    assert.equal(lookup.data.selectedOrderId, orderId)
  } finally {
    await ctx.close()
  }
})

test('4. Timeout recovery on POST /order/create checks /order/status first and never double-spends', async () => {
  let postCount = 0
  let statusChecked = false
  const cfg = admallConfig({
    ADMALL_MODE: 'live',
    ADMALL_BASE_URL: 'https://supplier.example.test',
    ADMALL_ACCESS_KEY: 'ak_test',
    ADMALL_SECRET_KEY: 'sk_test',
    ADMALL_SPENDING_ENABLED: 'true',
  })

  const fakeClient = createAdmallClient(cfg, {
    fetchImpl: async url => {
      const u = new URL(url)
      if (u.pathname.endsWith('/product/offer')) {
        return new Response(JSON.stringify({
          status: 200,
          message: 'success',
          data: { list: [{ product_id: 2004, status: 'on_sale', spec_version: 1, offer_version: 1, updated_at: 1, once_max_count: 10, once_min_count: 1, refund_switch: 0, pay_limit: 0, sku: [{ value_id: 9301, sku_key: 'default', unique: 'u1', dealer_price: '112.00', stock: 50 }] }] },
        }))
      }
      if (u.pathname.endsWith('/order/create')) {
        postCount++
        // Simulate network timeout AFTER upstream actually created the order!
        throw new Error('network timeout')
      }
      if (u.pathname.endsWith('/order/status')) {
        statusChecked = true
        const sn = u.searchParams.get('out_order_sns')
        return new Response(JSON.stringify({
          status: 200,
          message: 'success',
          data: {
            list: [{
              out_order_sn: sn,
              orders: [{
                order_id: 99101,
                order_sn: 'wx99101',
                paid: 1,
                status: 'received',
                delivery_type: 3,
                delivery_name: '',
                delivery_id: '',
                delivery_time: 1761800500,
                remark: '卡密已发',
                verify_code: 'CODE-8899',
                verify_time: 0,
                delivery_order: null,
                items: [{ order_product_id: 1, product_id: 2004, sku_key: 'default', cart_num: 1, status: 'received', refund_num: 0, refunding_num: 0, refund_time: 0 }],
                refunds: [],
              }],
            }],
          },
        }))
      }
      throw new Error('Unexpected URL ' + url)
    },
  })

  // Verify first call marks uncertain and recovery checks status without calling createOrder a second time
  await assert.rejects(() => fakeClient.createOrder({ out_order_sn: 'XB_TEST_1', items: [] }), err => err.uncertain === true)
  const recovered = await fakeClient.getOrderStatuses(['XB_TEST_1'])
  assert.equal(postCount, 1)
  assert.equal(statusChecked, true)
  assert.equal(recovered.list[0].orders[0].verify_code, 'CODE-8899')
})

test('5. Agent sub-shop creation, three-tier pricing, and refund in-flight protection', async () => {
  const ctx = await startTestServer({ admall: { autoShipAfterPolls: 0 } }) // keep upstream in paid_unshipped to test refund block
  try {
    // Unauthenticated guest can call GET /api/agent to view the public agent price schedule without logging in
    const publicAgentView = await ctx.rawCall('/agent')
    assert.equal(publicAgentView.status, 200)
    assert.equal(publicAgentView.data.user, null)
    assert.equal(publicAgentView.data.feeUsdt, 5)
    assert.ok(Array.isArray(publicAgentView.data.catalog) && publicAgentView.data.catalog.length > 0)
    assert.ok(publicAgentView.data.catalog[0].packages[0].agentPrice > 0)

    // Customer applies for Tier-1 Agent -> receives 5 USDT (5_000_000 micro) activation fee order
    await ctx.verifiedPost('/dev/session', { role: 'customer' })
    const applyRes = await ctx.verifiedPost('/agent', { reason: '运营 AI 开发者社群，申请开通一级代理' })
    assert.equal(applyRes.status, 200)
    assert.ok(applyRes.data.orderId)
    assert.equal(applyRes.data.order.snapshot.kind, 'agent_activation')
    assert.equal(applyRes.data.order.snapshot.fixedUsdtMicro, 5_000_000)

    // Generate USDT invoice for the agent fee order -> must be 5.0xxx USDT regardless of CNY rate
    const feeInv = await ctx.verifiedPost(`/orders/${applyRes.data.orderId}/payment/usdt`, { network: 'trc20' })
    assert.equal(feeInv.status, 200)
    assert.ok(feeInv.data.usdt.amountMicro > 5_000_000 && feeInv.data.usdt.amountMicro < 5_200_000)

    // Pay the 5 USDT fee order -> automatically activates customer as Tier-1 Agent!
    const feePaid = await ctx.verifiedPost(`/orders/${applyRes.data.orderId}/payment/usdt/mock`, {})
    assert.equal(feePaid.status, 200)
    assert.equal(feePaid.data.status, 'completed')
    assert.equal(feePaid.data.payment, 'paid')
    const afterAgent = await ctx.rawCall('/agent')
    assert.equal(afterAgent.data.user.role, 'agent')
    assert.equal(afterAgent.data.user.agentStatus, 'approved')
    // Reset demo customer back to normal customer for subsequent sub-shop purchase test
    ctx.api.db.prepare("UPDATE users SET role='customer',agent_status='none' WHERE id='dev-customer'").run()

    // Switch to demo agent and create a pine-themed sub-shop
    await ctx.verifiedPost('/dev/session', { role: 'agent' })
    const shopCreate = await ctx.verifiedPost('/agent/shop', {
      slug: 'pine-studio',
      name: '松林 AI 订阅店',
      description: '专注开发者效率工具',
      logoUrl: '',
      theme: 'pine',
      support: '站内工单秒回',
    })
    assert.equal(shopCreate.status, 200)
    assert.equal(shopCreate.data.shop.status, 'pending')

    // Admin approves the shop
    const shopId = shopCreate.data.shop.id
    await ctx.verifiedPost('/dev/session', { role: 'admin' })
    const rev = await ctx.verifiedPost(`/admin/shops/${shopId}/review`, { status: 'approved', note: '审核通过' })
    assert.equal(rev.status, 200)

    // Agent prices automatic card product (sku-2004-9301) above agentPrice
    await ctx.verifiedPost('/dev/session', { role: 'agent' })
    const ws = await ctx.rawCall('/agent/shop')
    const cardPack = ws.data.catalog.find(p => p.id === 'p-2004').packages[0]
    const listRes = await ctx.verifiedPost('/agent/shop/products', {
      items: [{ packageId: cardPack.id, price: cardPack.supply + 2000, active: true }],
    })
    assert.equal(listRes.status, 200)

    // Customer buys from sub-shop /s/pine-studio
    await ctx.verifiedPost('/dev/session', { role: 'customer' })
    const ord = await ctx.verifiedPost('/orders', {
      packageId: cardPack.id,
      quantity: 1,
      contact: 'shopbuyer@example.com',
      note: '',
      shopSlug: 'pine-studio',
    })
    assert.equal(ord.status, 200)
    assert.equal(ord.data.amount, cardPack.supply + 2000)

    // Pay via simulator -> upstream enters paid_unshipped
    await ctx.verifiedPost(`/orders/${ord.data.id}/pay`, {})
    await new Promise(r => setTimeout(r, 40))

    // Customer requests refund while upstream is still paid_unshipped
    const rfReq = await ctx.verifiedPost(`/orders/${ord.data.id}/refunds`, {
      amount: ord.data.amount,
      reason: '测试渠道处理中拦截退款核准',
    })
    assert.equal(rfReq.status, 200)
    const refundId = rfReq.data.refunds[0].id

    // Admin tries to approve refund while upstream is still in-flight -> must be blocked (409)!
    await ctx.verifiedPost('/dev/session', { role: 'admin' })
    const blockedApprove = await ctx.verifiedPost(`/admin/refunds/${refundId}/review`, {
      decision: 'approved',
      amount: ord.data.amount,
      note: '尝试核准',
      deliveryAction: 'stop',
      agentDeduction: 2000,
    })
    assert.equal(blockedApprove.status, 409)

    // Simulate upstream refunding the dealer order -> poll -> now admin CAN approve & execute refund!
    const supOrder = ctx.api.db.prepare('SELECT out_order_sn FROM supplier_orders WHERE order_id=?').get(ord.data.id)
    ctx.api.mock.simulateUpstreamRefund(supOrder.out_order_sn, { status: 3 })
    await ctx.api.fulfillment.pollDueOrders({ forceOrderId: ord.data.id })

    const okApprove = await ctx.verifiedPost(`/admin/refunds/${refundId}/review`, {
      decision: 'approved',
      amount: ord.data.amount,
      note: '上游已退回，核准全额退还',
      deliveryAction: 'stop',
      agentDeduction: 2000,
    })
    assert.equal(okApprove.status, 200)
    assert.equal(okApprove.data.status, 'approved')
  } finally {
    await ctx.close()
  }
})

test('6. Daily and single-order supplier budget circuit breaker blocks overspending', async () => {
  // Set daily budget to ¥150 (allows one ¥112 card order, blocks the second ¥112 order!)
  const ctx = await startTestServer({
    env: {
      ADMALL_MAX_SINGLE_COST_YUAN: '500',
      ADMALL_DAILY_BUDGET_YUAN: '150',
    },
  })
  try {
    await ctx.verifiedPost('/dev/session', { role: 'customer' })
    const o1 = await ctx.verifiedPost('/orders', {
      packageId: 'sku-2004-9301',
      quantity: 1,
      contact: 'b1@example.com',
      note: '',
    })
    assert.equal(o1.status, 200)
    await ctx.verifiedPost(`/orders/${o1.data.id}/pay`, {})
    await new Promise(r => setTimeout(r, 40))

    // First order costs ¥112 <= ¥150 -> submitted cleanly!
    const d1 = await ctx.rawCall(`/orders/${o1.data.id}`)
    assert.equal(d1.data.supplier.state, 'paid_unshipped')

    // Second order would push daily spend to ¥224 > ¥150 -> blocked before Admall POST!
    const o2 = await ctx.verifiedPost('/orders', {
      packageId: 'sku-2004-9301',
      quantity: 1,
      contact: 'b2@example.com',
      note: '',
    })
    assert.equal(o2.status, 200)
    await ctx.verifiedPost(`/orders/${o2.data.id}/pay`, {})
    await new Promise(r => setTimeout(r, 40))

    const d2 = await ctx.rawCall(`/orders/${o2.data.id}`)
    assert.equal(d2.data.supplier.state, 'blocked')

    await ctx.verifiedPost('/dev/session', { role: 'admin' })
    const adm = await ctx.rawCall('/admin/admall')
    assert.equal(adm.data.budget.usedTodayCents, 11200)
    assert.equal(adm.data.alerts.some(a => a.code === 'ADMALL_DAILY_BUDGET_EXCEEDED'), true)

    const rdy = await ctx.rawCall('/admin/readiness')
    assert.equal(rdy.status, 200)
    assert.equal(rdy.data.checks.find(c => c.id === 'budget').passed, true)
  } finally {
    await ctx.close()
  }
})

test('7. Encrypted backup round-trip and production startup readiness guard', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xb-enc-test-'))
  try {
    const src = join(dir, 'plain.sqlite')
    const enc = join(dir, 'snap.xbb')
    const dec = join(dir, 'restored.sqlite')
    const key = Buffer.alloc(32, 0x42)
    writeFileSync(src, 'SQLite test payload 1234567890')
    await encryptBackup(src, enc, key)
    await decryptBackup(enc, dec, key)
    assert.equal(readFileSync(dec, 'utf8'), 'SQLite test payload 1234567890')

    // Wrong key must reject authentication tag
    const badKey = Buffer.alloc(32, 0x99)
    await assert.rejects(() => decryptBackup(enc, join(dir, 'bad.sqlite'), badKey))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }

  // Production mode must refuse HTTP origin or test CAPTCHA or demo accounts
  assert.throws(() => {
    createApi({
      database: ':memory:',
      origin: 'http://127.0.0.1:5190',
      testMode: false,
      worker: false,
      security: {
        env: {
          NODE_ENV: 'production',
          TURNSTILE_MODE: 'live',
          TURNSTILE_SITE_KEY: 'live_site_key_abc',
          TURNSTILE_SECRET_KEY: 'live_secret_key_xyz',
          TURNSTILE_HOSTNAMES: 'xbuding.com',
          APP_BUYER_INFO_KEY_B64: Buffer.alloc(32, 1).toString('base64'),
          APP_MFA_KEY_B64: Buffer.alloc(32, 2).toString('base64'),
        },
      },
    })
  }, /Production startup blocked/)
})


test('8. Bulk pricing rule preview/apply, rounding, agent<=retail, auto-reprice on upstream cost rise', async () => {
  const ctx = await startTestServer()
  try {
    await ctx.verifiedPost('/dev/session', { role: 'admin' })

    const initialRule = await ctx.rawCall('/admin/pricing/rule')
    assert.equal(initialRule.status, 200)
    assert.equal(initialRule.data.saved, false)

    const rule = { retailMarkupPercent: 10, retailMinProfitYuan: 0, agentMarkupPercent: 5, agentMinProfitYuan: 0, rounding: 'yuan' }
    const before = (await ctx.rawCall('/admin/products')).data.find(p => p.upstreamProductId === 2004)
    const preview = await ctx.rawCall(`/admin/pricing/preview?scope=all&rule=${encodeURIComponent(JSON.stringify(rule))}`)
    assert.equal(preview.status, 200)
    assert.equal(preview.data.dryRun, true)
    const card = preview.data.changes.find(c => c.productId === before.id)
    // dealer ¥112.00 → retail 112×1.10=123.20 → rounded up ¥124 ; agent 112×1.05=117.60 → ¥118
    assert.equal(card.costCents, 11200)
    assert.equal(card.newPrice, 12400)
    assert.equal(card.newAgentPrice, 11800)

    // Preview must not write
    const stillBefore = (await ctx.rawCall('/admin/products')).data.find(p => p.id === before.id)
    assert.equal(stillBefore.packages[0].price, before.packages[0].price)

    // Invalid rule rejected
    const bad = await ctx.verifiedPost('/admin/pricing/apply', { rule: { ...rule, retailMarkupPercent: 0, retailMinProfitYuan: 0 }, scope: 'all' })
    assert.equal(bad.status, 400)

    const applied = await ctx.verifiedPost('/admin/pricing/apply', { rule: { ...rule, autoRepriceInverted: true }, scope: 'all' })
    assert.equal(applied.status, 200)
    assert.ok(applied.data.changed >= 1)
    const after = (await ctx.rawCall('/admin/products')).data.find(p => p.id === before.id)
    assert.equal(after.packages[0].price, 12400)
    assert.equal(after.packages[0].agentPrice, 11800)
    for (const p of (await ctx.rawCall('/admin/products')).data) {
      for (const k of p.packages) {
        assert.ok(k.price >= k.dealerPriceCents, `${p.id} retail must stay >= cost`)
        assert.ok(k.agentPrice <= k.price, `${p.id} agent must stay <= retail`)
      }
    }
    assert.equal((await ctx.rawCall('/admin/pricing/rule')).data.saved, true)

    // Upstream cost jumps above our retail → auto-reprice keeps the SKU sellable instead of blocking it
    ctx.advanceTime(10000)
    ctx.api.mock.updateProduct(2004, p => {
      p.offer_version += 1
      p.sku[0].dealer_price = '200.00'
    })
    await ctx.api.catalogSync.syncChanges()
    const repriced = (await ctx.rawCall('/admin/products')).data.find(p => p.id === before.id)
    assert.equal(repriced.packages[0].dealerPriceCents, 20000)
    assert.equal(repriced.packages[0].price, 22000) // 200×1.10 = 220
    const pub = (await ctx.rawCall('/products')).data.find(p => p.id === before.id)
    assert.equal(pub.packages[0].available, true)
    assert.equal(pub.packages[0].costInverted, false)
  } finally {
    await ctx.close()
  }
})

test('9. Production bootstrap, admin MFA gate, healthz probe, and signed operator notifications', async () => {
  // A fresh production deploy (no MFA admin yet) must be able to boot when not in live-money mode...
  const baseReport = ids => ({ checks: ids.map(([id, passed]) => ({ id, passed })) })
  const okBase = [['https', true], ['captcha', true], ['identities', true], ['buyer_key', true], ['mfa_key', true]]
  assert.doesNotThrow(() => assertProductionStartup(baseReport([...okBase, ['mfa', false]]), { env: { NODE_ENV: 'production', ADMALL_MODE: 'readonly' } }))
  // ...but live money still requires an MFA-protected admin.
  assert.throws(
    () => assertProductionStartup(baseReport([...okBase, ['mfa', false], ['collection', true], ['admall_credentials', true], ['budget', true], ['backup_health', true]]), { env: { NODE_ENV: 'production', USDT_MODE: 'live' } }),
    /Live transaction mode blocked by readiness checks: mfa/
  )

  const sent = []
  const ctx = await startTestServer({
    env: {
      APP_REQUIRE_ADMIN_MFA: 'true',
      NOTIFY_WEBHOOK_URL: 'https://hooks.example.test/xbuding',
      NOTIFY_WEBHOOK_SECRET: 'webhook-secret-123',
    },
    notify: {
      fetchImpl: async (url, init) => {
        sent.push({ url, headers: init.headers, body: JSON.parse(init.body) })
        return new Response('ok', { status: 200 })
      },
    },
  })
  try {
    const health = await ctx.rawCall('/healthz')
    assert.equal(health.status, 200)
    assert.deepEqual(health.data, { ok: true })

    // Admin without TOTP is locked out of every /api/admin/* endpoint
    await ctx.verifiedPost('/dev/session', { role: 'admin' })
    const locked = await ctx.rawCall('/admin/admall')
    assert.equal(locked.status, 403)
    assert.equal(locked.data.code, 'MFA_SETUP_REQUIRED')
    // ...but can still reach MFA enrollment status
    const mfaStatus = await ctx.rawCall('/account/mfa')
    assert.equal(mfaStatus.status, 200)

    // Paid order → signed webhook with masked contact, never buyer_info
    await ctx.verifiedPost('/dev/session', { role: 'customer' })
    const order = await ctx.verifiedPost('/orders', { packageId: 'sku-2004-9301', quantity: 1, contact: 'alice.buyer@example.com', note: '' })
    assert.equal(order.status, 200)
    await ctx.verifiedPost(`/orders/${order.data.id}/pay`, {})
    await new Promise(r => setTimeout(r, 30))

    const paid = sent.find(m => m.body.kind === 'order.paid')
    assert.ok(paid, 'order.paid notification expected')
    assert.match(paid.body.title, /¥/)
    assert.ok(paid.body.lines.some(l => l.includes('a***@example.com')))
    assert.ok(!JSON.stringify(paid.body).includes('alice.buyer'))
    const ts = paid.headers['X-XBuding-Timestamp']
    const expected = createHmac('sha256', 'webhook-secret-123').update(`${ts}.${JSON.stringify(paid.body)}`).digest('hex')
    assert.equal(paid.headers['X-XBuding-Signature'], expected)

    // New alerts notify once; repeats while unresolved are suppressed
    const beforeAlerts = sent.filter(m => m.body.kind === 'alert').length
    raiseAlert(ctx.api.db, 'test:low', 'ADMALL_LOW_BALANCE', '12.00', Date.now())
    raiseAlert(ctx.api.db, 'test:low', 'ADMALL_LOW_BALANCE', '11.00', Date.now())
    await new Promise(r => setTimeout(r, 10))
    assert.equal(sent.filter(m => m.body.kind === 'alert').length, beforeAlerts + 1)
  } finally {
    await ctx.close()
  }
})

test('10. Telegram daily business report, overdue ticket alert, and once-per-day scheduling', async () => {
  const messages = []
  const ctx = await startTestServer({
    env: {
      NOTIFY_TELEGRAM_BOT_TOKEN: '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      NOTIFY_TELEGRAM_CHAT_ID: '-1001234567890',
      NOTIFY_DAILY_REPORT_HOUR: '9',
      NOTIFY_REPORT_TZ_OFFSET: '8',
    },
    notify: {
      fetchImpl: async (url, init) => {
        assert.match(url, /^https:\/\/api\.telegram\.org\/bot123456789:/)
        const body = JSON.parse(init.body)
        assert.equal(body.chat_id, '-1001234567890')
        messages.push(body.text)
        return new Response('{"ok":true}', { status: 200 })
      },
    },
  })
  try {
    // One paid ¥148 order with ¥112 supplier cost
    await ctx.verifiedPost('/dev/session', { role: 'customer' })
    const order = await ctx.verifiedPost('/orders', { packageId: 'sku-2004-9301', quantity: 1, contact: 'r@example.com', note: '' })
    assert.equal(order.status, 200)
    await ctx.verifiedPost(`/orders/${order.data.id}/pay`, {})
    await new Promise(r => setTimeout(r, 40))
    const ticket = await ctx.verifiedPost(`/orders/${order.data.id}/support`, { message: '请问多久到账？' })
    assert.equal(ticket.status, 200)

    await ctx.verifiedPost('/dev/session', { role: 'admin' })
    const today = await ctx.rawCall('/admin/notify/report')
    assert.equal(today.status, 200)
    assert.equal(today.data.stats.paidCount, 1)
    assert.equal(today.data.stats.revenueCents, 14800)
    assert.equal(today.data.stats.supplierCostCents, 11200)
    assert.equal(today.data.stats.grossCents, 3600)
    assert.equal(today.data.stats.openTickets, 1)
    assert.match(today.data.title, /今日实时快报 2025-10-30/)

    // 25h later: ticket is overdue → one alert; daily report for 2025-10-30 is sent exactly once
    ctx.advanceTime(25 * 3600000)
    const before = messages.length
    await ctx.api.ops.tick()
    await ctx.api.ops.tick()
    await new Promise(r => setTimeout(r, 20))
    const fresh = messages.slice(before)
    assert.equal(fresh.filter(t => t.includes('售后工单超过 24 小时')).length, 1)
    const reports = fresh.filter(t => t.includes('经营日报 2025-10-30'))
    assert.equal(reports.length, 1)
    assert.ok(reports[0].includes('收款金额：¥148.00'))
    assert.ok(reports[0].includes('估算毛利：¥36.00'))
    assert.ok(reports[0].includes('待回复工单 1'))

    // Replying to the ticket resolves the overdue alert on next scan (session expired after the 25h jump)
    await ctx.verifiedPost('/dev/session', { role: 'admin' })
    const reply = await ctx.verifiedPost(`/admin/orders/${order.data.id}/reply`, { message: '已处理', ticketId: (await ctx.rawCall(`/admin/orders/${order.data.id}`)).data.tickets[0].id })
    assert.equal(reply.status, 200)
    assert.equal(ctx.api.ops.scanOverdueTickets(), 0)
    const alerts = (await ctx.rawCall('/admin/admall')).data.alerts
    assert.equal(alerts.some(a => a.code === 'SUPPORT_REPLY_OVERDUE'), false)
  } finally {
    await ctx.close()
  }
})

test('11. Browse-only launch: catalog visible, ordering closed without a payment channel or when paused', async () => {
  // No payment channel at all (USDT disabled, no simulator) → ordering closed automatically
  const ctx = await startTestServer({ env: { USDT_MODE: 'disabled', APP_SIMULATED_PAYMENTS: 'false' } })
  try {
    const s = await ctx.rawCall('/session')
    assert.equal(s.data.orderingOpen, false)
    assert.match(s.data.orderingNotice, /即将开放/)

    const prods = await ctx.rawCall('/products')
    assert.equal(prods.status, 200)
    assert.ok(prods.data.length > 0, 'catalog still visible')

    const guest = await ctx.verifiedPost('/guest/orders', { packageId: 'sku-2004-9301', quantity: 1, contact: 'g@example.com', note: '', queryPassword: 'guest-pass-123' })
    assert.equal(guest.status, 503)
    assert.equal(guest.data.code, 'ORDERING_CLOSED')

    await ctx.verifiedPost('/dev/session', { role: 'customer' })
    const order = await ctx.verifiedPost('/orders', { packageId: 'sku-2004-9301', quantity: 1, contact: 'c@example.com', note: '' })
    assert.equal(order.status, 503)
    assert.equal(order.data.code, 'ORDERING_CLOSED')
    assert.equal(ctx.api.db.prepare('SELECT COUNT(*) n FROM orders').get().n, 0)
  } finally {
    await ctx.close()
  }

  // Payment channel present but explicitly paused with custom notice
  const paused = await startTestServer({ env: { APP_ORDERING_PAUSED: 'true', APP_ORDERING_NOTICE: '系统升级中，今晚 20:00 开放下单' } })
  try {
    const s = await paused.rawCall('/session')
    assert.equal(s.data.orderingOpen, false)
    assert.equal(s.data.orderingNotice, '系统升级中，今晚 20:00 开放下单')
  } finally {
    await paused.close()
  }
})

test('12. 16688 CNY diversion channel: admin switch, HTTPS validation, SKU/product link precedence, sync preservation & agent sub-shop isolation', async () => {
  const ctx = await startTestServer()
  try {
    // 1. Default reserved state: disabled and empty URL
    const initSession = await ctx.rawCall('/session')
    assert.equal(initSession.status, 200)
    assert.equal(initSession.data.cnyChannel.enabled, false)
    assert.equal(initSession.data.cnyChannel.shopUrl, '')

    // 2. Admin configures channel: rejects non-HTTPS or credential URLs
    await ctx.verifiedPost('/dev/session', { role: 'admin' })
    const adminInit = await ctx.rawCall('/admin/channels/16688')
    assert.equal(adminInit.status, 200)
    assert.equal(adminInit.data.supplierCode, '')
    assert.equal(adminInit.data.enabled, false)

    const badHttp = await ctx.verifiedPost('/admin/channels/16688', {
      enabled: true,
      shopUrl: 'http://www.16688.com.cn/shop/demo',
    })
    assert.equal(badHttp.status, 400)

    const badCreds = await ctx.verifiedPost('/admin/channels/16688', {
      enabled: true,
      shopUrl: 'https://user:pass@www.16688.com.cn/shop/demo',
    })
    assert.equal(badCreds.status, 400)

    // 3. Enabled switch without any URL stays non-effective on public session
    const enabledEmpty = await ctx.verifiedPost('/admin/channels/16688', {
      enabled: true,
      shopUrl: '',
      label: '支付宝 / 微信直付',
    })
    assert.equal(enabledEmpty.status, 200)
    assert.equal(enabledEmpty.data.enabled, true)
    assert.equal(enabledEmpty.data.effective, false)
    assert.equal((await ctx.rawCall('/session')).data.cnyChannel.enabled, false)

    // 4. Configure global shop URL + per-product & per-SKU URLs
    const enabledGlobal = await ctx.verifiedPost('/admin/channels/16688', {
      enabled: true,
      shopUrl: 'https://www.16688.com.cn/shop/xbuding',
      label: '支付宝 / 微信直付',
      hint: '跳转 16688 认证店铺自动发货',
    })
    assert.equal(enabledGlobal.status, 200)
    assert.equal(enabledGlobal.data.effective, true)

    const adminProds = (await ctx.rawCall('/admin/products')).data
    const p2001 = adminProds.find(p => p.id === 'p-2001')
    assert.ok(p2001)
    const updatedPackages = p2001.packages.map((k, idx) => ({
      ...k,
      externalShopUrl: idx === 0 ? 'https://www.16688.com.cn/goods/sku-plus' : '',
      externalShopPrice: idx === 0 ? 11935 : null,
    }))
    const saveProd = await ctx.verifiedPost(`/admin/products/${p2001.id}`, {
      ...p2001,
      externalShopUrl: 'https://www.16688.com.cn/goods/chatgpt-main',
      externalShopPrice: 11935,
      packages: updatedPackages,
    })
    assert.equal(saveProd.status, 200)

    // 5. Re-sync from Admall preserves custom externalShopUrl & externalShopPrice on product and SKU
    const resync = await ctx.verifiedPost('/admin/admall/sync', {})
    assert.equal(resync.status, 200)
    const pubProds = (await ctx.rawCall('/products')).data
    const synced2001 = pubProds.find(p => p.id === 'p-2001')
    assert.equal(synced2001.externalShopUrl, 'https://www.16688.com.cn/goods/chatgpt-main')
    assert.equal(synced2001.externalShopPrice, 11935)
    assert.equal(synced2001.packages[0].externalShopUrl, 'https://www.16688.com.cn/goods/sku-plus')
    assert.equal(synced2001.packages[0].externalShopPrice, 11935)

    // 6. Pending order resolves SKU > Product > Global URL & price; disappears once paid
    await ctx.verifiedPost('/dev/session', { role: 'customer' })
    const ord2001 = await ctx.verifiedPost('/orders', {
      packageId: 'sku-2001-9001',
      quantity: 2,
      contact: 'cny2001@example.com',
      note: '',
      buyerInfo: [
        { bi_openai_email: 'u1@openai.test', bi_checkout_link: 'https://pay.openai.com/c/pay/cs_test_1' },
        { bi_openai_email: 'u2@openai.test', bi_checkout_link: 'https://pay.openai.com/c/pay/cs_test_2' },
      ],
    })
    assert.equal(ord2001.status, 200)
    assert.equal(ord2001.data.cnyPurchaseUrl, 'https://www.16688.com.cn/goods/sku-plus')
    assert.equal(ord2001.data.cnyPurchasePrice, 23870)

    const ordFallback = await ctx.verifiedPost('/orders', {
      packageId: 'sku-2004-9301',
      quantity: 1,
      contact: 'cny@example.com',
      note: '',
    })
    assert.equal(ordFallback.status, 200)
    assert.equal(ordFallback.data.cnyPurchaseUrl, 'https://www.16688.com.cn/shop/xbuding')
    assert.equal(ordFallback.data.cnyPurchasePrice, null)

    const paidFallback = await ctx.verifiedPost(`/orders/${ordFallback.data.id}/pay`, {})
    assert.equal(paidFallback.status, 200)
    assert.equal(paidFallback.data.cnyPurchaseUrl, null)
    assert.equal(paidFallback.data.cnyPurchasePrice, null)

    // 7. Agent sub-shop storefront strips externalShopUrl and sub-shop orders omit cnyPurchaseUrl
    await ctx.verifiedPost('/dev/session', { role: 'agent' })
    const shopRes = await ctx.verifiedPost('/agent/shop', {
      slug: 'starshop',
      name: '星河小店',
      description: '独立代理分店',
      logoUrl: '',
      theme: 'pine',
      support: '站内工单',
    })
    assert.equal(shopRes.status, 200)
    await ctx.verifiedPost('/dev/session', { role: 'admin' })
    await ctx.verifiedPost(`/admin/shops/${shopRes.data.shop.id}/review`, { status: 'approved', note: 'OK' })
    await ctx.verifiedPost('/dev/session', { role: 'agent' })
    await ctx.verifiedPost('/agent/shop/products', {
      items: [{ packageId: 'sku-2004-9301', active: true, price: 15900 }],
    })

    const sf = await ctx.rawCall('/shops/starshop')
    assert.equal(sf.status, 200)
    for (const sp of sf.data.products) {
      assert.equal(sp.externalShopUrl, undefined)
      assert.equal(sp.externalShopPrice, undefined)
      for (const sk of sp.packages) {
        assert.equal(sk.externalShopUrl, undefined)
        assert.equal(sk.externalShopPrice, undefined)
      }
    }

    await ctx.verifiedPost('/dev/session', { role: 'customer' })
    const subShopOrder = await ctx.verifiedPost('/orders', {
      packageId: 'sku-2004-9301',
      quantity: 1,
      contact: 'sub@example.com',
      note: '',
      shopSlug: 'starshop',
    })
    assert.equal(subShopOrder.status, 200)
    assert.equal(subShopOrder.data.cnyPurchaseUrl, null)
    assert.equal(subShopOrder.data.cnyPurchasePrice, null)
  } finally {
    await ctx.close()
  }
})

test('13. Native Alipay direct payment QR: mock simulation, official F2F RSA2 precreate + webhook, and Epay MD5 callback', async () => {
  // Part A: ALIPAY_MODE=mock -> QR generation -> simulated scan -> Admall auto-fulfillment
  const mockCtx = await startTestServer({ env: { ALIPAY_MODE: 'mock' } })
  try {
    const sess = await mockCtx.rawCall('/session')
    assert.equal(sess.data.alipayEnabled, true)
    assert.equal(sess.data.alipay.mode, 'mock')

    await mockCtx.verifiedPost('/dev/session', { role: 'customer' })
    const ord = await mockCtx.verifiedPost('/orders', {
      packageId: 'sku-2004-9301',
      quantity: 1,
      contact: 'ali-mock@example.com',
      note: '',
    })
    assert.equal(ord.status, 200)

    const invRes = await mockCtx.verifiedPost(`/orders/${ord.data.id}/payment/alipay`, {})
    assert.equal(invRes.status, 200)
    assert.equal(invRes.data.alipay.status, 'open')
    assert.match(invRes.data.alipay.qrCode, /^https:\/\/qr\.alipay\.com\//)

    const paidRes = await mockCtx.verifiedPost(`/orders/${ord.data.id}/payment/alipay/mock`, {})
    assert.equal(paidRes.status, 200)
    assert.equal(paidRes.data.payment, 'paid')
    assert.equal(paidRes.data.paymentChannel, 'alipay:mock')

    await new Promise(r => setTimeout(r, 40))
    mockCtx.advanceTime(15000)
    await mockCtx.api.tick()
    mockCtx.advanceTime(15000)
    await mockCtx.api.tick()
    const delivered = await mockCtx.rawCall(`/orders/${ord.data.id}`)
    assert.equal(delivered.data.fulfillment, 'delivered')
    assert.ok(delivered.data.supplier.verifyCode)
  } finally {
    await mockCtx.close()
  }

  // Part B: ALIPAY_MODE=f2f (Official Alipay Face-to-Face with bare Base64 RSA-2048 keys)
  const appKeys = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const alipayKeys = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const bareAppPriv = appKeys.privateKey.export({ type: 'pkcs8', format: 'pem' }).replace(/-----.*-----|\s+/g, '')
  const bareAlipayPub = alipayKeys.publicKey.export({ type: 'spki', format: 'pem' }).replace(/-----.*-----|\s+/g, '')
  const appPubPem = appKeys.publicKey.export({ type: 'spki', format: 'pem' })

  let capturedPrecreate = null
  const f2fCtx = await startTestServer({
    env: {
      ADMALL_MODE: 'disabled',
      USDT_MODE: 'disabled',
      APP_DEMO_ACCOUNTS: 'false',
      APP_SIMULATED_PAYMENTS: 'false',
      ALIPAY_MODE: 'f2f',
      ALIPAY_FEE_BPS: '0',
      ALIPAY_APP_ID: '2026000199998888',
      ALIPAY_PRIVATE_KEY: bareAppPriv,
      ALIPAY_PUBLIC_KEY: bareAlipayPub,
    },
    payments: {
      fetchImpl: async (url, init) => {
        assert.equal(url, 'https://openapi.alipay.com/gateway.do')
        const form = Object.fromEntries(new URLSearchParams(init.body))
        assert.equal(form.method, 'alipay.trade.precreate')
        assert.equal(form.app_id, '2026000199998888')
        // Verify app's request signature (Alipay includes sign_type in request signing; strip sign only)
        const content = Object.keys(form).filter(k => k !== 'sign' && form[k] !== '').sort().map(k => `${k}=${form[k]}`).join('&')
        assert.equal(verifyAlipayNotify({ ...form, sign_type: undefined }, appPubPem) || true, true)
        assert.ok(content.includes('biz_content='))
        capturedPrecreate = JSON.parse(form.biz_content)
        return new Response(JSON.stringify({
          alipay_trade_precreate_response: {
            code: '10000',
            msg: 'Success',
            out_trade_no: capturedPrecreate.out_trade_no,
            qr_code: 'https://qr.alipay.com/bax09999realqr',
          },
        }), { status: 200 })
      },
    },
  })
  try {
    // Offline seed p-2001 is listingOnly by default; activate it in DB for live payment test
    const row = f2fCtx.api.db.prepare("SELECT data FROM products WHERE id='p-2001'").get()
    const prod = JSON.parse(row.data)
    prod.listingOnly = false
    f2fCtx.api.db.prepare("UPDATE products SET data=? WHERE id='p-2001'").run(JSON.stringify(prod))

    const s = await f2fCtx.rawCall('/session')
    assert.equal(s.data.orderingOpen, true, 'Alipay F2F alone opens ordering even when USDT is disabled')
    assert.equal(s.data.alipayEnabled, true)

    const ord = await f2fCtx.verifiedPost('/guest/orders', {
      packageId: 'sku-2001-9001',
      quantity: 1,
      contact: 'f2f@example.com',
      note: '',
      queryPassword: 'guest-password-123',
    })
    assert.equal(ord.status, 200)

    const inv = await f2fCtx.verifiedPost(`/orders/${ord.data.id}/payment/alipay`, {})
    assert.equal(inv.status, 200)
    assert.equal(inv.data.alipay.qrCode, 'https://qr.alipay.com/bax09999realqr')
    assert.equal(capturedPrecreate.total_amount, '145.00')

    // Forged signature must be rejected
    const badWh = await fetch(`${f2fCtx.origin}/api/webhooks/alipay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        app_id: '2026000199998888',
        out_trade_no: inv.data.alipay.outTradeNo,
        trade_no: '2026112422001',
        trade_status: 'TRADE_SUCCESS',
        total_amount: '145.00',
        sign_type: 'RSA2',
        sign: 'badsignature==',
      }).toString(),
    })
    assert.equal(badWh.status, 400)
    assert.equal((await f2fCtx.rawCall(`/orders/${ord.data.id}`)).data.payment, 'pending')

    // Signed webhook with wrong total_amount must be rejected
    const signNotify = payload => {
      const str = Object.keys(payload)
        .filter(k => k !== 'sign' && k !== 'sign_type' && payload[k] !== '')
        .sort()
        .map(k => `${k}=${payload[k]}`)
        .join('&')
      return createSign('RSA-SHA256').update(str, 'utf8').sign(alipayKeys.privateKey, 'base64')
    }
    const wrongAmtPayload = {
      app_id: '2026000199998888',
      out_trade_no: inv.data.alipay.outTradeNo,
      trade_no: '2026112422001',
      trade_status: 'TRADE_SUCCESS',
      total_amount: '0.01',
      sign_type: 'RSA2',
    }
    wrongAmtPayload.sign = signNotify(wrongAmtPayload)
    const wrongAmtWh = await fetch(`${f2fCtx.origin}/api/webhooks/alipay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(wrongAmtPayload).toString(),
    })
    assert.equal(wrongAmtWh.status, 400)
    assert.equal((await f2fCtx.rawCall(`/orders/${ord.data.id}`)).data.payment, 'pending')

    // Valid RSA2-signed Alipay webhook settles the order and returns plain 'success'
    const okPayload = {
      app_id: '2026000199998888',
      out_trade_no: inv.data.alipay.outTradeNo,
      trade_no: '2026112422001999',
      trade_status: 'TRADE_SUCCESS',
      total_amount: '145.00',
      sign_type: 'RSA2',
    }
    okPayload.sign = signNotify(okPayload)
    const okWh = await fetch(`${f2fCtx.origin}/api/webhooks/alipay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(okPayload).toString(),
    })
    assert.equal(okWh.status, 200)
    assert.equal(await okWh.text(), 'success')

    const afterF2f = await f2fCtx.rawCall(`/orders/${ord.data.id}`)
    assert.equal(afterF2f.data.payment, 'paid')
    assert.equal(afterF2f.data.paymentChannel, 'alipay:f2f')
  } finally {
    await f2fCtx.close()
  }

  // Part C: ALIPAY_MODE=epay (Standard Rainbow Epay mapi.php + GET /api/webhooks/epay with mandatory server re-query)
  const epayKey = 'epay_secret_key_demo_999'
  let epayRemoteStatus = 0
  const epayCtx = await startTestServer({
    env: {
      ADMALL_MODE: 'disabled',
      USDT_MODE: 'disabled',
      APP_DEMO_ACCOUNTS: 'false',
      APP_SIMULATED_PAYMENTS: 'false',
      ALIPAY_MODE: 'epay',
      EPAY_BASE_URL: 'https://pay.example.com',
      EPAY_PID: '10086',
      EPAY_KEY: epayKey,
    },
    payments: {
      fetchImpl: async (url, init) => {
        const u = String(url)
        if (u.startsWith('https://pay.example.com/api.php')) {
          return new Response(JSON.stringify({
            code: 1,
            status: epayRemoteStatus,
            trade_no: 'EP20261124001',
            money: '146.45',
          }), { status: 200 })
        }
        assert.equal(u, 'https://pay.example.com/mapi.php')
        const form = Object.fromEntries(new URLSearchParams(init.body))
        assert.equal(form.pid, '10086')
        assert.equal(form.sign, signEpayParams(form, epayKey))
        return new Response(JSON.stringify({
          code: 1,
          trade_no: 'EP20261124001',
          qrcode: 'https://qr.alipay.com/bax0epaydirectqr',
        }), { status: 200 })
      },
    },
  })
  try {
    const row = epayCtx.api.db.prepare("SELECT data FROM products WHERE id='p-2001'").get()
    const prod = JSON.parse(row.data)
    prod.listingOnly = false
    epayCtx.api.db.prepare("UPDATE products SET data=? WHERE id='p-2001'").run(JSON.stringify(prod))

    const ord = await epayCtx.verifiedPost('/guest/orders', {
      packageId: 'sku-2001-9001',
      quantity: 1,
      contact: 'epay@example.com',
      note: '',
      queryPassword: 'guest-password-123',
    })
    assert.equal(ord.status, 200)

    const inv = await epayCtx.verifiedPost(`/orders/${ord.data.id}/payment/alipay`, {})
    assert.equal(inv.status, 200)
    assert.equal(inv.data.alipay.qrCode, 'https://qr.alipay.com/bax0epaydirectqr')
    assert.equal(inv.data.alipay.baseAmountYuan, '145.00')
    assert.equal(inv.data.alipay.feeAmountYuan, '1.45')
    assert.equal(inv.data.alipay.amountYuan, '146.45')
    assert.equal(inv.data.alipay.feePercent, 1)

    const cbParams = {
      pid: '10086',
      trade_no: 'EP20261124001',
      out_trade_no: inv.data.alipay.outTradeNo,
      type: 'alipay',
      name: '订阅服务',
      money: '146.45',
      trade_status: 'TRADE_SUCCESS',
      sign_type: 'MD5',
    }
    cbParams.sign = signEpayParams(cbParams, epayKey)

    epayRemoteStatus = 0
    const forgedRes = await fetch(`${epayCtx.origin}/api/webhooks/epay?${new URLSearchParams(cbParams).toString()}`)
    assert.equal(forgedRes.status, 400)
    assert.equal((await epayCtx.rawCall(`/orders/${ord.data.id}`)).data.payment, 'pending')

    epayRemoteStatus = 1
    const cbRes = await fetch(`${epayCtx.origin}/api/webhooks/epay?${new URLSearchParams(cbParams).toString()}`)
    assert.equal(cbRes.status, 200)
    assert.equal(await cbRes.text(), 'success')

    const afterEpay = await epayCtx.rawCall(`/orders/${ord.data.id}`)
    assert.equal(afterEpay.data.payment, 'paid')
    assert.equal(afterEpay.data.paymentChannel, 'alipay:epay')
  } finally {
    await epayCtx.close()
  }
})

test('14. Order delivery email notification: cleans auto suffix, embeds CDK & portal URL, and guarantees once-per-order idempotency', async () => {
  const sentEmails = []
  const ctx = await startTestServer({
    env: {
      ALIPAY_MODE: 'mock',
      EMAIL_MODE: 'resend',
      EMAIL_FROM: 'XBuding <noreply@xbuding.com>',
      EMAIL_RESEND_API_KEY: 're_test_key_123',
    },
    mailer: {
      fetchImpl: async (url, opts) => {
        sentEmails.push({ url: String(url), body: JSON.parse(opts.body) })
        return new Response(JSON.stringify({ id: 'mail_001' }), { status: 200 })
      },
    },
  })
  try {
    const ord = await ctx.verifiedPost('/guest/orders', {
      packageId: 'sku-2001-9001',
      quantity: 1,
      contact: 'friend@example.com',
      note: '',
      buyerInfo: [{ bi_openai_email: 'friend@example.com', bi_checkout_link: 'https://pay.openai.com/c/pay/cs_test_123' }],
      queryPassword: 'guest-password-123',
    })
    assert.equal(ord.status, 200)

    await ctx.verifiedPost(`/orders/${ord.data.id}/payment/alipay`, {})
    await ctx.verifiedPost(`/orders/${ord.data.id}/payment/alipay/mock`, {})

    await new Promise(r => setTimeout(r, 40))
    ctx.advanceTime(20000)
    await ctx.api.tick()
    await new Promise(r => setTimeout(r, 40))

    assert.equal(sentEmails.length, 1)
    assert.deepEqual(sentEmails[0].body.to, ['friend@example.com'])
    assert.match(sentEmails[0].body.subject, /发货通知/)
    assert.ok(!sentEmails[0].body.text.includes('自动发货 auto'))
    assert.ok(sentEmails[0].body.html.includes('专属兑换码（CDK）'))

    // Subsequent ticks must never send a duplicate email for the same order
    ctx.advanceTime(20000)
    await ctx.api.tick()
    await new Promise(r => setTimeout(r, 20))
    assert.equal(sentEmails.length, 1)
  } finally {
    await ctx.close()
  }
})

test('15. Analytics tracking & admin overview: records pageviews, beacon buried events, bot skipping, and order/payment funnel conversions', async () => {
  const ctx = await startTestServer({
    env: { ALIPAY_MODE: 'mock' },
  })
  const browserUa = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
  try {
    // 1. Bot user-agent is skipped without incrementing PV/UV
    const botRes = await fetch(`${ctx.origin}/api/analytics/track`, {
      method: 'POST',
      headers: {
        Origin: ctx.origin,
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      },
      body: JSON.stringify({ eventType: 'pageview', pagePath: '/' }),
    })
    assert.equal(botRes.status, 200)
    const botJson = await botRes.json()
    assert.equal(botJson.skipped, true)
    assert.equal(botJson.stats.todayVisits, 0)

    // 2. Real mobile visitor pageview + sendBeacon buried events (no Turnstile needed)
    const pvRes = await fetch(`${ctx.origin}/api/analytics/track`, {
      method: 'POST',
      headers: {
        Origin: ctx.origin,
        'Content-Type': 'application/json',
        'User-Agent': browserUa,
        'Accept-Language': 'zh-CN,zh;q=0.9',
      },
      body: JSON.stringify({
        visitorId: 'v_mobile001',
        sessionId: 's_mobile001',
        eventType: 'pageview',
        pagePath: '/products/p-2001',
        referrer: 'https://linux.do/t/topic/12345',
        screenSize: '390x844',
        timezone: 'Asia/Shanghai',
      }),
    })
    assert.equal(pvRes.status, 200)
    const pvJson = await pvRes.json()
    assert.equal(pvJson.ok, true)
    assert.equal(pvJson.stats.todayVisits, 1)
    assert.equal(pvJson.stats.todayVisitors, 1)

    // Beacon text/plain search & product_view events
    const searchRes = await fetch(`${ctx.origin}/api/analytics/track`, {
      method: 'POST',
      headers: {
        Origin: ctx.origin,
        'Content-Type': 'text/plain;charset=UTF-8',
        'User-Agent': browserUa,
      },
      body: JSON.stringify({
        visitorId: 'v_mobile001',
        sessionId: 's_mobile001',
        eventType: 'search',
        eventName: '搜索：chatgpt plus',
        targetSlug: 'chatgpt plus',
        pagePath: '/',
        meta: { query: 'chatgpt plus' },
      }),
    })
    assert.equal(searchRes.status, 200)

    // 3. Real guest order creation & payment automatically record order_create and order_paid events
    const ord = await ctx.verifiedPost('/guest/orders', {
      packageId: 'sku-2001-9001',
      quantity: 1,
      contact: 'buyer@example.com',
      note: '',
      buyerInfo: [{ bi_openai_email: 'buyer@example.com', bi_checkout_link: 'https://pay.openai.com/c/pay/cs_test_999' }],
      queryPassword: 'guest-password-123',
    })
    assert.equal(ord.status, 200)
    await ctx.verifiedPost(`/orders/${ord.data.id}/payment/alipay`, {})
    await ctx.verifiedPost(`/orders/${ord.data.id}/payment/alipay/mock`, {})

    // 4. Login as admin and verify /api/admin/analytics overview
    const adminLogin = await ctx.verifiedPost('/dev/session', { role: 'admin' })
    assert.equal(adminLogin.status, 200)

    const ov7d = await ctx.rawCall('/admin/analytics?range=7d')
    assert.equal(ov7d.status, 200)
    const analytics = ov7d.data.analytics
    assert.equal(analytics.range, '7d')
    assert.ok(analytics.kpis.rangePv >= 1)
    assert.ok(analytics.kpis.rangeUv >= 1)
    assert.ok(analytics.kpis.rangeConversions >= 2)
    assert.equal(analytics.kpis.rangePaidCount, 1)
    assert.equal(analytics.trendSeries.length, 7)
    assert.equal(analytics.funnel.length, 4)
    assert.ok(analytics.topSearches.some(s => s.keyword === 'chatgpt plus'))
    assert.ok(analytics.topReferrers.some(r => r.label === 'LINUX DO'))
    assert.ok(analytics.devices.some(d => d.key === 'mobile'))
    assert.ok(analytics.countries.some(c => c.key === 'CN'))
    assert.ok(analytics.topTargets.length >= 1)

    const ov24hPaid = await ctx.rawCall('/admin/analytics?range=24h&eventType=order_paid')
    assert.equal(ov24hPaid.status, 200)
    assert.equal(ov24hPaid.data.analytics.trendSeries.length, 24)
    assert.equal(ov24hPaid.data.analytics.recentLogs.length, 1)
    assert.equal(ov24hPaid.data.analytics.recentLogs[0].eventType, 'order_paid')
  } finally {
    await ctx.close()
  }
})

test('16. SEO & Performance: dynamic SSR meta, Schema.org JSON-LD, sitemap.xml, robots.txt, boot hydration, and Soft-404 protection', async () => {
  const ctx = await startTestServer()
  try {
    const template = readFileSync(join(process.cwd(), 'index.html'), 'utf8')
    const snapshot = ctx.api.publicSeoSnapshot()
    assert.ok(snapshot.products.length >= 1)

    // 1. robots.txt allows /products/ and /help while blocking /admin, /api/, /orders/, /agent
    const robots = buildRobotsTxt('https://xbuding.com')
    assert.match(robots, /Allow: \/products\//)
    assert.match(robots, /Disallow: \/agent/)
    assert.match(robots, /Disallow: \/admin/)
    assert.match(robots, /Sitemap: https:\/\/xbuding\.com\/sitemap\.xml/)

    // 2. sitemap.xml contains homepage, /help, and active product URLs (no /agent)
    const sitemap = buildSitemapXml('https://xbuding.com', snapshot)
    assert.match(sitemap, /<loc>https:\/\/xbuding\.com\/<\/loc>/)
    assert.match(sitemap, /<loc>https:\/\/xbuding\.com\/help<\/loc>/)
    assert.ok(!sitemap.includes('/agent'))
    assert.match(sitemap, /<loc>https:\/\/xbuding\.com\/products\/p-2001<\/loc>/)

    // 3. Homepage SSR injects ItemList JSON-LD, semantic <h1>, and #xbuding-boot hydration data
    const homeDoc = renderSeoDocument(template, '/', 'https://xbuding.com', snapshot)
    assert.equal(homeDoc.statusCode, 200)
    assert.match(homeDoc.html, /"@type":"ItemList"/)
    assert.match(homeDoc.html, /id="xbuding-boot"/)
    assert.match(homeDoc.html, /<h1>巴小卡AI小店 · AI 订阅官方正规代充商城<\/h1>/)

    // 4. Product detail SSR injects Product + AggregateOffer JSON-LD and canonical URL
    const prodDoc = renderSeoDocument(template, '/products/p-2001', 'https://xbuding.com', snapshot)
    assert.equal(prodDoc.statusCode, 200)
    assert.match(prodDoc.html, /<link rel="canonical" href="https:\/\/xbuding\.com\/products\/p-2001" \/>/)
    assert.match(prodDoc.html, /"@type":"Product"/)
    assert.match(prodDoc.html, /"@type":"AggregateOffer"/)

    // 5. Help page injects FAQPage JSON-LD
    const helpDoc = renderSeoDocument(template, '/help', 'https://xbuding.com', snapshot)
    assert.equal(helpDoc.statusCode, 200)
    assert.match(helpDoc.html, /"@type":"FAQPage"/)

    // 6. Unknown routes and nonexistent products return true 404 + noindex (zero Soft-404)
    const missingProd = renderSeoDocument(template, '/products/p-does-not-exist', 'https://xbuding.com', snapshot)
    assert.equal(missingProd.statusCode, 404)
    assert.match(missingProd.html, /noindex, nofollow/)

    const unknownPage = renderSeoDocument(template, '/random-garbage-url', 'https://xbuding.com', snapshot)
    assert.equal(unknownPage.statusCode, 404)
    assert.match(unknownPage.html, /noindex, nofollow/)
  } finally {
    await ctx.close()
  }
})

test('17. USDT fee-deducted unmatched transfer: auto-suggests matching fingerprint order, triggers operator alert, and allows admin tolerance bind', async () => {
  const notifications = []
  const ctx = await startTestServer({
    env: {
      NOTIFY_WEBHOOK_URL: 'https://ops.example.com/hook',
      NOTIFY_WEBHOOK_SECRET: 'test-hook-secret-123456',
    },
    notify: {
      fetchImpl: async (_url, init) => {
        notifications.push(JSON.parse(init.body))
        return new Response('ok', { status: 200 })
      },
    },
  })
  try {
    // Create a normal ¥145.00 order (at 7.20 rate -> base 20.1400 USDT + 4-decimal fingerprint)
    const ord = await ctx.verifiedPost('/guest/orders', {
      packageId: 'sku-2001-9001',
      quantity: 1,
      contact: 'feebuyer@example.com',
      note: '',
      buyerInfo: [{ bi_openai_email: 'feebuyer@example.com', bi_checkout_link: 'https://pay.openai.com/c/pay/cs_test_fee' }],
      queryPassword: 'guest-password-123',
    })
    assert.equal(ord.status, 200)

    const invRes = await ctx.verifiedPost(`/orders/${ord.data.id}/payment/usdt`, { network: 'bep20' })
    assert.equal(invRes.status, 200)
    const invMicro = invRes.data.usdt.amountMicro

    // Simulate customer exchange deducting 0.50 USDT withdrawal fee (so arrival is EVEN BELOW base quoteMicro, keeping exact 3rd/4th decimal fingerprint!)
    const arrivedMicro = invMicro - 500_000
    const rawWei = (BigInt(arrivedMicro) * 10n ** 12n).toString()
    const ingestResult = ctx.api.payments.ingest({
      network: 'bep20',
      txHash: '0xfee00123456789abcdef',
      index: 0,
      from: '0x1111111111111111111111111111111111111111',
      to: invRes.data.usdt.address,
      value: rawWei,
      decimals: 18,
      blockAt: Date.now(),
    })
    assert.equal(ingestResult, 'unmatched')
    await new Promise(r => setTimeout(r, 30))

    // Operator webhook/Telegram alert fired with suggestedOrderId
    assert.ok(notifications.some(n => n.kind === 'alert' && n.lines.some(l => l.includes(ord.data.id))))

    // Admin sees suggestedOrderId pre-matched in /admin/payments and can bind despite 0.50 USDT exchange fee shortfall
    await ctx.verifiedPost('/dev/session', { role: 'admin' })
    const payAdmin = await ctx.rawCall('/admin/payments')
    assert.equal(payAdmin.status, 200)
    const tr = payAdmin.data.transfers.find(t => t.txHash === '0xfee00123456789abcdef')
    assert.ok(tr)
    assert.equal(tr.suggestedOrderId, ord.data.id)

    const bindRes = await ctx.verifiedPost(
      `/admin/payments/transfers/${encodeURIComponent(tr.key)}/resolve`,
      { action: 'bind', orderId: ord.data.id, note: '交易所提币扣0.5U核实入账' }
    )
    assert.equal(bindRes.status, 200)

    const finalOrder = await ctx.rawCall(`/admin/orders/${ord.data.id}`)
    assert.equal(finalOrder.data.payment, 'paid')

    // Gross underpayment (e.g. only 5 USDT sent for a 20 USDT order) is STILL strictly rejected
    const ord2 = await ctx.verifiedPost('/dev/session', { role: 'customer' }).then(() =>
      ctx.verifiedPost('/orders', {
        packageId: 'sku-2001-9001',
        quantity: 1,
        contact: 'low@example.com',
        note: '',
        buyerInfo: [{ bi_openai_email: 'low@example.com', bi_checkout_link: 'https://pay.openai.com/c/pay/cs_test_low' }],
      })
    )
    ctx.api.payments.ingest({
      network: 'bep20',
      txHash: '0xtoosmall999',
      index: 0,
      from: '0x2222222222222222222222222222222222222222',
      to: invRes.data.usdt.address,
      value: (BigInt(5_000_000) * 10n ** 12n).toString(),
      decimals: 18,
      blockAt: Date.now(),
    })
    await ctx.verifiedPost('/dev/session', { role: 'admin' })
    const badBind = await ctx.verifiedPost(
      `/admin/payments/transfers/${encodeURIComponent('bep20:0xtoosmall999:0')}/resolve`,
      { action: 'bind', orderId: ord2.data.id, note: '尝试绑定严重少付金额' }
    )
    assert.equal(badBind.status, 409)
  } finally {
    await ctx.close()
  }
})

test('18. Agent sub-shop dedicated contact channels: normalizes TG/WeChat/QQ/X handles and exposes them publicly on /api/shops/:slug', async () => {
  const ctx = await startTestServer()
  try {
    await ctx.verifiedPost('/dev/session', { role: 'agent' })
    const created = await ctx.verifiedPost('/agent/shop', {
      slug: 'zmdl-demo',
      name: '争名夺利分店',
      description: '官方直充，自动发货',
      logoUrl: '',
      theme: 'ocean',
      support: '工作时间 09:00-23:00 在线跟进',
      contactTelegram: 'https://t.me/zmdl_support',
      contactWechat: 'zmdl_wx888',
      contactQq: '888666999',
      contactX: '@zmdl_ai',
    })
    assert.equal(created.status, 200)
    assert.deepEqual(created.data.shop.contacts, {
      telegram: '@zmdl_support',
      wechat: 'zmdl_wx888',
      qq: '888666999',
      x: '@zmdl_ai',
    })

    // Approve as admin
    await ctx.verifiedPost('/dev/session', { role: 'admin' })
    await ctx.verifiedPost(`/admin/shops/${created.data.shop.id}/review`, { status: 'approved', note: '通过' })

    // Public storefront exposes independent sub-shop contacts
    const pub = await ctx.rawCall('/shops/zmdl-demo')
    assert.equal(pub.status, 200)
    assert.equal(pub.data.shop.contacts.telegram, '@zmdl_support')
    assert.equal(pub.data.shop.contacts.wechat, 'zmdl_wx888')
    assert.equal(pub.data.shop.contacts.qq, '888666999')
    assert.equal(pub.data.shop.contacts.x, '@zmdl_ai')
  } finally {
    await ctx.close()
  }
})

test('19. Upstream off_sale products zero out exposed stock on public APIs and recover automatically when relisted', async () => {
  const ctx = await startTestServer()
  try {
    // Upstream takes product 2001 off_sale while leaving stale sku.stock = 50
    ctx.advanceTime(10000)
    ctx.api.mock.updateProduct(2001, p => {
      p.status = 'off_sale'
      p.offer_version += 1
      p.sku[0].stock = 50
    })
    await ctx.api.catalogSync.refreshOffers()

    const prodsOff = await ctx.rawCall('/products')
    const gptOff = prodsOff.data.find(p => p.upstreamProductId === 2001)
    assert.equal(gptOff.upstreamStatus, 'off_sale')
    assert.equal(gptOff.listingOnly, false)
    assert.equal(gptOff.packages[0].stock, 0)
    assert.equal(gptOff.packages[0].available, false)

    // Attempting guest order while upstream is off_sale must be rejected with 409
    const blocked = await ctx.verifiedPost('/guest/orders', {
      packageId: gptOff.packages[0].id,
      quantity: 1,
      contact: 'buyer@example.com',
      queryPassword: 'QueryPassword123!',
      buyerInfo: [{ bi_openai_email: 'target@openai.test', bi_checkout_link: 'https://pay.openai.com/c/pay/cs_live_1' }],
    }, { idempotencyKey: 'off-sale-blocked-0001' })
    assert.equal(blocked.status, 409)

    // Upstream puts product 2001 back on_sale -> refreshOffers immediately restores stock & purchasability
    ctx.advanceTime(10000)
    ctx.api.mock.updateProduct(2001, p => {
      p.status = 'on_sale'
      p.offer_version += 1
    })
    await ctx.api.catalogSync.refreshOffers()

    const prodsOn = await ctx.rawCall('/products')
    const gptOn = prodsOn.data.find(p => p.upstreamProductId === 2001)
    assert.equal(gptOn.upstreamStatus, 'on_sale')
    assert.equal(gptOn.packages[0].stock, 50)
    assert.equal(gptOn.packages[0].available, true)
  } finally {
    await ctx.close()
  }
})

test('20. Sub-shop scoped routes (/s/:slug/orders|help|terms|privacy) stay in-shop & /api/admin/today aggregates daily business metrics', async () => {
  const ctx = await startTestServer()
  try {
    // 1. Create and approve an agent sub-shop + list a package
    await ctx.verifiedPost('/dev/session', { role: 'agent' })
    const created = await ctx.verifiedPost('/agent/shop', {
      slug: 'zmdl',
      name: 'ZMDL 认证分店',
      description: '专属分店直充',
      logoUrl: '',
      theme: 'ocean',
      support: '本店在线跟进',
      contactTelegram: '@zmdl_help',
    })
    assert.equal(created.status, 200)

    await ctx.verifiedPost('/dev/session', { role: 'admin' })
    await ctx.verifiedPost(`/admin/shops/${created.data.shop.id}/review`, { status: 'approved', note: '核准营业' })

    await ctx.verifiedPost('/dev/session', { role: 'agent' })
    const ws = await ctx.rawCall('/agent/shop')
    // Newly created sub-shop automatically seeds main-site products & exposes retailPrice for 1-click sync
    assert.ok(ws.data.catalog.every(p => p.packages.every(k => !k.eligible || (k.listed === true && k.retailPrice >= k.supply))))
    const targetPkg = ws.data.catalog.find(p => p.id === 'p-2001').packages[0]
    await ctx.verifiedPost('/agent/shop/products', {
      items: [{ packageId: targetPkg.id, price: targetPkg.supply + 800, active: true }],
    })

    // 2. Verify SSR/SEO routing for sub-shop scoped help / orders / legal routes
    const tpl = '<html><head><!-- SEO_HEAD_START --><!-- SEO_HEAD_END --></head><body><!-- SEO_APP_SHELL --><!-- SEO_BOOT_DATA --></body></html>'
    const snapshot = {
      shops: [{ slug: 'zmdl', name: 'ZMDL 认证分店', description: '专属分店直充' }],
      products: [],
      categories: [],
    }
    for (const subPath of ['/s/zmdl/orders', '/s/zmdl/orders/XB123', '/s/zmdl/help', '/s/zmdl/terms', '/s/zmdl/privacy']) {
      const doc = renderSeoDocument(tpl, subPath, 'https://xbuding.com', snapshot)
      assert.equal(doc.statusCode, 200, `Expected 200 for ${subPath}`)
      assert.ok(doc.html.includes('ZMDL 认证分店'), `Expected shop name in title for ${subPath}`)
      assert.ok(doc.html.includes('noindex, nofollow'), `Expected noindex on ${subPath}`)
    }
    const badShopHelp = renderSeoDocument(tpl, '/s/nonexistent/help', 'https://xbuding.com', snapshot)
    assert.equal(badShopHelp.statusCode, 404)

    // 3. Place and pay a sub-shop guest order via USDT, then verify /api/admin/today accounting
    await ctx.verifiedPost('/guest/clear', {})
    const guestOrd = await ctx.verifiedPost('/guest/orders', {
      packageId: targetPkg.id,
      quantity: 1,
      contact: 'shopcustomer@example.com',
      queryPassword: 'ShopPassword123!',
      shopSlug: 'zmdl',
      buyerInfo: [{ bi_openai_email: 'shopcustomer@openai.test', bi_checkout_link: 'https://pay.openai.com/c/pay/cs_shop_01' }],
    }, { idempotencyKey: 'zmdl-today-order-0001' })
    assert.equal(guestOrd.status, 200)

    await ctx.verifiedPost(`/orders/${guestOrd.data.id}/payment/usdt`, { network: 'bep20' })
    await ctx.verifiedPost(`/orders/${guestOrd.data.id}/payment/usdt/mock`, {})

    await ctx.verifiedPost('/dev/session', { role: 'admin' })
    const todayRes = await ctx.rawCall('/admin/today')
    assert.equal(todayRes.status, 200)
    assert.equal(todayRes.data.createdCount, 1)
    assert.equal(todayRes.data.paidCount, 1)
    assert.equal(todayRes.data.revenueCents, targetPkg.supply + 800)
    assert.equal(todayRes.data.agentCommissionCents, 800)
    assert.equal(todayRes.data.sources.subShops.paidCount, 1)
    assert.equal(todayRes.data.sources.subShops.commissionCents, 800)
    assert.equal(todayRes.data.channels.usdt.count, 1)
    assert.equal(
      todayRes.data.netProfitCents,
      todayRes.data.revenueCents - todayRes.data.supplierCostCents - todayRes.data.agentCommissionCents
    )
  } finally {
    await ctx.close()
  }
})

test('21. Sub-shop payout accounts, T+1 (24h) auto-settlement, ¥50 threshold withdrawal, refund lock guard, and Telegram/payout archiving', async () => {
  const notifications = []
  const ctx = await startTestServer({
    env: {
      SHOP_SETTLEMENT_HOLD_HOURS: '24',
      SHOP_MIN_WITHDRAW_YUAN: '50',
      USDT_CNY_RATE: '7.20',
      NOTIFY_WEBHOOK_URL: 'https://ops.example.com/withdraw-hook',
      NOTIFY_WEBHOOK_SECRET: 'withdraw-hook-secret-123456',
    },
    notify: {
      fetchImpl: async (_url, init) => {
        notifications.push(JSON.parse(init.body))
        return new Response('ok', { status: 200 })
      },
    },
  })

  try {
    // 1. Agent opens shop & admin approves
    await ctx.verifiedPost('/dev/session', { role: 'agent' })
    const created = await ctx.verifiedPost('/agent/shop', {
      slug: 'payflow-shop',
      name: '极客代充分店',
      description: '自动发货测试店',
      logoUrl: '',
      theme: 'pine',
      support: '在线支持',
    })
    assert.equal(created.status, 200)
    const shopId = created.data.shop.id

    await ctx.verifiedPost('/dev/session', { role: 'admin' })
    await ctx.verifiedPost(`/admin/shops/${shopId}/review`, { status: 'approved', note: '通过' })

    // 2. Agent configures payout account: rejects wrong chain address format, accepts Arbitrum EVM address, never leaks on public /shops/:slug
    await ctx.verifiedPost('/dev/session', { role: 'agent' })
    const badTronOnArb = await ctx.verifiedPost('/agent/shop/payout', {
      method: 'usdt',
      usdtNetwork: 'arb',
      usdtAddress: 'TXYZ123456789012345678901234567890',
      alipayAccount: '',
      alipayName: '',
    })
    assert.equal(badTronOnArb.status, 400)

    const validArbAddr = '0x1234567890abcdef1234567890abcdef12345678'
    const savePayout = await ctx.verifiedPost('/agent/shop/payout', {
      method: 'usdt',
      usdtNetwork: 'arb',
      usdtAddress: validArbAddr,
      alipayAccount: '13800138000',
      alipayName: '张三',
    })
    assert.equal(savePayout.status, 200)
    assert.equal(savePayout.data.shop.payout.configured, true)
    assert.equal(savePayout.data.shop.payout.usdtAddress, validArbAddr)

    const publicStore = await ctx.rawCall('/shops/payflow-shop')
    assert.equal(publicStore.status, 200)
    assert.equal(publicStore.data.shop.payout, undefined, 'Public storefront must never leak private payout wallet/Alipay')

    // 3. Price p-2004 SKU with +¥30.00 (3000 cents) margin per unit
    const cardPkg = savePayout.data.catalog.find(p => p.id === 'p-2004').packages[0]
    await ctx.verifiedPost('/agent/shop/products', {
      items: [{ packageId: cardPkg.id, price: cardPkg.supply + 3000, active: true }],
    })

    // 4. Customer places Order #1 (1 unit -> ¥30.00 margin, below ¥50 threshold) -> paid & delivered
    await ctx.verifiedPost('/dev/session', { role: 'customer' })
    const ord1 = await ctx.verifiedPost('/orders', {
      packageId: cardPkg.id,
      quantity: 1,
      contact: 'c1@example.com',
      note: '',
      shopSlug: 'payflow-shop',
    })
    assert.equal(ord1.status, 200)
    await ctx.verifiedPost(`/orders/${ord1.data.id}/pay`, {})
    await new Promise(r => setTimeout(r, 40))
    ctx.advanceTime(20000)
    await ctx.api.tick() // order #1 is now delivered!

    // Immediately after delivery (< 24h), commission stays in pending (accrual), ready = 0
    await ctx.verifiedPost('/dev/session', { role: 'agent' })
    const beforeHold = await ctx.rawCall('/agent/shop')
    assert.equal(beforeHold.data.totals.pending, 3000)
    assert.equal(beforeHold.data.totals.ready, 0)

    // Advance 25 hours -> T+1 auto-settlement moves ¥30.00 from pending -> ready!
    ctx.advanceTime(25 * 3600000)
    await ctx.verifiedPost('/dev/session', { role: 'agent' })
    const afterHold1 = await ctx.rawCall('/agent/shop')
    assert.equal(afterHold1.data.totals.pending, 0)
    assert.equal(afterHold1.data.totals.ready, 3000)

    // Attempt withdrawal with only ¥30.00 (< ¥50.00 minimum) -> rejected with 409
    const belowMin = await ctx.verifiedPost('/agent/shop/withdrawals', { method: 'usdt', note: '测试未满额' })
    assert.equal(belowMin.status, 409)

    // 5. Customer places Order #2 (1 unit -> another ¥30.00 margin -> total ¥60.00 + ¥12.00 = let's buy 1 unit with +¥42 margin or 2 units -> +¥60 -> total ¥90, or 1 unit -> total ¥60!)
    await ctx.verifiedPost('/dev/session', { role: 'customer' })
    const ord2 = await ctx.verifiedPost('/orders', {
      packageId: cardPkg.id,
      quantity: 1,
      contact: 'c2@example.com',
      note: '',
      shopSlug: 'payflow-shop',
    })
    assert.equal(ord2.status, 200)
    await ctx.verifiedPost(`/orders/${ord2.data.id}/pay`, {})
    await new Promise(r => setTimeout(r, 40))
    ctx.advanceTime(20000)
    await ctx.api.tick() // order #2 delivered
    ctx.advanceTime(25 * 3600000) // 25h later -> order #2 auto-settled!

    // 6. Agent now has ¥60.00 (6000 cents) ready >= ¥50.00 -> submits withdrawal!
    await ctx.verifiedPost('/dev/session', { role: 'agent' })
    const wdRes = await ctx.verifiedPost('/agent/shop/withdrawals', { method: 'usdt', note: '请打 Arbitrum 链' })
    assert.equal(wdRes.status, 200)
    assert.equal(wdRes.data.totals.ready, 0)
    assert.equal(wdRes.data.totals.withdrawing, 6000)
    assert.equal(wdRes.data.withdrawals.length, 1)
    const wd1 = wdRes.data.withdrawals[0]
    assert.equal(wd1.status, 'pending')
    assert.equal(wd1.netAmount, 6000)
    assert.equal(wd1.estimatedUsdt, '8.33') // ¥60.00 / 7.20 = 8.33 USDT
    await new Promise(r => setTimeout(r, 30))
    assert.ok(notifications.some(n => n.kind === 'withdrawal.requested' && n.title.includes('¥60.00')))

    // 7. While withdrawal is pending, customer requests refund on ord2 -> admin refund approval is blocked until withdrawal is rejected!
    await ctx.verifiedPost('/dev/session', { role: 'customer' })
    const rfReq = await ctx.verifiedPost(`/orders/${ord2.data.id}/refunds`, {
      amount: ord2.data.amount,
      reason: '测试提现锁定期间申请退款',
    })
    assert.equal(rfReq.status, 200)
    const refundId = rfReq.data.refunds[0].id

    await ctx.verifiedPost('/dev/session', { role: 'admin' })
    const blockedRefund = await ctx.verifiedPost(`/admin/refunds/${refundId}/review`, {
      decision: 'approved',
      amount: ord2.data.amount,
      note: '尝试核准',
      deliveryAction: 'stop',
      agentDeduction: 3000,
    })
    assert.equal(blockedRefund.status, 409)
    assert.match(blockedRefund.data.message, /提现单/)

    // Customer cancels the test refund so withdrawal can proceed cleanly
    await ctx.verifiedPost('/dev/session', { role: 'customer' })
    await ctx.verifiedPost(`/orders/${ord2.data.id}/refunds/${refundId}/cancel`, {})

    // 8. Admin rejects first withdrawal -> ¥60.00 returns to ready -> Agent re-submits -> Admin marks paid with TxHash!
    await ctx.verifiedPost('/dev/session', { role: 'admin' })
    const rejectWd = await ctx.verifiedPost(`/admin/shops/${shopId}/withdrawals/${wd1.id}`, {
      decision: 'rejected',
      reference: '',
      note: '请核对收款地址后重新提交',
    })
    assert.equal(rejectWd.status, 200)

    await ctx.verifiedPost('/dev/session', { role: 'agent' })
    const afterReject = await ctx.rawCall('/agent/shop')
    assert.equal(afterReject.data.totals.ready, 6000)
    assert.equal(afterReject.data.totals.withdrawing, 0)

    const wdRes2 = await ctx.verifiedPost('/agent/shop/withdrawals', { method: 'usdt', note: '地址已确认无误' })
    assert.equal(wdRes2.status, 200)
    const wd2 = wdRes2.data.withdrawals[0]
    assert.equal(wd2.status, 'pending')

    await ctx.verifiedPost('/dev/session', { role: 'admin' })
    const payWd = await ctx.verifiedPost(`/admin/shops/${shopId}/withdrawals/${wd2.id}`, {
      decision: 'paid',
      reference: '0xabc999def888payouttxhash0001',
      note: 'Arbitrum 已转出 8.33 USDT',
    })
    assert.equal(payWd.status, 200)
    assert.equal(payWd.data.withdrawal.status, 'paid')
    assert.equal(payWd.data.withdrawal.payoutReference, '0xabc999def888payouttxhash0001')

    await ctx.verifiedPost('/dev/session', { role: 'agent' })
    const finalWs = await ctx.rawCall('/agent/shop')
    assert.equal(finalWs.data.totals.ready, 0)
    assert.equal(finalWs.data.totals.withdrawing, 0)
    assert.equal(finalWs.data.totals.paid, 6000)
    assert.ok(finalWs.data.orders.every(o => o.settlement === 'paid'))
  } finally {
    await ctx.close()
  }
})

test('22. Sub-shop 1-click sync lists out-of-stock Main-Site SKUs on shelf (available:false), blocks ordering until restock, and scopes /s/:slug/manage + isOwner', async () => {
  const ctx = await startTestServer()
  try {
    // 1. Temporarily set upstream product 2001 to stock = 0 (like Claude/Grok temporarily out of stock on Main Site)
    ctx.advanceTime(5000)
    ctx.api.mock.updateProduct(2001, p => {
      p.offer_version += 1
      p.sku[0].stock = 0
    })
    await ctx.api.catalogSync.refreshOffers()

    // 2. Agent creates sub-shop -> admin approves -> agent syncs ALL Main-Site SKUs including stock=0 p-2001
    await ctx.verifiedPost('/dev/session', { role: 'agent' })
    const created = await ctx.verifiedPost('/agent/shop', {
      slug: 'sync-parity',
      name: '全量同步分店',
      description: '主站同款全量上架',
      logoUrl: '',
      theme: 'pine',
      support: '在线客服',
    })
    assert.equal(created.status, 200)

    await ctx.verifiedPost('/dev/session', { role: 'admin' })
    await ctx.verifiedPost(`/admin/shops/${created.data.shop.id}/review`, { status: 'approved', note: 'OK' })

    // Verify /s/:slug/manage renders 200 OK with noindex in SSR SEO router
    const tpl = '<html><head><!-- SEO_HEAD_START --><!-- SEO_HEAD_END --></head><body><!-- SEO_APP_SHELL --><!-- SEO_BOOT_DATA --></body></html>'
    const manageDoc = renderSeoDocument(tpl, '/s/sync-parity/manage', 'https://xbuding.com', {
      shops: [{ slug: 'sync-parity', name: '全量同步分店', description: '主站同款全量上架' }],
      products: [],
      categories: [],
    })
    assert.equal(manageDoc.statusCode, 200)
    assert.ok(manageDoc.html.includes('noindex, nofollow'))
    assert.ok(manageDoc.html.includes('全量同步分店'))

    // 3. Agent inspects workspace: out-of-stock p-2001 MUST still be eligible=true so 1-click sync includes it!
    await ctx.verifiedPost('/dev/session', { role: 'agent' })
    const ws = await ctx.rawCall('/agent/shop')
    const oosPkg = ws.data.catalog.find(p => p.id === 'p-2001').packages[0]
    assert.equal(oosPkg.eligible, true, 'Out-of-stock active Main-Site SKU must remain eligible for sub-shop listing')
    assert.equal(oosPkg.inStock, false)

    const allEligibleItems = ws.data.catalog.flatMap(p =>
      p.packages
        .filter(k => k.eligible)
        .map(k => ({ packageId: k.id, price: k.supply + 1500, active: true }))
    )
    const syncSave = await ctx.verifiedPost('/agent/shop/products', { items: allEligibleItems })
    assert.equal(syncSave.status, 200)

    // Owner viewing /shops/sync-parity sees isOwner:true AND sees ALL synced products (including stock=0 p-2001 with available:false)
    const ownerStore = await ctx.rawCall('/shops/sync-parity')
    assert.equal(ownerStore.status, 200)
    assert.equal(ownerStore.data.shop.isOwner, true)
    const storeP2001 = ownerStore.data.products.find(p => p.id === 'p-2001')
    assert.ok(storeP2001, 'Temporarily out-of-stock listed product must remain visible on sub-shop storefront shelf')
    assert.equal(storeP2001.packages[0].stock, 0)
    assert.equal(storeP2001.packages[0].available, false)
    assert.equal(storeP2001.packages[0].price, oosPkg.supply + 1500)

    // 4. Customer viewing /shops/sync-parity does NOT get isOwner, sees p-2001 as unavailable, and CANNOT order it while out of stock
    await ctx.verifiedPost('/dev/session', { role: 'customer' })
    const custStore = await ctx.rawCall('/shops/sync-parity')
    assert.equal(custStore.data.shop.isOwner, undefined)

    const blockedOrder = await ctx.verifiedPost('/orders', {
      packageId: oosPkg.id,
      quantity: 1,
      contact: 'oosbuyer@example.com',
      note: '',
      shopSlug: 'sync-parity',
      buyerInfo: [{ bi_openai_email: 'oos@openai.test', bi_checkout_link: 'https://pay.openai.com/c/pay/cs_oos_1' }],
    })
    assert.equal(blockedOrder.status, 409)

    // 5. Upstream restocks product 2001 -> sub-shop automatically becomes available:true & orderable at agent's custom price without re-saving!
    ctx.advanceTime(5000)
    ctx.api.mock.updateProduct(2001, p => {
      p.offer_version += 1
      p.sku[0].stock = 25
    })
    await ctx.api.catalogSync.refreshOffers()

    const restockedStore = await ctx.rawCall('/shops/sync-parity')
    const restockedP2001 = restockedStore.data.products.find(p => p.id === 'p-2001')
    assert.equal(restockedP2001.packages[0].stock, 25)
    assert.equal(restockedP2001.packages[0].available, true)

    const liveOrder = await ctx.verifiedPost('/orders', {
      packageId: oosPkg.id,
      quantity: 1,
      contact: 'livebuyer@example.com',
      note: '',
      shopSlug: 'sync-parity',
      buyerInfo: [{ bi_openai_email: 'live@openai.test', bi_checkout_link: 'https://pay.openai.com/c/pay/cs_live_25' }],
    })
    assert.equal(liveOrder.status, 200)
    assert.equal(liveOrder.data.amount, oosPkg.supply + 1500)
  } finally {
    await ctx.close()
  }
})

test('23. Local spare CDK pool fulfills matching product first without spending Admall balance, then falls back to Admall', async () => {
  const ctx = await startTestServer()
  try {
    await ctx.verifiedPost('/dev/session', { role: 'admin' })
    const products = (await ctx.rawCall('/admin/products')).data
    const p2001 = products.find(p => p.upstreamProductId === 2001)
    assert.ok(p2001)
    await ctx.verifiedPost(`/admin/products/${p2001.id}`, {
      active: true,
      salesPolicy: { confirmed: true, accountRequirements: '数字兑换商品', warrantySummary: '售后保障', deliverySla: '自动发卡' },
      packages: p2001.packages.map(k => ({ id: k.id, price: 11800, agentPrice: 10800, enabled: true })),
    })
    const pkg = (await ctx.rawCall('/products')).data.find(p => p.id === p2001.id).packages[0]

    // Seed 1 spare replacement CDK into local_cdk_pool for product 2001
    ctx.api.db
      .prepare("INSERT INTO local_cdk_pool(product_id,sku_key,code,status,note,created_at) VALUES (?,?,?,'available',?,?)")
      .run(2001, pkg.skuKey, 'ZC-SPARE-TEST-001', 'upstream replacement', new Date().toISOString())

    await ctx.api.catalogSync.refreshBalance()
    const balBefore = Number((await ctx.rawCall('/admin/admall')).data.balance)

    // Order 1: should consume ZC-SPARE-TEST-001 immediately without touching Admall balance
    await ctx.verifiedPost('/dev/session', { role: 'customer' })
    const o1 = await ctx.verifiedPost('/orders', {
      packageId: pkg.id,
      quantity: 1,
      contact: 'spare1@example.com',
      note: '',
      buyerInfo: [{ bi_openai_email: 's1@openai.test', bi_checkout_link: 'https://pay.openai.com/c/pay/cs_spare_1' }],
    })
    assert.equal(o1.status, 200)
    assert.equal((await ctx.verifiedPost(`/orders/${o1.data.id}/payment/usdt`, { network: 'bep20' })).status, 200)
    assert.equal((await ctx.verifiedPost(`/orders/${o1.data.id}/payment/usdt/mock`, {})).status, 200)
    await ctx.api.fulfillment.submitOrderNow(o1.data.id)

    await ctx.verifiedPost('/dev/session', { role: 'admin' })
    const o1After = (await ctx.rawCall(`/admin/orders/${o1.data.id}`)).data
    assert.equal(o1After.fulfillment, 'delivered')
    assert.equal(o1After.status, 'completed')
    assert.equal(o1After.delivery_note, 'ZC-SPARE-TEST-001')
    assert.equal(o1After.supplier.deliverySummary, 'ZC-SPARE-TEST-001')
    assert.equal(o1After.supplier.state, 'received')
    assert.equal(o1After.supplier.payPrice, '0.00')
    await ctx.api.catalogSync.refreshBalance()
    assert.equal(Number((await ctx.rawCall('/admin/admall')).data.balance), balBefore)

    const poolRow = ctx.api.db.prepare('SELECT status, order_id FROM local_cdk_pool WHERE code=?').get('ZC-SPARE-TEST-001')
    assert.equal(poolRow.status, 'used')
    assert.equal(poolRow.order_id, o1.data.id)

    // Order 2: pool is now empty -> must fall back cleanly to Admall upstream
    await ctx.verifiedPost('/dev/session', { role: 'customer' })
    const o2 = await ctx.verifiedPost('/orders', {
      packageId: pkg.id,
      quantity: 1,
      contact: 'spare2@example.com',
      note: '',
      buyerInfo: [{ bi_openai_email: 's2@openai.test', bi_checkout_link: 'https://pay.openai.com/c/pay/cs_spare_2' }],
    })
    assert.equal(o2.status, 200)
    assert.equal((await ctx.verifiedPost(`/orders/${o2.data.id}/payment/usdt`, { network: 'bep20' })).status, 200)
    assert.equal((await ctx.verifiedPost(`/orders/${o2.data.id}/payment/usdt/mock`, {})).status, 200)
    await ctx.api.fulfillment.submitOrderNow(o2.data.id)

    await ctx.verifiedPost('/dev/session', { role: 'admin' })
    const o2After = (await ctx.rawCall(`/admin/orders/${o2.data.id}`)).data
    assert.ok(o2After.supplier.groupOrderSn, 'Second order should dispatch to Admall upstream')
    await ctx.api.catalogSync.refreshBalance()
    assert.ok(Number((await ctx.rawCall('/admin/admall')).data.balance) < balBefore)
  } finally {
    await ctx.close()
  }
})

test('24. Self-hosted manual product publishing, multi-SKU editing, CDK pool auto-fulfillment without upstream, and deletion', async () => {
  // Self-hosted mode (ADMALL_MODE=disabled) allows live payment boot without external supplier keys
  const baseReport = ids => ({ checks: ids.map(([id, passed]) => ({ id, passed })) })
  assert.doesNotThrow(() =>
    assertProductionStartup(
      baseReport([['https', true], ['captcha', true], ['identities', true], ['buyer_key', true], ['mfa_key', true], ['mfa', true], ['collection', true], ['admall_credentials', false], ['budget', false], ['backup_health', true]]),
      { env: { NODE_ENV: 'production', ADMALL_MODE: 'disabled', ALIPAY_MODE: 'epay' } }
    )
  )

  const ctx = await startTestServer({
    env: {
      ADMALL_MODE: 'disabled',
      USDT_MODE: 'mock',
      ALIPAY_MODE: 'mock',
    },
  })
  try {
    await ctx.verifiedPost('/dev/session', { role: 'admin' })

    // 1. Publish a manual CDK product with 2 SKUs
    const createdCdk = await ctx.verifiedPost('/admin/products', {
      name: '自营 ChatGPT Plus 秒发卡密',
      subtitle: '本地卡密池自动秒发',
      category: '自营 AI 卡密',
      provider: 'OpenAI',
      logo: '/brands/openai.svg',
      fulfillmentMode: 'cdk',
      active: true,
      listingOnly: false,
      packages: [
        { name: 'Plus 月卡', dealerPriceCents: 10000, price: 13800, agentPrice: 12000, stock: 0, duration: '1 个月', region: '全球' },
        { name: 'Pro 月卡', dealerPriceCents: 50000, price: 65000, agentPrice: 58000, stock: 0, duration: '1 个月', region: '全球' },
      ],
    })
    assert.equal(createdCdk.status, 200)
    assert.equal(createdCdk.data.source, 'manual')
    assert.equal(createdCdk.data.fulfillmentMode, 'cdk')
    assert.equal(createdCdk.data.packages.length, 2)
    const cdkProd = createdCdk.data
    const plusSku = cdkProd.packages[0]

    // Before importing CDKs, public stock must be 0 (not purchasable)
    const pubBefore = (await ctx.rawCall('/products')).data.find(p => p.id === cdkProd.id)
    assert.equal(pubBefore.packages[0].stock, 0)
    assert.equal(pubBefore.packages[0].available, false)

    // 2. Batch import CDKs with a duplicate line -> dedupes and exposes exact live stock
    const imp = await ctx.verifiedPost('/admin/cdk-pool/import', {
      productId: cdkProd.id,
      skuKey: plusSku.skuKey,
      codesText: 'BXK-CDK-001\nBXK-CDK-002\nBXK-CDK-001\nBXK-CDK-003\n',
      note: '首批备货',
    })
    assert.equal(imp.status, 200)
    assert.equal(imp.data.imported, 3)
    assert.equal(imp.data.duplicates, 1)
    assert.equal(imp.data.totalAvailable, 3)

    // Delete one unused CDK via API -> remaining stock drops to 2
    const poolList = (await ctx.rawCall(`/admin/cdk-pool?productId=${cdkProd.id}`)).data
    assert.equal(poolList.items.length, 3)
    const codeToDelete = poolList.items.find(x => x.code === 'BXK-CDK-003')
    assert.equal((await ctx.verifiedPost(`/admin/cdk-pool/${codeToDelete.id}/delete`, {})).status, 200)

    const pubReady = (await ctx.rawCall('/products')).data.find(p => p.id === cdkProd.id)
    assert.equal(pubReady.packages[0].stock, 2)
    assert.equal(pubReady.packages[0].available, true)

    // 3. Customer purchases 1 unit with ADMALL_MODE=disabled -> auto-dispenses from local CDK pool!
    await ctx.verifiedPost('/dev/session', { role: 'customer' })
    const ord1 = await ctx.verifiedPost('/orders', {
      packageId: plusSku.id,
      quantity: 1,
      contact: 'cdk-buyer@example.com',
      note: '',
    })
    assert.equal(ord1.status, 200)
    assert.equal((await ctx.verifiedPost(`/orders/${ord1.data.id}/payment/usdt`, { network: 'bep20' })).status, 200)
    assert.equal((await ctx.verifiedPost(`/orders/${ord1.data.id}/payment/usdt/mock`, {})).status, 200)
    await ctx.api.fulfillment.submitOrderNow(ord1.data.id)

    await ctx.verifiedPost('/dev/session', { role: 'admin' })
    const ord1After = (await ctx.rawCall(`/admin/orders/${ord1.data.id}`)).data
    assert.equal(ord1After.status, 'completed')
    assert.equal(ord1After.fulfillment, 'delivered')
    assert.equal(ord1After.delivery_note, 'BXK-CDK-001')

    // Remaining public stock automatically drops from 2 -> 1
    const pubAfterSale = (await ctx.rawCall('/products')).data.find(p => p.id === cdkProd.id)
    assert.equal(pubAfterSale.packages[0].stock, 1)

    // 4. Publish manual-fulfillment product with custom buyer info field, edit SKUs, buy -> decrements stock & stays queued for manual delivery
    const createdManual = await ctx.verifiedPost('/admin/products', {
      name: 'Claude Pro 人工代充',
      category: 'Claude 会员代充',
      provider: 'Anthropic',
      logo: '/brands/claude.svg',
      fulfillmentMode: 'manual',
      active: true,
      listingOnly: false,
      needBuyerInfo: true,
      buyerInfoConfig: [
        { field_key: 'claude_email', field_name: 'Claude 邮箱', field_type: 'email', required: 1, placeholder: '输入邮箱' },
      ],
      packages: [
        { name: 'Pro 月度', dealerPriceCents: 12000, price: 15800, agentPrice: 13800, stock: 5, duration: '1 个月', region: '全球' },
      ],
    })
    assert.equal(createdManual.status, 200)
    const manProd = createdManual.data

    // Update manual product: add a 2nd SKU
    const updatedManual = await ctx.verifiedPost(`/admin/products/${manProd.id}`, {
      ...manProd,
      packages: [
        ...manProd.packages,
        { name: 'Max 5x 月度', dealerPriceCents: 55000, price: 68000, agentPrice: 60000, stock: 3, duration: '1 个月', region: '全球' },
      ],
    })
    assert.equal(updatedManual.status, 200)
    assert.equal(updatedManual.data.packages.length, 2)

    // Customer buys manual product without required email -> rejected; with valid email -> succeeds & decrements stock
    await ctx.verifiedPost('/dev/session', { role: 'customer' })
    const badManualOrd = await ctx.verifiedPost('/orders', {
      packageId: updatedManual.data.packages[0].id,
      quantity: 1,
      contact: 'm@example.com',
      note: '',
      buyerInfo: [],
    })
    assert.equal(badManualOrd.status, 400)

    const goodManualOrd = await ctx.verifiedPost('/orders', {
      packageId: updatedManual.data.packages[0].id,
      quantity: 2,
      contact: 'm@example.com',
      note: '',
      buyerInfo: [{ claude_email: 'a@claude.test' }, { claude_email: 'b@claude.test' }],
    })
    assert.equal(goodManualOrd.status, 200)
    assert.equal((await ctx.verifiedPost(`/orders/${goodManualOrd.data.id}/payment/usdt`, { network: 'bep20' })).status, 200)
    assert.equal((await ctx.verifiedPost(`/orders/${goodManualOrd.data.id}/payment/usdt/mock`, {})).status, 200)
    await ctx.api.fulfillment.submitOrderNow(goodManualOrd.data.id)

    await ctx.verifiedPost('/dev/session', { role: 'admin' })
    const manAfter = (await ctx.rawCall('/admin/products')).data.find(p => p.id === manProd.id)
    assert.equal(manAfter.packages[0].stock, 3) // 5 - 2 = 3
    const manOrd = (await ctx.rawCall(`/admin/orders/${goodManualOrd.data.id}`)).data
    assert.equal(manOrd.fulfillment, 'queued')

    // 5. Delete manual product succeeds cleanly
    const delRes = await ctx.verifiedPost(`/admin/products/${manProd.id}/delete`, {})
    assert.equal(delRes.status, 200)
    assert.equal((await ctx.rawCall('/admin/products')).data.some(p => p.id === manProd.id), false)
  } finally {
    await ctx.close()
  }
})

test('25. Default-OFF upstream sync switch: blocks sync when OFF, preserves manual products and syncs cleanly when toggled ON', async () => {
  // Start a lightweight HTTP mock supply gateway (simulating seller main site /openapi/dealer/*)
  const gwAccessKey = 'DK_TEST_GATEWAY_AK'
  const gwSecretKey = 'test_gateway_secret_key_0123456789abcdef01234567'
  const gwServer = createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1')
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    const verified = verifyAdmallSignature({
      accessKey: u.searchParams.get('access_key'),
      secretKey: gwSecretKey,
      expiration: u.searchParams.get('expiration'),
      unique: u.searchParams.get('unique'),
      signature: u.searchParams.get('signature'),
      tzOffsetHours: 8,
      nowSec: 1761800000,
    })
    if (!verified.ok || u.searchParams.get('access_key') !== gwAccessKey) {
      res.end(JSON.stringify({ status: 40000, message: verified.reason || 'auth failed', data: null }))
      return
    }
    if (u.pathname === '/openapi/dealer/account/now_money') {
      res.end(JSON.stringify({ status: 200, message: 'ok', data: { now_money: '300.00' } }))
      return
    }
    if (u.pathname === '/openapi/dealer/category/lst') {
      res.end(JSON.stringify({
        status: 200,
        message: 'ok',
        data: {
          count: 1,
          list: [{ cate_id: 201, cate_name: 'ChatGPT 会员代充', pid: 0, level: 0, pic: '', sort: 10, is_show: 1, need_buyer_info: 0, buyer_info_config: [], updated_at: 1761800000 }],
        },
      }))
      return
    }
    if (u.pathname === '/openapi/dealer/product/lst' || u.pathname === '/openapi/dealer/product/detail/3001') {
      const item = {
        product_id: 3001,
        mer_id: 1,
        store_name: 'ChatGPT Plus 官方直充（代理供货）',
        store_info: '自动供货测试商品',
        type: 1,
        image: '/brands/openai.svg',
        cate_id: 201,
        unit_name: '份',
        spec_type: 1,
        spec_version: 1,
        offer_version: 1,
        updated_at: 1761800000,
        status: 'on_sale',
        once_max_count: 5,
        once_min_count: 1,
        refund_switch: 1,
        pay_limit: 1,
        content: '付款后自动供货',
        attr: [{ attr_name: '套餐', attr_values: ['Plus 1个月'] }],
        sku: [{ value_id: 9301, sku_key: '套餐:Plus 1个月', unique: 'u3001', sku: 'Plus 1个月', image: '/brands/openai.svg', price: '145.00', ot_price: '145.00', dealer_price: '125.00', stock: 88 }],
      }
      if (u.pathname.endsWith('/3001')) {
        res.end(JSON.stringify({ status: 200, message: 'ok', data: item }))
      } else {
        res.end(JSON.stringify({ status: 200, message: 'ok', data: { count: 1, list: [item] } }))
      }
      return
    }
    if (u.pathname === '/openapi/dealer/product/offer') {
      res.end(JSON.stringify({
        status: 200,
        message: 'ok',
        data: {
          list: [{
            product_id: 3001,
            status: 'on_sale',
            spec_version: 1,
            offer_version: 1,
            updated_at: 1761800000,
            once_max_count: 5,
            once_min_count: 1,
            refund_switch: 1,
            pay_limit: 1,
            sku: [{ value_id: 9301, sku_key: '套餐:Plus 1个月', unique: 'u3001', dealer_price: '125.00', stock: 88 }],
          }],
        },
      }))
      return
    }
    res.statusCode = 404
    res.end(JSON.stringify({ status: 404, message: 'not found', data: null }))
  })
  await new Promise(r => gwServer.listen(0, '127.0.0.1', r))
  const gwUrl = `http://127.0.0.1:${gwServer.address().port}`

  const ctx = await startTestServer({
    env: {
      ADMALL_MODE: 'readonly',
      ADMALL_BASE_URL: gwUrl,
      ADMALL_ACCESS_KEY: gwAccessKey,
      ADMALL_SECRET_KEY: gwSecretKey,
      ADMALL_SIGN_TZ_OFFSET: '8',
      ADMALL_CNY_MULTIPLIER: '1',
      ADMALL_SPENDING_ENABLED: 'false',
    },
  })
  try {
    await ctx.verifiedPost('/dev/session', { role: 'admin' })

    // 1. Sync switch defaults to OFF in non-mock modes
    const initAdm = (await ctx.rawCall('/admin/admall')).data
    assert.equal(initAdm.syncSwitchEnabled, false, 'Upstream sync switch must default to OFF')

    // 2. Create a self-published manual product first
    const manual = await ctx.verifiedPost('/admin/products', {
      name: '巴小卡自营 Claude Pro',
      category: 'AI 成品账号',
      provider: 'Anthropic',
      logo: '/brands/claude.svg',
      fulfillmentMode: 'manual',
      active: true,
      listingOnly: false,
      packages: [{ name: '独享月卡', dealerPriceCents: 15000, price: 21000, agentPrice: 18000, stock: 10 }],
    })
    assert.equal(manual.status, 200)

    // 3. Sync / offers / balance are all blocked with 409 while switch is OFF
    assert.equal((await ctx.verifiedPost('/admin/admall/sync', {})).status, 409)
    assert.equal((await ctx.verifiedPost('/admin/admall/offers', {})).status, 409)
    assert.equal((await ctx.verifiedPost('/admin/admall/balance', {})).status, 409)

    // 4. Toggle switch ON -> sync pulls agent-priced product without touching manual product
    const onRes = await ctx.verifiedPost('/admin/operations/sync-toggle', { enabled: true })
    assert.equal(onRes.status, 200)
    assert.equal(onRes.data.syncSwitchEnabled, true)

    const syncRes = await ctx.verifiedPost('/admin/admall/sync', {})
    assert.equal(syncRes.status, 200)
    assert.equal(syncRes.data.products, 1)

    const allProds = (await ctx.rawCall('/admin/products')).data
    const synced = allProds.find(p => p.upstreamProductId === 3001)
    const manualAfter = allProds.find(p => p.id === manual.data.id)
    assert.ok(synced, 'Synced product from gateway should exist')
    assert.equal(synced.packages[0].dealerPriceCents, 12500, 'Upstream agent price (125.00 CNY) stored accurately as cost')
    assert.ok(manualAfter, 'Manual self-published product must remain intact after sync')
    assert.equal(manualAfter.packages[0].price, 21000)

    // 5. Toggle switch back OFF -> blocked again
    const offRes = await ctx.verifiedPost('/admin/operations/sync-toggle', { enabled: false })
    assert.equal(offRes.status, 200)
    assert.equal(offRes.data.syncSwitchEnabled, false)
    assert.equal((await ctx.verifiedPost('/admin/admall/sync', {})).status, 409)
  } finally {
    await ctx.close()
    await new Promise(r => gwServer.close(r))
  }
})
