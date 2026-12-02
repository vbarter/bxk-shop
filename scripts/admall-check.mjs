#!/usr/bin/env node
// Read-only Admall dealer API connectivity check. NEVER calls POST /order/create.
//
// Usage (on the IP-whitelisted server):
//   node scripts/admall-check.mjs                    # uses .env.local / process env
//   docker compose -f deploy/production/compose.yaml run --rm app node scripts/admall-check.mjs
//
// Exit code 0 = all read endpoints OK; 1 = failure (see printed hint).

import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { admallConfig, createAdmallClient } from '../server/admall-client.mjs'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
if (existsSync(resolve(root, '.env.local')) && !process.env.ADMALL_ACCESS_KEY) {
  process.loadEnvFile(resolve(root, '.env.local'))
}

// Force read-only semantics regardless of configured mode: this script must never spend.
const env = { ...process.env, ADMALL_MODE: 'readonly', ADMALL_SPENDING_ENABLED: 'false' }

const HINTS = {
  ADMALL_AUTH_ERROR: '签名/鉴权失败或当前出口 IP 不在白名单。请确认：① 在已加白服务器上运行；② ACCESS_KEY / SECRET_KEY 无多余空格；③ ADMALL_SIGN_TZ_OFFSET 与上游时区一致（默认 8）；④ 服务器时间已 NTP 同步（误差须 < 5 分钟）。',
  ADMALL_NETWORK_UNCERTAIN: '网络不可达或超时。请检查 DNS / 防火墙出站 443、ADMALL_BASE_URL 是否正确。',
  ADMALL_NON_JSON_RESPONSE: 'ADMALL_BASE_URL 指向了网页前端而非 API 后端，请核对后端接口域名。',
  ADMALL_UPSTREAM_5XX: '上游服务端错误，请稍后重试或联系供货方。',
  ADMALL_RATE_LIMITED: '请求过于频繁被限流，请稍后重试。',
}

const out = (...a) => console.log(...a)
const ms = start => `${Date.now() - start}ms`

let cfg
try {
  cfg = admallConfig(env)
} catch (err) {
  console.error('✖ 配置错误：', err.message)
  process.exit(1)
}

const client = createAdmallClient(cfg)
const masked = cfg.accessKey ? `${cfg.accessKey.slice(0, 4)}…${cfg.accessKey.slice(-4)}` : '(empty)'
out(`Admall 只读连通性检查`)
out(`  网关：${cfg.baseUrl}`)
out(`  AccessKey：${masked}   签名时区：UTC${cfg.tzOffsetHours >= 0 ? '+' : ''}${cfg.tzOffsetHours}   折算系数：×${cfg.cnyMultiplier}`)
out(`  本机时间：${new Date().toISOString()}`)
out('')

let failed = false
async function step(label, fn) {
  const start = Date.now()
  try {
    const result = await fn()
    out(`✔ ${label}（${ms(start)}）`)
    return result
  } catch (err) {
    failed = true
    out(`✖ ${label}（${ms(start)}）`)
    out(`    错误：[${err.code || 'ERROR'}${err.upstreamStatus ? ` / 上游 ${err.upstreamStatus}` : ''}] ${err.message}`)
    if (/白名单/.test(err.message || '')) {
      out('    建议：当前机器的出口 IP 不在 Admall 白名单内（请求已到达上游，网络与网关地址正常）。请在已加白的服务器上运行；本机可用 `curl -s https://ifconfig.me` 查看出口 IP。')
    } else if (HINTS[err.code]) out(`    建议：${HINTS[err.code]}`)
    return null
  }
}

const balance = await step('账户余额 GET /account/now_money', () => client.getBalance())
if (balance) {
  out(`    now_money = ${balance.now_money}（请确认币种：若为 USD，需把 ADMALL_CNY_MULTIPLIER 设为汇率，如 7.25）`)
}

if (!failed) {
  const cats = await step('分类列表 GET /category/lst', () => client.listCategories({ page: 1, limit: 100 }))
  if (cats) {
    const list = Array.isArray(cats.list) ? cats.list : []
    out(`    共 ${cats.count ?? list.length} 个分类；示例：`)
    for (const c of list.slice(0, 8)) {
      const fields = (c.buyer_info_config || []).map(f => `${f.field_key}${f.required ? '*' : ''}(${f.field_type})`).join(', ')
      out(`      #${c.cate_id} ${c.cate_name}  need_buyer_info=${c.need_buyer_info}${fields ? `  字段: ${fields}` : ''}`)
    }
  }

  const prods = await step('商品列表 GET /product/lst', () => client.listProducts({ page: 1, limit: 20 }))
  const list = Array.isArray(prods?.list) ? prods.list : []
  if (prods) {
    out(`    共 ${prods.count ?? list.length} 个可经销商品；首页示例：`)
    for (const p of list.slice(0, 8)) {
      out(`      #${p.product_id} ${p.store_name}  状态=${p.status}  经销价=${p.dealer_price ?? '-'}  库存=${p.stock ?? '-'}  类型=${p.type}`)
    }
  }

  if (list.length) {
    const first = list[0]
    const detail = await step(`商品详情 GET /product/detail/${first.product_id}`, () => client.getProductDetail(first.product_id))
    if (detail) {
      const skus = Array.isArray(detail.sku) ? detail.sku : []
      out(`    规格数 ${skus.length}；spec_version=${detail.spec_version} offer_version=${detail.offer_version} once_max=${detail.once_max_count}`)
      for (const s of skus.slice(0, 5)) out(`      sku_key="${s.sku_key}"  dealer_price=${s.dealer_price}  price=${s.price}  stock=${s.stock}`)
    }

    const ids = list.slice(0, 10).map(p => p.product_id)
    const offers = await step(`实时拉价 GET /product/offer (${ids.length} 个)`, () => client.getProductOffers(ids))
    if (offers) out(`    返回 ${(offers.list || []).length} 条报价`)
  }

  const since = Math.floor(Date.now() / 1000) - 86400
  const changes = await step('增量变更 GET /product/changes（近 24 小时）', () => client.getProductChanges({ updated_since: since, page: 1, limit: 20 }))
  if (changes) out(`    近 24 小时变更 ${changes.count ?? (changes.list || []).length} 条`)
}

out('')
if (failed) {
  out('结论：✖ 存在未通过的只读接口，暂不可切换 readonly / live。')
  process.exit(1)
}
out('结论：✔ 签名、白名单与全部只读接口均正常，可以在后台执行「全量同步」并配置定价。')
out('提示：本脚本不会调用 POST /order/create；首笔真实下单请用最低价商品小额验证。')
