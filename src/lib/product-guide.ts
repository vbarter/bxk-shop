import type { Package, Product } from './api'

export interface GuideHighlight {
  tag: string
  text: string
  warn?: boolean
}

export interface GuideLink {
  label: string
  url: string
}

export interface GuideStep {
  title: string
  desc: string
  duration?: string
  hint?: string
  links?: GuideLink[]
}

export interface ProductGuide {
  noticeBanner: string
  specBanner: string
  highlights: GuideHighlight[]
  warrantySummary: string
  warrantyBullets: string[]
  exclusionBullets: string[]
  steps: GuideStep[]
  rawParagraphs: string[]
}

function extractUrl(text: string, pattern: RegExp): string | null {
  return pattern.exec(text)?.[0] || null
}

function cleanRawParagraphs(desc = ''): string[] {
  const ignoreExact = new Set([
    'warning', 'risk', '⸻', '• •', '✦', '成品号', '自动发货', '质保30天',
    '交付方式', '人工核单发货', '交付方式自动发货', '接码', '美区', 'codex', '长效',
    '推理强', '官方卡充', '支持续费',
  ])
  return desc
    .split(/\n+/)
    .map(l => l.replace(/^[•✦*\-\s]+/, '').trim())
    .filter(l => l.length > 1 && !ignoreExact.has(l.toLowerCase()))
}

export function buildProductGuide(
  product: Product,
  pack: Package,
  optionLabel?: string
): ProductGuide {
  const raw = `${product.name}\n${product.description || ''}`
  const lower = raw.toLowerCase()
  const label = optionLabel || pack.name || product.name
  const rawParagraphs = cleanRawParagraphs(product.description)

  if (product.source === 'manual') {
    const isCdk = product.fulfillmentMode === 'cdk'
    const policy = product.salesPolicy
    const reqText = policy?.accountRequirements || (product.needBuyerInfo ? '请准确填写下单表单中的目标账号信息，切勿在任何字段填写登录密码。' : '数字商品，无需提供账号密码。')
    const slaText = policy?.deliverySla || (isCdk ? '付款确认后系统自动秒发兑换卡密。' : '付款确认后 1–15 分钟内由专人处理交付，进度实时同步在订单页。')
    const warrantyText = policy?.warrantySummary || '交付失败全额原路退回；如遇使用异常可在订单详情页提交售后工单联系客服。'
    return {
      noticeBanner: '下单前请核对所选规格与服务说明，提交订单即代表已阅读并同意本页交付与售后规则。',
      specBanner: `商品内容：【${label}】${product.subtitle || product.name}`,
      highlights: [
        { tag: '适用说明', text: reqText },
        { tag: '交付时效', text: slaText },
        { tag: '售后保障', text: warrantyText },
      ],
      warrantySummary: warrantyText,
      warrantyBullets: [
        isCdk
          ? '付款确认后系统自动在「订单详情页」及联系邮箱发放专属卡密/内容。'
          : '付款确认后客服按单处理，完成交付后将在「订单详情页」同步交付说明与结果。',
        '全程无需提供平台登录密码，订单记录与售后工单长期留档可查。',
      ],
      exclusionBullets: [
        '因填写错误的账号/邮箱信息或账号自身环境违规导致的异常。',
        '数字权益/卡密一经核销交付且核验无误，不支持无理由退换。',
      ],
      steps: isCdk
        ? [
            { title: '选择规格并完成付款', desc: '确认商品规格与数量，填写联系邮箱并完成付款。', duration: '约 10 秒' },
            { title: '自动领取卡密 / 交付内容', desc: '付款到账后系统自动发放，在订单详情页即可直接复制使用。', duration: '即时自动' },
            { title: '按说明激活或核验', desc: '按本页或交付说明完成使用；如有疑问可在订单页提交工单。', duration: '约 1 分钟' },
          ]
        : [
            { title: '填写必要信息并下单', desc: product.needBuyerInfo ? '按表单要求准确填写充值所需信息（切勿填写密码）并完成付款。' : '选择规格、填写联系邮箱并完成付款。', duration: '约 20 秒' },
            { title: '专人核单极速处理', desc: slaText, duration: '1–15 分钟' },
            { title: '查看交付结果并核验', desc: '交付完成后订单页实时更新状态，重新登录目标账号确认权益生效。', duration: '即时生效' },
          ],
      rawParagraphs,
    }
  }

  const sessionPortalUrl =
    extractUrl(raw, /https?:\/\/[a-z0-9.-]*admallfb\.xyz[^\s。，)<]*/i) ||
    'https://admallfb.xyz/zh'
  const smsPortalUrl = extractUrl(raw, /https?:\/\/chong\.[a-z0-9.-]+\/sms[^\s。，)<]*/i)
  const twoFaUrl =
    extractUrl(raw, /https?:\/\/2fa\.(fun|live)\/?/i) || 'https://2fa.live/'
  const notionDocUrl = extractUrl(raw, /https?:\/\/[a-z0-9.-]*notion\.site\/[^\s。，)<]*/i)

  const isSms = /接码|短信|实体卡/.test(lower)
  const isAccount = /成品|账号/.test(`${product.name} ${product.category}`) && !/充值/.test(`${product.name} ${product.category}`)
  const hasSessionFlow = /api\/auth\/session/i.test(raw)
  const isClaude = /claude|cluade|anthropic/.test(lower)
  const isGemini = /gemini/.test(lower)
  const isGrok = /grok/.test(lower)

  // -------------------------------------------------------------------------
  // 1. SMS / Verification Card Products (#3200, #1875, #1858)
  // -------------------------------------------------------------------------
  if (isSms) {
    const isLongCard = /25-29|长效|无限/.test(raw)
    const isMonthCard = !isLongCard && /实体卡|一个月/.test(raw)

    return {
      noticeBanner: '下单前请确认目标账号区域与接码规则，提交订单即代表已阅读并同意本页说明。',
      specBanner: `商品内容：【${label}】${isLongCard ? '25–29天长效实体卡 · 支持多次接码' : isMonthCard ? '美国实体卡 · 有效期约1个月 · GPT专用' : 'ChatGPT / Codex 美国号码单次短信验证'}`,
      highlights: [
        isLongCard
          ? { tag: '适用范围', text: '仅限美区 / 加区账号验证使用，适配 ChatGPT 与 Codex 手机绑定（接码冷却间隔约 1 小时）。' }
          : isMonthCard
            ? { tag: '绑定建议', text: '建议 1 个号码仅绑定 1 个 ChatGPT 账号，混绑多号可能触发订阅风控掉落。', warn: true }
            : { tag: '有效期限', text: '用于 ChatGPT / Codex 出现手机号验证时收码；验证码有效期约 5 天，未收到验证码可申请退款。' },
        { tag: '激活顺序', text: '拿到手机号后，必须先在验证页面点击「发送验证码」激活号码，再打开接码链接读取短信。', warn: true },
        { tag: '交付方式', text: '付款确认后系统自动派单，在「订单详情页」查看专属号码与收码说明。' },
      ],
      warrantySummary: isLongCard || isMonthCard
        ? '有效期内支持正常收取短信验证码；号码通道异常可提交工单协助核实，不承担目标账号本身风控责任。'
        : '单次短信验证服务：若号码无法收到验证码支持全额退款；收到验证码完成验证后即履约完成。',
      warrantyBullets: [
        '付款后在原订单页直接获取号码与接码入口，全程零密码接触。',
        '如遇收码延迟，请等待 1–2 分钟刷新接码页面，切勿连续高频点击重发。',
      ],
      exclusionBullets: [
        '因目标账号自身环境异常或跨区违规导致的账号封禁不在接码售后范围内。',
        '已成功接收验证码并完成绑定的订单不支持无理由退换。',
      ],
      steps: [
        {
          title: '下单获取专属号码',
          desc: '完成付款后，在订单详情页获取美国手机号与接码链接。',
          duration: '约 10 秒',
        },
        {
          title: '填入号码并发送短信',
          desc: '将手机号填入验证框点击发送，激活接码通道。',
          duration: '约 15 秒',
        },
        {
          title: '打开链接读取验证码',
          desc: '在接码页查看最新 6 位短信码，填回验证框完成绑定。',
          duration: '约 30 秒',
          links: smsPortalUrl ? [{ label: '打开接码入口', url: smsPortalUrl }] : undefined,
        },
      ],
      rawParagraphs,
    }
  }

  // -------------------------------------------------------------------------
  // 2. Finished Standalone Accounts (ChatGPT / Claude / Gemini)
  // -------------------------------------------------------------------------
  if (isAccount) {
    const isTicketDelivery = /售后工单|联系客服/.test(raw) && isClaude
    const is30DayWarranty = /质保30天|掉订阅封号都保/.test(raw)
    const is2HourLimit = /2\s*小时/.test(raw)

    return {
      noticeBanner: '独享成品账号属于数字密文商品，请务必在签收时效内完成首登核验并按指引做好安全换绑。',
      specBanner: `商品内容：【${label}】${is30DayWarranty ? '独享成品号 · 带 2FA · 30天掉订阅与封号双保' : '独享现号 · 独立账号密码交付'}`,
      highlights: [
        is30DayWarranty
          ? { tag: '质保范围', text: '30 天使用期内无论掉订阅或账号封禁均在质保范围内，省心使用。' }
          : {
              tag: '首登核验时效',
              text: is2HourLimit
                ? '仅质保首次登录有效，卡密须在购买后 2 小时内兑换核验，超时不补。'
                : '质保首次登录及订阅有效（请在签收后 24 小时内完成登录核验）。',
              warn: true,
            },
        isGemini
          ? { tag: '防风控必看', text: '到手请先更换 2FA 验证器与辅助邮箱，在固定干净 IP 下稳定登录满 7 天后再修改密码！', warn: true }
          : { tag: '环境要求', text: '请使用干净、固定的欧美/对应地区代理节点登录，切勿短时间内频繁切换设备与国家 IP。', warn: true },
        {
          tag: '交付格式',
          text: isTicketDelivery
            ? '付款确认后，在「订单详情页」下方提交一条工单，客服将立即为您发放独享账号与密码。'
            : '付款确认后系统自动在「订单详情页」发放账号、密码及辅助邮箱 / 2FA 密钥。',
        },
      ],
      warrantySummary: is30DayWarranty
        ? '本规格享 30 天完整质保：有效期内掉订阅或非人为违规封号均可在订单页申请售后补换。'
        : '成品号发放后请立即核验登录与会员状态；首次登录确认无误后不支持无理由退换。',
      warrantyBullets: [
        '所有成品号均为一人一号独立交付，绝不二次销售。',
        isGemini ? '仅保障 Gemini 网页端及对应说明内服务正常可用，不包含 GCP 赠金或其他谷歌云权益。' : '含 2FA 密钥的账号可通过在线 2FA 工具实时生成 6 位动态验证码完成登录。',
      ],
      exclusionBullets: [
        '未满养号期立即暴力改密、多人共享登录、高频切换跨国乱跳 IP 触发官方风控锁号。',
        '使用账号进行 API 逆向反代、批量脚本调用或发送违反平台政策内容导致的封禁。',
      ],
      steps: isTicketDelivery
        ? [
            { title: '下单完成付款', desc: '选择支付宝、微信或 USDT 付款，保存好查单密码。', duration: '约 10 秒' },
            { title: '工单提取独享账号', desc: '在订单页底部工单栏发送「提取账号」，专员即刻回传。', duration: '约 3 分钟' },
            { title: '固定节点登录使用', desc: '使用干净固定的海外节点登录官网或客户端即可使用。', duration: '即时生效' },
          ]
        : [
            { title: '提取账号与 2FA 密钥', desc: '付款后在「订单详情页」复制发放的账号、密码与 2FA 密钥。', duration: '约 10 秒' },
            {
              title: '生成 6 位动态码首登',
              desc: '输入账号密码后，打开 2FA 工具粘贴密钥获取验证码登录。',
              duration: '约 20 秒',
              links: [
                { label: '2FA 验证码工具', url: twoFaUrl },
                ...(notionDocUrl ? [{ label: '登录教程', url: notionDocUrl }] : []),
              ],
            },
            { title: '换绑验证器与日常使用', desc: '先换绑自己的 2FA 与辅助邮箱，固定 IP 满 7 天后再改密码。', duration: '即时生效' },
          ],
      rawParagraphs,
    }
  }

  // -------------------------------------------------------------------------
  // 3. Session + CDK Self-Service Recharge (#2963, #2961, #2964, #2965)
  // -------------------------------------------------------------------------
  if (hasSessionFlow) {
    return {
      noticeBanner: '下单前请务必了解以下商品详情与适用条件，下单后即默认已了解并同意详情内容。',
      specBanner: `商品内容：【${label}】${product.name} · 1个月官方订阅【质保30天】自助充值卡密`,
      highlights: [
        { tag: '零密码安全代充', text: '无需提供账号密码！仅需复制浏览器登录态 Session 配合卡密自助激活，1 分钟自动到账。' },
        { tag: '适用账号要求', text: '需自备可正常登录的 ChatGPT 个人账号；请勿使用曾有违规黑卡记录的账号，Team 空间请先切回个人版。', warn: true },
        { tag: '充值期间须知', text: '充值期间请保持 ChatGPT 网页正常登录，切勿频繁切换设备、地区或代理 IP。' },
      ],
      warrantySummary: '充值成功后享 30 天官方订阅质保。质保期内如出现会员异常失效或订阅掉落，请在原订单提交工单核实处理。',
      warrantyBullets: [
        '24 小时全自动发卡密，预检通过后约 1 分钟自动完成订阅开通。',
        '支持在原订单页随时查询卡密与提交售后核实。',
      ],
      exclusionBullets: [
        '账号本身存在历史违规充值记录、被官方封禁/限制登录或触发风控。',
        '使用高风险/乱跳 IP 网络环境，或用于 API 反代、中转、批量代认证及违规敏感内容。',
        '隐瞒账号异常状态导致充值失败，或充值成功后因个人原因申请无理由退款。',
      ],
      steps: [
        {
          title: '下单提取卡密',
          desc: '支付宝、微信或 USDT 付款后，在订单详情页复制充值卡密（CDK）。',
          duration: '约 10 秒',
        },
        {
          title: '复制账号 Session',
          desc: '浏览器保持 ChatGPT 登录，打开下方页面全选复制。',
          duration: '约 15 秒',
          hint: 'Ctrl+A / Cmd+A',
          links: [{ label: '打开 Session 页', url: 'https://chatgpt.com/api/auth/session' }],
        },
        {
          title: '提交一键秒充',
          desc: '进入自助充值页，粘贴卡密与 Session 提交即可自动开通。',
          duration: '约 1 分钟',
          links: [{ label: '前往自助充值页', url: sessionPortalUrl }],
        },
        {
          title: '刷新确认生效',
          desc: '等待提示完成后刷新 ChatGPT 页面，即刻显示 Plus / Pro 标识。',
          duration: '即时生效',
        },
      ],
      rawParagraphs,
    }
  }

  // -------------------------------------------------------------------------
  // 4. Claude Pro iOS UID Direct Top-up (#1877)
  // -------------------------------------------------------------------------
  if (isClaude) {
    return {
      noticeBanner: '下单前请确认目标 Claude 账号已到期且无逾期未付账单，提交订单即默认同意以下规则。',
      specBanner: `商品内容：【${label}】Claude Pro 月卡 · iOS 官方正规直充【UID 免密秒冲 · 质保30天】`,
      highlights: [
        { tag: 'UID 免密秒充', text: '无需上号、无需提供密码！仅使用 Claude 账号 UID 即可 24 小时自助充值，1–3 分钟到账。' },
        { tag: '续费前提（必看）', text: '必须等当前会员完全到期后才能续费；账号处于账单逾期（Past Due）状态时严禁充值，否则无法到账！', warn: true },
        { tag: '纯净环境提醒', text: '请使用干净固定的海外原生 IP 登录，切勿多人共享或频繁切换国家节点，以免触发 Anthropic 官方封号。', warn: true },
      ],
      warrantySummary: '提供 30 天不掉订阅质保（如 30 天内掉订阅可按剩余天数退差价）；账号风控封禁不在质保范围内。',
      warrantyBullets: [
        '正规 iOS 官方内购渠道，卡密有效期内 24 小时随时自助提交。',
        '如遇偶发充值排队失败，等待片刻重新提交即可，多次失败可在订单页联系客服。',
      ],
      exclusionBullets: [
        '在旧订阅未到期或账单逾期状态下强行充值导致的不到账。',
        '因用户自身网络节点污染、频繁切 IP 或违规使用导致的官方封号。',
      ],
      steps: [
        { title: '确认旧订阅已到期', desc: '检查 Claude Billing 页面，确认无在途订阅且无逾期账单。', duration: '约 10 秒' },
        { title: '下单提取充值卡密', desc: '付款后在订单详情页复制充值卡密与自助充值入口。', duration: '约 10 秒' },
        { title: '填入 UID 自动秒充', desc: '在 Claude 设置复制 Account UID，连同卡密提交即可开通。', duration: '1–3 分钟' },
      ],
      rawParagraphs,
    }
  }

  // -------------------------------------------------------------------------
  // 5. Grok Super iOS CDK Top-up (#1878)
  // -------------------------------------------------------------------------
  if (isGrok) {
    return {
      noticeBanner: '下单前请阅读以下充值说明与提前续费覆盖规则，下单即代表已了解并同意。',
      specBanner: `商品内容：【${label}】Grok Super 1个月充值卡密 · 印区 iOS 官方正规充值【全程质保订阅】`,
      highlights: [
        { tag: '全端通用', text: '正规 iOS 官方印区充值（非零元购黑卡），开通后支持 Web 网页端 / iOS / Android 全平台通用。' },
        { tag: '卡密与续费规则', text: 'CDK 未使用前长期有效，24 小时均可自助兑换；支持提前续费，但提前续费会覆盖原剩余时间（不叠加时长）。', warn: true },
        { tag: '风控提醒', text: '请避免多人共享账号、频繁跨国切换 IP 或高频触发敏感词审核，以免引起平台账号限制。' },
      ],
      warrantySummary: '提供全程订阅质保：质保期内如发生掉订阅，核实后按剩余天数退差价（账号封禁不在售后范围内）。',
      warrantyBullets: [
        '付款确认后自动发放 CDK 卡密与自助兑换说明，全程无需提供登录密码。',
      ],
      exclusionBullets: [
        '因批量注册、多人共享、异常网络环境或敏感违规内容触发的官方封号。',
      ],
      steps: [
        { title: '下单提取充值 CDK', desc: '付款后在订单详情页复制 Grok Super 卡密与兑换地址。', duration: '约 10 秒' },
        { title: '提交卡密自动兑换', desc: '打开兑换页填入 CDK 与目标账号标识提交即可。', duration: '约 1 分钟' },
        { title: '重登激活 Super 权益', desc: '刷新或重新登录 Grok 网页/App 即可使用 Super 会员。', duration: '即时生效' },
      ],
      rawParagraphs,
    }
  }

  // -------------------------------------------------------------------------
  // 6. Other ChatGPT Official Card / iOS / Manual-Assisted Top-ups (#1873, #1874, #1876, #1853, #3197, #3198, #3199)
  // -------------------------------------------------------------------------
  const noOverwrite = /不支持覆盖|必须没有订阅|请勿提交/.test(raw)
  const expireFirst = /到期后充值/.test(raw)
  const isManualCard = /人工处理|1–30\s*分钟/.test(raw)

  return {
    noticeBanner: '下单前请仔细核对目标账号邮箱类型与在途订阅状态，提交订单即代表已同意本页规则。',
    specBanner: `商品内容：【${label}】${product.name.split('｜')[0].trim()} · 官方正规渠道【质保订阅】`,
    highlights: [
      noOverwrite
        ? { tag: '严禁覆盖续费', text: '本渠道不支持覆盖！目标账号当前必须为免费版（无 Plus / Pro / Team 在途订阅），请等原订阅完全到期后再充！', warn: true }
        : expireFirst
          ? { tag: '到期后充值', text: '请确认原有订阅到期后再使用本卡密充值；支持 24 小时正规直充。', warn: true }
          : { tag: '覆盖与空间说明', text: '支持个人版账号直充（若原 Plus 未到期会被重置周期不叠加；在途 Pro 无法用 Plus 覆盖；Team 空间请先切回个人版）。', warn: true },
      { tag: '邮箱与历史记录', text: '强烈建议使用 Gmail 谷歌邮箱！请勿使用微软邮箱（Outlook/Hotmail 极易风控）或曾用低价黑卡/0元购充过的账号。', warn: true },
      {
        tag: '时效与囤货说明',
        text: isManualCard
          ? '付款后约 1–30 分钟内处理完成（高峰期可能顺延），请在订单详情页查看进度。'
          : '24 小时自动发卡密，自助提交后预计 1–3 分钟秒充到账；建议当天购买当天使用，请勿长期囤卡。',
      },
    ],
    warrantySummary: '享 30 天不掉订阅质保：质保期内如出现异常掉订阅，按剩余天数退差价或补发；用户自身环境导致的封号不在质保范围内。',
    warrantyBullets: [
      '官方正规卡付 / iOS 渠道直充，凭证充足不超卖。',
      '如充值成功但页面未显示会员标识，退出账号或用无痕窗口重新登录即可刷新（Codex 额度约 30 分钟内同步）。',
    ],
    exclusionBullets: [
      '使用微软邮箱、曾有黑卡/0元购/异常内购历史，或在已有在途订阅时违规强充导致的失败与掉线。',
      '卡密售出后非卡密本身问题不支持无理由退换；囤货多日后因官方规则变动无法兑换不予退款。',
    ],
    steps: isManualCard
      ? [
          { title: '确认账号无在途订阅', desc: '核对目标账号为免费版、非微软邮箱且无违规记录。', duration: '约 10 秒' },
          { title: '下单提交充值凭证', desc: '付款后按订单详情页提示提交充值凭证（切勿填密码）。', duration: '约 20 秒' },
          { title: '等待完成正规卡充', desc: '约 1–30 分钟完成后订单自动更新，重新登录即生效。', duration: '1–30 分钟' },
        ]
      : [
          { title: '下单提取卡密', desc: '支付宝、微信或 USDT 付款后，在订单详情页复制卡密与兑换入口。', duration: '约 10 秒' },
          { title: '复制账号 Session', desc: '切回 ChatGPT 个人空间并保持登录，打开下方页面全选复制。', duration: '约 15 秒', hint: 'Ctrl+A / Cmd+A', links: [{ label: '打开 Session 页', url: 'https://chatgpt.com/api/auth/session' }] },
          { title: '提交卡密秒充', desc: '打开卡密附带的兑换入口，填入卡密与凭证提交即可开通。', duration: '1–3 分钟' },
          { title: '重登刷新会员标识', desc: '退出重登或无痕窗口打开，即可看到 Plus / Pro 权益生效。', duration: '即时生效' },
        ],
    rawParagraphs,
  }
}
