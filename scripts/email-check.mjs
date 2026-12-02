#!/usr/bin/env node
// Send a test delivery notification email to verify EMAIL_MODE (resend or smtp).
//
// Usage:
//   npm run email:check -- you@example.com
//   docker exec xbuding-production node scripts/email-check.mjs you@example.com

import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { buildDeliveryEmailPayload, createMailer, mailerConfig } from '../server/mailer.mjs'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
if (!process.env.EMAIL_MODE && existsSync(resolve(root, '.env.local'))) {
  process.loadEnvFile(resolve(root, '.env.local'))
}

const to = process.argv.slice(2).find(a => a.includes('@'))
if (!to) {
  console.error('用法：npm run email:check -- 接收测试邮件的邮箱地址')
  process.exit(1)
}

let cfg
try {
  cfg = mailerConfig(process.env)
} catch (err) {
  console.error('✖ 邮件配置错误：', err.message)
  process.exit(1)
}
if (!cfg.enabled) {
  console.error('✖ 当前 EMAIL_MODE=disabled，请先配置 EMAIL_MODE=smtp 或 EMAIL_MODE=resend。')
  process.exit(1)
}

const db = new DatabaseSync(':memory:')
const origin = String(process.env.APP_PUBLIC_ORIGIN || process.env.APP_ORIGIN || 'https://www.bxkaishop.com').replace(/\/+$/, '')
const mailer = createMailer(db, { config: cfg, origin })

const mockOrder = {
  id: 'XB_TEST_EMAIL_0001',
  amount: 11800,
  delivery_note: 'ZC-DEMO1234-TEST5678',
  snapshot: JSON.stringify({
    productId: 'p-2963',
    name: 'ChatGPT Plus 月卡',
    packageName: '菲律宾区 · 官方标准代充',
  }),
}

const payload = buildDeliveryEmailPayload(mockOrder, origin)
console.log(`正在通过 ${cfg.mode} 发送测试发货邮件至 ${to} …`)
const t0 = Date.now()
await mailer.sendRaw({ to, ...payload })
console.log(`✔ 发送成功（${Date.now() - t0}ms），请检查收件箱或垃圾箱。`)
