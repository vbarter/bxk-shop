#!/usr/bin/env node
// Telegram 告警机器人配置助手：自动查出 chat_id，并可发送测试消息。
//
// 1) 在 Telegram 找 @BotFather → /newbot → 拿到 Token
// 2) 私聊你的机器人发一句话（或把机器人拉进运营群并在群里 @它 发一句话）
// 3) 运行：
//      printf '%s' '123456:ABC...' | node scripts/telegram-setup.mjs
//    或已写入 env 时：
//      NOTIFY_TELEGRAM_BOT_TOKEN=... node scripts/telegram-setup.mjs
//    带 --test 时向 NOTIFY_TELEGRAM_CHAT_ID（或唯一发现的会话）发送测试消息。
//
// Token 只从 stdin / 环境变量读取，不会被打印。

import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
if (existsSync(resolve(root, '.env.local')) && !process.env.NOTIFY_TELEGRAM_BOT_TOKEN) {
  process.loadEnvFile(resolve(root, '.env.local'))
}

let token = (process.env.NOTIFY_TELEGRAM_BOT_TOKEN || '').trim()
if (!token && !process.stdin.isTTY) {
  const chunks = []
  for await (const c of process.stdin) chunks.push(c)
  token = Buffer.concat(chunks).toString('utf8').trim()
}
if (!/^\d{5,}:[A-Za-z0-9_-]{20,}$/.test(token)) {
  console.error('✖ 未读取到有效的 Bot Token。用法：printf \'%s\' "<token>" | node scripts/telegram-setup.mjs [--test]')
  process.exit(1)
}

const wantTest = process.argv.includes('--test')
const api = async (method, body) => {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  }).catch(() => null)
  if (!res) throw new Error('无法连接 api.telegram.org（服务器网络或防火墙出站 443 受限）')
  const data = await res.json().catch(() => ({}))
  if (!data.ok) throw new Error(`${method} 失败：${data.description || 'HTTP ' + res.status}`)
  return data.result
}

try {
  const me = await api('getMe')
  console.log(`✔ 机器人：@${me.username}（${me.first_name}）`)

  const updates = await api('getUpdates')
  const chats = new Map()
  for (const u of updates) {
    const msg = u.message || u.channel_post || u.my_chat_member || u.edited_message
    const chat = msg?.chat
    if (chat) chats.set(chat.id, chat)
  }

  if (!chats.size) {
    console.log('')
    console.log('⚠ 还没有发现任何会话。请先：')
    console.log(`  · 私聊 @${me.username} 发送任意消息（例如 /start），或`)
    console.log(`  · 把 @${me.username} 拉进运营群，在群里发送一条 @${me.username} 的消息`)
    console.log('  然后重新运行本脚本。')
    process.exit(wantTest ? 1 : 0)
  }

  console.log('')
  console.log('发现以下会话（把需要接收告警的 chat_id 填入 NOTIFY_TELEGRAM_CHAT_ID）：')
  for (const c of chats.values()) {
    const name = c.title || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.username || ''
    console.log(`  chat_id=${c.id}   类型=${c.type}   ${name}${c.username ? ` (@${c.username})` : ''}`)
  }

  if (wantTest) {
    const configured = (process.env.NOTIFY_TELEGRAM_CHAT_ID || '').trim()
    const target = configured || (chats.size === 1 ? String([...chats.keys()][0]) : '')
    if (!target) {
      console.error('\n✖ 发现多个会话，请先设置 NOTIFY_TELEGRAM_CHAT_ID 再使用 --test')
      process.exit(1)
    }
    await api('sendMessage', {
      chat_id: target,
      text: '✅ [XBuding] Telegram 告警通道测试成功\n之后的付款、派单异常、余额不足、售后与每日经营日报都会发到这里。',
      disable_web_page_preview: true,
    })
    console.log(`\n✔ 测试消息已发送到 chat_id=${target}`)
  }

  console.log('\n下一步：在 /etc/xbuding/production.env 填写')
  console.log('  NOTIFY_TELEGRAM_BOT_TOKEN=<你的 Token>')
  console.log(`  NOTIFY_TELEGRAM_CHAT_ID=${chats.size === 1 ? [...chats.keys()][0] : '<上面选中的 chat_id>'}`)
  console.log('  NOTIFY_DAILY_REPORT_HOUR=9')
} catch (err) {
  console.error('✖', err.message)
  process.exit(1)
}
