import { paymentNetworkKeys, usdtConfig } from './usdt-payments.mjs'
import { alipayConfig } from './alipay-payments.mjs'
import { backupHealth } from './backup-health.mjs'

export function readinessReport({ db, env = {}, origin, security, mfa, admallCfg, budget, products = [], notifications = null, now = Date.now() }) {
  const host = new URL(origin).hostname
  const mfaHealth = mfa.health()
  const buyerKeyValid = Buffer.from(env.APP_BUYER_INFO_KEY_B64 || '', 'base64').length === 32
  const backup = backupHealth(db, now)

  let usdtReady = false
  try {
    const selected = paymentNetworkKeys(env)
    const livePay = usdtConfig({ ...env, USDT_MODE: 'live' })
    usdtReady = selected.every(key => {
      const net = livePay.networks[key]
      return !!net && !/^0x0{40}$/i.test(net.address) && net.address.toLowerCase() !== net.contract.toLowerCase()
    })
  } catch {
    usdtReady = false
  }
  let alipayReady = false
  try {
    alipayReady = alipayConfig(env).isLive === true
  } catch {
    alipayReady = false
  }
  const collectionReady = env.USDT_MODE === 'live' ? usdtReady : (usdtReady || alipayReady)

  let admallCredsReady = false
  try {
    const u = new URL(admallCfg.baseUrl)
    admallCredsReady = u.protocol === 'https:' && !!env.ADMALL_ACCESS_KEY?.trim() && !!env.ADMALL_SECRET_KEY?.trim()
  } catch {
    admallCredsReady = false
  }

  const selfHostedNoUpstream = admallCfg?.mode === 'disabled'
  const activeSellable = products.filter(p =>
    p.active &&
    !p.listingOnly &&
    p.packages.some(k => {
      const effectiveStock = p.source === 'manual' && p.fulfillmentMode === 'cdk' ? (k.cdkPoolAvailable ?? 0) : k.stock
      return Number.isSafeInteger(k.price) && k.price >= k.dealerPriceCents && effectiveStock >= (p.onceMinCount || 1)
    })
  )
  const budgetSummary = budget.summary()

  const checks = [
    {
      id: 'https',
      label: 'HTTPS 站点来源与 Secure Cookie',
      passed: origin.startsWith('https://') && !!security.secureCookies,
      hint: 'APP_ORIGIN 须为 https:// 正式域名',
    },
    {
      id: 'captcha',
      label: '正式 Turnstile 密钥与精确生产域名绑定',
      passed: security.mode === 'live' && security.hostnames.length >= 1 && security.hostnames.includes(host) && !['localhost', '127.0.0.1'].includes(host),
      hint: '配置 TURNSTILE_MODE=live 及正式公私钥',
    },
    {
      id: 'identities',
      label: '已关闭本地体验身份与模拟付款入口',
      passed: env.APP_DEMO_ACCOUNTS !== 'true' && env.APP_SIMULATED_PAYMENTS !== 'true',
      hint: '生产环境须确保 APP_DEMO_ACCOUNTS=false 且 APP_SIMULATED_PAYMENTS=false',
    },
    {
      id: 'buyer_key',
      label: '买家代充资料独立加密密钥 (AES-256-GCM) 已配置',
      passed: buyerKeyValid,
      hint: '配置 32 字节随机 Base64 的 APP_BUYER_INFO_KEY_B64',
    },
    {
      id: 'mfa_key',
      label: '管理员双重验证服务端加密密钥已配置且可解密',
      passed: mfaHealth.configured && mfaHealth.keyValid,
      hint: '配置 32 字节随机 Base64 的 APP_MFA_KEY_B64（更换前须先解绑已有 MFA）',
    },
    {
      id: 'mfa',
      label: '至少 1 个管理员已启用 TOTP 双重验证',
      passed: mfaHealth.configured && mfaHealth.keyValid && mfaHealth.adminCount > 0,
      hint: '用 create-admin 创建管理员后登录，在「个人中心」完成 Authenticator 绑定',
    },
    {
      id: 'collection',
      label: '所选 USDT 收款网络均已配置有效真实钱包地址',
      passed: collectionReady,
      hint: '配置非零且非代币合约地址的 USDT_<NETWORK>_ADDRESS',
    },
    {
      id: 'admall_credentials',
      label: '上游供货网关与密钥已就绪',
      passed: selfHostedNoUpstream ? true : admallCredsReady,
      hint: selfHostedNoUpstream ? '当前为自营/卡密池模式（未启用外部供货网关）' : '配置 ADMALL_BASE_URL (HTTPS) 及 ADMALL_ACCESS_KEY / SECRET_KEY',
      ...(selfHostedNoUpstream ? { recommended: true } : {}),
    },
    {
      id: 'budget',
      label: '已设置有限的单笔与每日供货支出预算上限',
      passed: selfHostedNoUpstream ? true : budgetSummary.configured,
      hint: selfHostedNoUpstream ? '自营/卡密池模式不扣上游钱包余额' : '配置 ADMALL_MAX_SINGLE_COST_YUAN 与 ADMALL_DAILY_BUDGET_YUAN',
      ...(selfHostedNoUpstream ? { recommended: true } : {}),
    },
    {
      id: 'catalog_ready',
      label: '已有确认定价且未倒挂的在售商品规格',
      passed: activeSellable.length > 0,
      hint: '同步上游商品后在后台「商品与定价」设置高于经销成本的零售价',
    },
    {
      id: 'backup_health',
      label: '近 30 小时内已完成一致性数据库备份',
      passed: backup.healthy,
      hint: '执行 npm run backup 或部署每日定时加密备份任务',
    },
    {
      id: 'notifications',
      label: 'Telegram 运营告警通知已配置',
      passed: !!notifications?.enabled,
      hint: '用 @BotFather 创建机器人，运行 npm run telegram:setup 获取 chat_id，配置 NOTIFY_TELEGRAM_BOT_TOKEN + NOTIFY_TELEGRAM_CHAT_ID',
      recommended: true,
    },
  ]

  return {
    ready: checks.filter(c => !c.recommended).every(c => c.passed),
    checks,
    backup,
    budget: budgetSummary,
  }
}

export function assertProductionStartup(report, { env = {} } = {}) {
  const isProd = env.NODE_ENV === 'production'
  const wantsLiveMoney = env.USDT_MODE === 'live' || env.ADMALL_MODE === 'live' || ['f2f', 'epay'].includes(String(env.ALIPAY_MODE || '').trim())

  // Admin MFA is NOT required to boot: a fresh deployment must be able to start so the
  // first admin can log in and enroll TOTP. Until then /api/admin/* stays locked (see index.mjs)
  // and live money modes refuse to start.
  if (isProd) {
    const captchaOptional = env.TURNSTILE_MODE === 'disabled' && !wantsLiveMoney
    const baseRequired = captchaOptional
      ? ['https', 'identities', 'buyer_key', 'mfa_key']
      : ['https', 'captcha', 'identities', 'buyer_key', 'mfa_key']
    const failedBase = report.checks.filter(c => baseRequired.includes(c.id) && !c.passed).map(c => c.id)
    if (failedBase.length) {
      throw new Error(`Production startup blocked by security readiness checks: ${failedBase.join(', ')}`)
    }
  }

  if (isProd && wantsLiveMoney) {
    const needsSupplier = env.ADMALL_MODE !== 'disabled'
    const moneyRequired = needsSupplier
      ? ['captcha', 'mfa', 'collection', 'admall_credentials', 'budget', 'backup_health']
      : ['captcha', 'mfa', 'collection', 'backup_health']
    const failedMoney = report.checks.filter(c => moneyRequired.includes(c.id) && !c.passed).map(c => c.id)
    if (failedMoney.length) {
      throw new Error(`Live transaction mode blocked by readiness checks: ${failedMoney.join(', ')}`)
    }
  }
}
