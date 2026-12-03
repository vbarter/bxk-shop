import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { transaction } from './database.mjs'
import { deliveryHold } from './refund-state.mjs'
import { raiseAlert, resolveAlert } from './operational-alerts.mjs'

const fail = (status, message) => { throw Object.assign(new Error(message), { status }) }

function maskValue(value, fieldType) {
  const s = String(value || '').trim()
  if (!s) return '—'
  if (fieldType === 'email' && s.includes('@')) {
    const [local, domain] = s.split('@')
    return `${local.slice(0, 2)}***@${domain}`
  }
  if (fieldType === 'link') {
    try {
      const u = new URL(s)
      return `${u.origin}/${u.pathname.slice(1, 10)}***`
    } catch {
      return s.slice(0, 12) + '***'
    }
  }
  if (s.length <= 4) return s[0] + '***'
  return `${s.slice(0, 2)}***${s.slice(-2)}`
}

export function createFulfillment(db, { admall, catalogSync, budget = null, env = {}, event, audit, onDelivered, now = Date.now } = {}) {
  const rawKey = Buffer.from(env.APP_BUYER_INFO_KEY_B64 || '', 'base64')
  const key = rawKey.length === 32 ? rawKey : (process.env.NODE_ENV === 'production' ? null : Buffer.alloc(32, 7))
  if (env.APP_BUYER_INFO_KEY_B64 && rawKey.length !== 32) {
    throw new Error('APP_BUYER_INFO_KEY_B64 must decode to exactly 32 bytes')
  }
  if (process.env.NODE_ENV === 'production' && !key) {
    throw new Error('Production requires APP_BUYER_INFO_KEY_B64 (32-byte base64)')
  }

  function seal(obj, aad) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    cipher.setAAD(Buffer.from(aad))
    const enc = Buffer.concat([cipher.update(JSON.stringify(obj), 'utf8'), cipher.final()])
    return [iv, cipher.getAuthTag(), enc].map(b => b.toString('base64')).join('.')
  }

  function unseal(text, aad) {
    if (!text) return null
    const [iv, tag, body] = text.split('.').map(s => Buffer.from(s, 'base64'))
    const decipher = createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAAD(Buffer.from(aad))
    decipher.setAuthTag(tag)
    return JSON.parse(Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8'))
  }

  function validateCheckoutInput({ product, category, quantity, buyerInfoInput, shippingInput }) {
    if (!Number.isInteger(quantity) || quantity < (product.onceMinCount || 1)) {
      fail(400, `最低起购数量为 ${product.onceMinCount || 1} ${product.unitName || '份'}`)
    }
    const maxAllowed = product.payLimit > 0 && product.onceMaxCount > 0 ? Math.min(product.onceMaxCount, 10) : 10
    if (quantity > maxAllowed) {
      fail(400, `单次最多选购 ${maxAllowed} ${product.unitName || '份'}`)
    }

    let upstreamBuyerInfo = []
    let maskedSummary = []

    const needBuyerInfo = product?.source === 'manual'
      ? !!(product.needBuyerInfo && Array.isArray(product.buyerInfoConfig) && product.buyerInfoConfig.length)
      : !!category?.needBuyerInfo
    if (needBuyerInfo) {
      const cfgList = product?.source === 'manual' ? (product.buyerInfoConfig || []) : (category?.buyerInfoConfig || [])
      const cfgMap = new Map(cfgList.map(f => [f.field_key, f]))
      if (!Array.isArray(buyerInfoInput) || buyerInfoInput.length !== quantity) {
        fail(400, `请按购买份数完整填写 ${quantity} 份充值资料`)
      }
      const listPerUnit = []
      for (let i = 0; i < quantity; i++) {
        const rawUnit = buyerInfoInput[i]
        if (!rawUnit || typeof rawUnit !== 'object' || Array.isArray(rawUnit)) {
          fail(400, `第 ${i + 1} 份充值资料格式不正确`)
        }
        for (const k of Object.keys(rawUnit)) {
          if (!cfgMap.has(k)) fail(400, `包含未配置的资料字段: ${k}`)
        }
        const unitPairs = []
        const unitMasked = []
        for (const cfg of cfgList) {
          const val = String(rawUnit[cfg.field_key] ?? '').trim()
          if (cfg.required === 1 && !val) fail(400, `请填写「${cfg.field_name}」`)
          if (val.length > 500) fail(400, `「${cfg.field_name}」内容过长`)
          if (val) {
            if (cfg.field_type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) {
              fail(400, `「${cfg.field_name}」请填写有效邮箱格式`)
            }
            if (cfg.field_type === 'number' && !/^-?\d+(\.\d+)?$/.test(val)) {
              fail(400, `「${cfg.field_name}」请填写数字`)
            }
            if (cfg.field_type === 'link') {
              let u
              try { u = new URL(val) } catch { fail(400, `「${cfg.field_name}」请填写完整链接（http/https）`) }
              if (!['http:', 'https:'].includes(u.protocol)) fail(400, `「${cfg.field_name}」仅支持 HTTP/HTTPS 链接`)
            }
          }
          unitPairs.push({ field_key: cfg.field_key, value: val })
          if (val) unitMasked.push({ label: cfg.field_name, value: maskValue(val, cfg.field_type) })
        }
        listPerUnit.push(unitPairs)
        maskedSummary.push(unitMasked)
      }
      upstreamBuyerInfo = [{ product_id: product.upstreamProductId, list: listPerUnit }]
    }

    let shippingClean = null
    let shippingMasked = null
    if (product.type === 0) {
      if (!shippingInput || typeof shippingInput !== 'object') fail(400, '实体商品请填写收货地址')
      const reqFields = [
        ['real_name', '收货人', 32],
        ['phone', '手机号', 24],
        ['province', '省份', 64],
        ['city', '城市', 64],
        ['district', '区县', 64],
        ['detail', '详细地址', 255],
      ]
      shippingClean = { street: String(shippingInput.street || '').trim().slice(0, 64) }
      for (const [k, label, max] of reqFields) {
        const v = String(shippingInput[k] || '').trim()
        if (!v || v.length > max) fail(400, `请正确填写${label}`)
        shippingClean[k] = v
      }
      shippingMasked = `${shippingClean.province}${shippingClean.city}${shippingClean.district} *** (${shippingClean.real_name.slice(0, 1)}**)`
    }

    return { upstreamBuyerInfo, maskedSummary, shippingClean, shippingMasked }
  }

  function createSupplierRecord({ orderId, product, sku, quantity, prepared }) {
    if (!product.upstreamProductId) return null
    const outOrderSn = `XB_${orderId}`.slice(0, 64)
    const buyerCipher = prepared.upstreamBuyerInfo.length ? seal(prepared.upstreamBuyerInfo, 'buyer:' + orderId) : null
    const shippingCipher = prepared.shippingClean ? seal(prepared.shippingClean, 'ship:' + orderId) : null
    const iso = new Date(now()).toISOString()

    db.prepare(`
      INSERT INTO supplier_orders(
        order_id,out_order_sn,mode,product_id,sku_key,value_id,cart_num,
        buyer_info_cipher,buyer_info_masked,shipping_cipher,shipping_masked,
        state,terminal,created_at,updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,'pending',0,?,?)
    `).run(
      orderId,
      outOrderSn,
      admall.config.mode,
      product.upstreamProductId,
      sku.skuKey,
      sku.valueId || null,
      quantity,
      buyerCipher,
      JSON.stringify(prepared.maskedSummary),
      shippingCipher,
      prepared.shippingMasked,
      iso,
      iso
    )
    return outOrderSn
  }

  function applySubOrdersUpdate(row, subOrders) {
    const statuses = subOrders.map(o => o.status)
    const remarks = subOrders.map(o => o.remark).filter(Boolean)
    const verifyCodes = subOrders.map(o => o.verify_code).filter(Boolean)
    const tracking = subOrders
      .filter(o => o.delivery_id && String(o.delivery_id).toLowerCase() !== 'auto')
      .map(o => `${o.delivery_name || '发货单'} ${o.delivery_id}`)
    const refunds = subOrders.flatMap(o => (Array.isArray(o.refunds) ? o.refunds : []))

    const summaryParts = [...remarks, ...tracking]
    if (verifyCodes.length && !remarks.some(r => r.includes(verifyCodes[0]))) {
      summaryParts.unshift(`核销/兑换码：${verifyCodes.join(' , ')}`)
    }
    const deliverySummary = summaryParts.join('；') || row.delivery_summary || null
    const verifyCode = verifyCodes.join(', ') || row.verify_code || null

    let nextState = row.state
    let terminal = row.terminal
    if (statuses.every(s => s === 'received')) {
      nextState = 'received'
      terminal = 1
      budget?.commit(row.order_id)
    } else if (statuses.every(s => s === 'refunded')) {
      nextState = 'refunded'
      terminal = 1
      budget?.release(row.order_id)
    } else if (statuses.every(s => s === 'cancelled')) {
      nextState = 'cancelled'
      terminal = 1
      budget?.release(row.order_id)
    } else if (statuses.some(s => s === 'refunding')) {
      nextState = 'refunding'
    } else if (statuses.some(s => s === 'shipped')) {
      nextState = 'shipped'
    } else if (statuses.some(s => s === 'paid_unshipped')) {
      nextState = 'paid_unshipped'
    }

    const iso = new Date(now()).toISOString()
    let newlyDelivered = false
    transaction(db, () => {
      db.prepare(`
        UPDATE supplier_orders
        SET state=?,terminal=?,sub_orders_json=?,delivery_summary=?,verify_code=?,upstream_refund_json=?,
            last_error=NULL,next_poll_at=?,updated_at=?
        WHERE order_id=?
      `).run(
        nextState,
        terminal,
        JSON.stringify(subOrders),
        deliverySummary,
        verifyCode,
        JSON.stringify(refunds),
        terminal ? 0 : now() + 15000,
        iso,
        row.order_id
      )

      const ord = db.prepare('SELECT * FROM orders WHERE id=?').get(row.order_id)
      if (!ord) return

      if (nextState === 'received' || (nextState === 'shipped' && deliverySummary)) {
        if (ord.fulfillment !== 'delivered' || ord.delivery_note !== deliverySummary) {
          db.prepare("UPDATE orders SET status='completed',fulfillment='delivered',delivery_note=?,delivered_at=COALESCE(delivered_at,?) WHERE id=?")
            .run(deliverySummary || '供货渠道已完成充值交付。', iso, row.order_id)
          event?.(row.order_id, '充值交付已完成', deliverySummary || '供货渠道已确认完成，请核对目标账号权益。')
          newlyDelivered = true
        }
      } else if (nextState === 'shipped' && ord.fulfillment !== 'processing') {
        db.prepare("UPDATE orders SET fulfillment='processing' WHERE id=?").run(row.order_id)
        event?.(row.order_id, '供货商已接单发货', '正在同步最终完成状态。')
      } else if (nextState === 'refunded' && row.state !== 'refunded') {
        event?.(row.order_id, '供货端已退回本单款项', '上游子订单状态为已退款，运营可在后台核准客户退款。')
      }
      resolveAlert(db, 'supplier:' + row.order_id, now())
    })
    if (newlyDelivered) {
      Promise.resolve(onDelivered?.(row.order_id)).catch(() => {})
    }
  }

  // Serial execution chain per Admall requirement: "同一绑定用户的下单会串行处理"
  let serialChain = Promise.resolve()
  function runSerially(fn) {
    const next = serialChain.then(fn, fn)
    serialChain = next.catch(() => {})
    return next
  }

  function isSpendingPaused() {
    return db.prepare("SELECT value FROM operational_settings WHERE key='spending_paused'").get()?.value === 'true'
  }

  function checkEpayRiskHold(orderId, ord) {
    const pay = db.prepare('SELECT channel FROM payments WHERE order_id=?').get(orderId)
    if (!pay || pay.channel !== 'alipay:epay') return null

    const maxSingleCents = Math.round(Number(env.EPAY_AUTO_FULFILL_MAX_YUAN ?? 1500) * 100)
    if (maxSingleCents > 0 && ord.amount > maxSingleCents) {
      return `易支付单笔实付 ¥${(ord.amount / 100).toFixed(2)} 超过自动派单风控阈值 ¥${(maxSingleCents / 100).toFixed(2)}，请核实支付宝实际到账后人工点击派单`
    }

    const maxCount10m = Number(env.EPAY_AUTO_FULFILL_MAX_COUNT_10M ?? 5)
    if (maxCount10m > 0) {
      const since10m = new Date(now() - 10 * 60000).toISOString()
      const recentByActor = db.prepare(`
        SELECT COUNT(*) AS n FROM payments p
        JOIN orders o ON o.id = p.order_id
        WHERE p.channel = 'alipay:epay' AND p.created_at >= ? AND (o.user_id = ? OR LOWER(o.contact) = LOWER(?))
      `).get(since10m, ord.user_id, ord.contact || '')
      if (Number(recentByActor?.n || 0) >= maxCount10m) {
        return `10 分钟内同账号/邮箱易支付连续下单 ${recentByActor.n} 笔，触发高频风控拦截，请核实支付宝实际到账后人工放行`
      }
    }

    const maxWindowCents = Math.round(Number(env.EPAY_AUTO_FULFILL_WINDOW_YUAN ?? 3000) * 100)
    if (maxWindowCents > 0) {
      const since15m = new Date(now() - 15 * 60000).toISOString()
      const recentTotal = db.prepare(`
        SELECT COALESCE(SUM(amount), 0) AS total FROM payments
        WHERE channel = 'alipay:epay' AND created_at >= ?
      `).get(since15m)
      if (Number(recentTotal?.total || 0) > maxWindowCents) {
        return `15 分钟内全站易支付累计 ¥${(Number(recentTotal.total) / 100).toFixed(2)} 超过自动派单风控阈值 ¥${(maxWindowCents / 100).toFixed(2)}，已暂停自动派单待人工核验`
      }
    }
    return null
  }

  async function submitOrderNow(orderId, { bypassRiskHold = false } = {}) {
    return runSerially(async () => {
      const row = db.prepare('SELECT * FROM supplier_orders WHERE order_id=?').get(orderId)
      const ord = db.prepare('SELECT * FROM orders WHERE id=?').get(orderId)
      if (!row || !ord || ord.payment !== 'paid' || row.terminal) return row
      if (deliveryHold(db, orderId)) return row

      if (!bypassRiskHold && ['pending', 'failed', 'blocked'].includes(row.state)) {
        const riskReason = checkEpayRiskHold(orderId, ord)
        if (riskReason) {
          db.prepare("UPDATE supplier_orders SET state='blocked',last_error=?,next_poll_at=?,updated_at=? WHERE order_id=?")
            .run(riskReason, now() + 3600000, new Date(now()).toISOString(), orderId)
          if (row.state !== 'blocked' || row.last_error !== riskReason) {
            event?.(orderId, '触发易支付风控拦截，等待人工核实到账', riskReason)
          }
          raiseAlert(db, 'epay_risk:' + orderId, 'EPAY_RISK_HOLD', `${orderId}: ¥${(ord.amount / 100).toFixed(2)}`, now())
          return db.prepare('SELECT * FROM supplier_orders WHERE order_id=?').get(orderId)
        }
      }

      // 1. Prefer local CDK pool FIRST (works for both self-hosted manual products and synced products even when upstream API is disabled).
      if (['pending', 'failed', 'blocked'].includes(row.state)) {
        const spareCdks = db.prepare(`
          SELECT id, code FROM local_cdk_pool
          WHERE product_id=? AND status='available' AND (sku_key=? OR sku_key='*')
          ORDER BY id ASC LIMIT ?
        `).all(row.product_id, row.sku_key, row.cart_num)
        if (spareCdks.length === row.cart_num) {
          const iso = new Date(now()).toISOString()
          const deliveryText = spareCdks.map(c => c.code).join('\n')
          let claimed = false
          transaction(db, () => {
            const claimStmt = db.prepare("UPDATE local_cdk_pool SET status='used',order_id=?,used_at=? WHERE id=? AND status='available'")
            for (const c of spareCdks) {
              if (claimStmt.run(orderId, iso, c.id).changes !== 1) {
                throw new Error('LOCAL_CDK_RACE')
              }
            }
            db.prepare(`
              UPDATE supplier_orders
              SET state='received',terminal=1,pay_price='0.00',delivery_summary=?,
                  last_error=NULL,next_poll_at=0,updated_at=?
              WHERE order_id=?
            `).run(deliveryText, iso, orderId)
            db.prepare("UPDATE orders SET status='completed',fulfillment='delivered',delivery_note=?,delivered_at=COALESCE(delivered_at,?) WHERE id=?")
              .run(deliveryText, iso, orderId)
            event?.(orderId, '充值交付已完成', deliveryText)
            resolveAlert(db, 'supplier:' + orderId, now())
            claimed = true
          })
          if (claimed) {
            Promise.resolve(onDelivered?.(orderId)).catch(() => {})
            return db.prepare('SELECT * FROM supplier_orders WHERE order_id=?').get(orderId)
          }
        }
      }

      // Self-hosted manual products never dispatch to external upstream API; leave queued for admin manual fulfillment.
      const localProd = catalogSync?.rawProducts?.().find(p => p.upstreamProductId === row.product_id)
      if (localProd?.source === 'manual') {
        return row
      }

      if (isSpendingPaused() || !admall.config.canWrite || !catalogSync?.isSyncSwitchEnabled?.()) return row

      // 1.5 If previous attempt had an uncertain network outcome, query order/status FIRST to prevent double-spend.
      if (row.state === 'unknown_create') {
        const checkRes = await admall.getOrderStatuses([row.out_order_sn])
        const matched = checkRes?.list?.[0]
        if (matched && matched.status !== 'not_found' && Array.isArray(matched.orders) && matched.orders.length) {
          applySubOrdersUpdate(row, matched.orders)
          return db.prepare('SELECT * FROM supplier_orders WHERE order_id=?').get(orderId)
        }
      }

      if (!['pending', 'failed', 'blocked', 'unknown_create'].includes(row.state)) return row

      // 2. Real-time offer & cost-inversion check right before spending dealer balance.
      const offerRes = await admall.getProductOffers([row.product_id])
      const offer = offerRes?.list?.[0]
      const offerSku = offer?.sku?.find(s => s.sku_key === row.sku_key || s.value_id === row.value_id)
      if (!offer || offer.status !== 'on_sale' || !offerSku || Number(offerSku.stock) < row.cart_num) {
        const msg = !offer || offer.status !== 'on_sale' ? '上游商品已下架或不可售' : '上游当前规格库存不足'
        db.prepare("UPDATE supplier_orders SET state='blocked',last_error=?,next_poll_at=?,updated_at=? WHERE order_id=?")
          .run(msg, now() + 300000, new Date(now()).toISOString(), orderId)
        raiseAlert(db, 'supplier:' + orderId, 'ADMALL_ORDER_FAILED', `${orderId}: ${msg}`, now())
        return db.prepare('SELECT * FROM supplier_orders WHERE order_id=?').get(orderId)
      }

      const liveDealerCostCents = catalogSync.dealerToCnyCents(offerSku.dealer_price) * row.cart_num
      const shopSale = db.prepare('SELECT supply FROM shop_orders WHERE order_id=?').get(orderId)
      const revenueCeilingCents = shopSale ? shopSale.supply * row.cart_num : ord.amount
      if (liveDealerCostCents > revenueCeilingCents) {
        const msg = `上游实时经销成本 ¥${(liveDealerCostCents / 100).toFixed(2)} 超过订单保护价 ¥${(revenueCeilingCents / 100).toFixed(2)}`
        db.prepare("UPDATE supplier_orders SET state='blocked',last_error=?,next_poll_at=?,updated_at=? WHERE order_id=?")
          .run(msg, now() + 600000, new Date(now()).toISOString(), orderId)
        raiseAlert(db, 'supplier:' + orderId, 'ADMALL_PRICE_INVERTED', orderId, now())
        return db.prepare('SELECT * FROM supplier_orders WHERE order_id=?').get(orderId)
      }

      if (budget) {
        const reserved = budget.reserve(orderId, liveDealerCostCents)
        if (!reserved.ok) {
          db.prepare("UPDATE supplier_orders SET state='blocked',last_error=?,next_poll_at=?,updated_at=? WHERE order_id=?")
            .run(reserved.message, now() + 600000, new Date(now()).toISOString(), orderId)
          return db.prepare('SELECT * FROM supplier_orders WHERE order_id=?').get(orderId)
        }
      }

      // 3. Persist unknown_create BEFORE network POST so crash/timeout never creates a second out_order_sn.
      const buyerInfo = unseal(row.buyer_info_cipher, 'buyer:' + orderId) || []
      const shipping = unseal(row.shipping_cipher, 'ship:' + orderId) || {}
      db.prepare("UPDATE supplier_orders SET state='unknown_create',attempts=attempts+1,updated_at=? WHERE order_id=?")
        .run(new Date(now()).toISOString(), orderId)

      try {
        const created = await admall.createOrder({
          out_order_sn: row.out_order_sn,
          items: [
            {
              product_id: row.product_id,
              sku_key: row.sku_key,
              ...(row.value_id ? { value_id: row.value_id } : {}),
              cart_num: row.cart_num,
            },
          ],
          ...shipping,
          mark: '',
          buyer_info: buyerInfo,
        })

        transaction(db, () => {
          const actualCost = created.pay_price ? catalogSync.dealerToCnyCents(created.pay_price) : liveDealerCostCents
          budget?.commit(orderId, actualCost)
          db.prepare(`
            UPDATE supplier_orders
            SET state='paid_unshipped',group_order_id=?,group_order_sn=?,pay_price=?,sub_orders_json=?,
                last_error=NULL,next_poll_at=?,updated_at=?
            WHERE order_id=?
          `).run(
            created.group_order_id || null,
            created.group_order_sn || null,
            created.pay_price || null,
            JSON.stringify(created.orders || []),
            now() + 5000,
            new Date(now()).toISOString(),
            orderId
          )
          db.prepare("UPDATE orders SET fulfillment='processing' WHERE id=? AND fulfillment='queued'").run(orderId)
          event?.(orderId, '已自动派单至供货端', '充值任务正在处理中，结果将自动回传至本订单。')
        })
        resolveAlert(db, 'supplier:' + orderId, now())
      } catch (err) {
        if (err.uncertain) {
          db.prepare('UPDATE supplier_orders SET last_error=?,next_poll_at=?,updated_at=? WHERE order_id=?')
            .run(err.message, now() + 15000, new Date(now()).toISOString(), orderId)
          raiseAlert(db, 'supplier:' + orderId, 'ADMALL_ORDER_UNCERTAIN', orderId, now())
        } else {
          budget?.release(orderId)
          db.prepare("UPDATE supplier_orders SET state='failed',last_error=?,next_poll_at=?,updated_at=? WHERE order_id=?")
            .run(err.message, now() + 120000, new Date(now()).toISOString(), orderId)
          raiseAlert(db, 'supplier:' + orderId, 'ADMALL_ORDER_FAILED', `${orderId}: ${err.message}`, now())
          if (String(err.message).includes('余额不足')) {
            raiseAlert(db, 'admall:low_balance', 'ADMALL_LOW_BALANCE', '余额不足', now())
          }
        }
      }
      return db.prepare('SELECT * FROM supplier_orders WHERE order_id=?').get(orderId)
    })
  }

  async function pollDueOrders({ forceOrderId = null } = {}) {
    if (!admall.config.enabled || !catalogSync?.isSyncSwitchEnabled?.()) return
    const rows = forceOrderId
      ? db.prepare('SELECT * FROM supplier_orders WHERE order_id=?').all(forceOrderId)
      : db.prepare(`
          SELECT s.* FROM supplier_orders s
          JOIN orders o ON o.id = s.order_id
          WHERE s.terminal = 0 AND o.payment = 'paid' AND s.next_poll_at <= ?
          ORDER BY s.next_poll_at ASC LIMIT 20
        `).all(now())

    if (!rows.length) return

    const needSubmit = rows.filter(r => ['pending', 'failed'].includes(r.state) || (r.state === 'unknown_create' && forceOrderId))
    for (const r of needSubmit) {
      await submitOrderNow(r.order_id).catch(() => {})
    }

    const pollable = (forceOrderId
      ? db.prepare('SELECT * FROM supplier_orders WHERE order_id=?').all(forceOrderId)
      : rows
    ).filter(r => ['unknown_create', 'paid_unshipped', 'shipped', 'refunding'].includes(r.state) && !r.terminal)

    if (!pollable.length) return

    const bySn = new Map(pollable.map(r => [r.out_order_sn, r]))
    const res = await admall.getOrderStatuses([...bySn.keys()])
    for (const item of res?.list || []) {
      const row = bySn.get(item.out_order_sn)
      if (!row) continue
      if (item.status === 'not_found') {
        if (row.state === 'unknown_create' && admall.config.canWrite && !isSpendingPaused()) {
          budget?.release(row.order_id)
          db.prepare("UPDATE supplier_orders SET state='pending',next_poll_at=? WHERE order_id=?").run(now(), row.order_id)
        }
        continue
      }
      if (Array.isArray(item.orders) && item.orders.length) {
        applySubOrdersUpdate(row, item.orders)
      }
    }
  }

  function publicSupplierView(orderId) {
    const r = db.prepare('SELECT * FROM supplier_orders WHERE order_id=?').get(orderId)
    if (!r) return null
    const stateLabels = {
      pending: '排队派单中',
      unknown_create: '核对建单结果中',
      paid_unshipped: '供货端充值处理中',
      shipped: '供货端已发货',
      received: '充值交付完成',
      refunding: '上游处理退款中',
      refunded: '上游已退回',
      cancelled: '已取消',
      blocked: '排队等待库存/人工核对',
      failed: '发单稍有延迟（系统自动跟进）',
    }
    return {
      state: r.state,
      label: stateLabels[r.state] || '处理中',
      terminal: !!r.terminal,
      cartNum: r.cart_num,
      buyerInfoMasked: JSON.parse(r.buyer_info_masked || '[]'),
      shippingMasked: r.shipping_masked || null,
      deliverySummary: r.delivery_summary || null,
      verifyCode: r.verify_code || null,
      updatedAt: r.updated_at,
    }
  }

  function adminSupplierView(orderId) {
    const r = db.prepare('SELECT * FROM supplier_orders WHERE order_id=?').get(orderId)
    if (!r) return null
    return {
      ...publicSupplierView(orderId),
      outOrderSn: r.out_order_sn,
      mode: r.mode,
      productId: r.product_id,
      skuKey: r.sku_key,
      groupOrderSn: r.group_order_sn,
      payPrice: r.pay_price,
      attempts: r.attempts,
      lastError: r.last_error,
      subOrders: JSON.parse(r.sub_orders_json || '[]'),
      upstreamRefunds: JSON.parse(r.upstream_refund_json || '[]'),
    }
  }

  function refundBlockReason(orderId) {
    const r = db.prepare('SELECT * FROM supplier_orders WHERE order_id=?').get(orderId)
    if (!r) return null
    if (['unknown_create', 'paid_unshipped', 'shipped', 'refunding'].includes(r.state) && !r.terminal) {
      return `上游订单 (${r.out_order_sn}) 当前状态为「${r.state}」，结果尚未终态确定，请先同步确认上游已退回或失败后再核准退款。`
    }
    if (r.state === 'received') {
      const upstreamRefunds = JSON.parse(r.upstream_refund_json || '[]')
      const refundedUpstream = upstreamRefunds.some(x => Number(x.status) === 3)
      if (!refundedUpstream && r.mode === 'live') {
        return '上游显示该订单已完成交付且无平台退款记录；若确需特殊退费，请先与上游核实。'
      }
    }
    return null
  }

  return {
    validateCheckoutInput,
    createSupplierRecord,
    submitOrderNow,
    pollDueOrders,
    publicSupplierView,
    adminSupplierView,
    refundBlockReason,
  }
}
