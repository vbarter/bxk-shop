#!/usr/bin/env node
// ZPAY / Epay connectivity check (creates one unpaid ¥0.01 precreate QR + queries order status).
//
// Usage:
//   npm run zpay:check                                    # loads .local/zpay-production.env if EPAY_KEY unset
//   node scripts/zpay-check.mjs --env /etc/xbuding/production.env
//   docker compose -f deploy/production/compose.yaml run --rm app node scripts/zpay-check.mjs

import { existsSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { alipayConfig, signEpayParams } from '../server/alipay-payments.mjs'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const args = process.argv.slice(2)
const envIdx = args.indexOf('--env')
const explicitEnv = envIdx >= 0 ? args[envIdx + 1] : null

if (explicitEnv) {
  process.loadEnvFile(resolve(explicitEnv))
} else if (!process.env.EPAY_KEY) {
  const localProd = resolve(root, '.local/zpay-production.env')
  const localDev = resolve(root, '.env.local')
  if (existsSync(localProd)) process.loadEnvFile(localProd)
  else if (existsSync(localDev)) process.loadEnvFile(localDev)
}

const env = { ...process.env, ALIPAY_MODE: 'epay' }
let cfg
try {
  cfg = alipayConfig(env)
} catch (err) {
  console.error('✖ 配置错误：', err.message)
  process.exit(1)
}

const origin = String(process.env.APP_PUBLIC_ORIGIN || process.env.APP_ORIGIN || 'https://www.bxkaishop.com').replace(/\/+$/, '')
const maskedKey = `${cfg.key.slice(0, 4)}…${cfg.key.slice(-4)}`

console.log('ZPAY / 易支付支付宝直付连通性检查')
console.log(`  网关：${cfg.baseUrl}`)
console.log(`  商户号 PID：${cfg.pid}   密钥：${maskedKey}${cfg.cid ? `   通道 CID：${cfg.cid}` : ''}`)
console.log(`  异步回调地址：${origin}/api/webhooks/epay`)
console.log('')

async function fetchJson(url, opts) {
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(12000) })
  const raw = await res.text()
  let json = null
  try { json = JSON.parse(raw) } catch {}
  return { status: res.status, json, rawSnippet: json ? '' : raw.slice(0, 200) }
}

const outTradeNo = `AP${Date.now()}${randomBytes(4).toString('hex').toUpperCase()}`
const params = {
  pid: cfg.pid,
  type: cfg.payType,
  ...(cfg.cid ? { cid: cfg.cid } : {}),
  out_trade_no: outTradeNo,
  notify_url: `${origin}/api/webhooks/epay`,
  return_url: `${origin}/orders/check`,
  name: cfg.subjectPrefix || '数字技术服务订阅',
  money: '0.01',
  clientip: process.env.ZPAY_CLIENT_IP || '127.0.0.1',
  device: 'pc',
}
params.sign = signEpayParams(params, cfg.key)
params.sign_type = 'MD5'

const t0 = Date.now()
const mapi = await fetchJson(`${cfg.baseUrl}/mapi.php`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
  body: new URLSearchParams(params).toString(),
})
const qr = mapi.json?.qrcode || mapi.json?.urlscheme || mapi.json?.payurl || mapi.json?.payurl2 || mapi.json?.img
if (Number(mapi.json?.code) !== 1 || !qr) {
  console.error(`✖ 下单取码 POST /mapi.php 失败（${Date.now() - t0}ms）`)
  console.error('  响应：', mapi.json || mapi.rawSnippet)
  process.exit(1)
}
console.log(`✔ 下单取码 POST /mapi.php 成功（${Date.now() - t0}ms）`)
console.log(`    out_trade_no = ${outTradeNo}`)
console.log(`    qr_code      = ${qr}`)

const t1 = Date.now()
const queryUrl = new URL(`${cfg.baseUrl}/api.php`)
queryUrl.searchParams.set('act', 'order')
queryUrl.searchParams.set('pid', cfg.pid)
queryUrl.searchParams.set('key', cfg.key)
queryUrl.searchParams.set('out_trade_no', outTradeNo)
const ord = await fetchJson(queryUrl.toString())
if (Number(ord.json?.code) !== 1) {
  console.error(`✖ 查单补漏 GET /api.php?act=order 失败（${Date.now() - t1}ms）`)
  console.error('  响应：', ord.json || ord.rawSnippet)
  process.exit(1)
}
console.log(`✔ 查单补漏 GET /api.php?act=order 成功（${Date.now() - t1}ms）`)
console.log(`    status = ${ord.json.status}（0=待支付, 1=已支付）  money = ¥${ord.json.money}`)
console.log('')
console.log('结论：✔ ZPAY 支付宝直付下单取码与查单均已连通。')
