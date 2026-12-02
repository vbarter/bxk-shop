<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import { ArrowLeft, ArrowRight, BookOpen, Check, Copy, ExternalLink, LifeBuoy, ListChecks, Lock, ShieldCheck, Store, Wallet } from '@lucide/vue'
import StoreLayout from '../components/app/StoreLayout.vue'
import { buildShopPrefix } from '../lib/shop-context'

const route = useRoute()
const shopSlug = computed(() => (typeof route.params.slug === 'string' ? route.params.slug : ''))
const shopPrefix = computed(() => buildShopPrefix(shopSlug.value))

const copied = ref('')
let timer: ReturnType<typeof setTimeout> | undefined

async function copyUrl(url: string) {
  clearTimeout(timer)
  try {
    await navigator.clipboard.writeText(url)
    copied.value = url
  } catch {
    copied.value = ''
  }
  timer = setTimeout(() => { copied.value = '' }, 2000)
}
</script>

<template>
  <StoreLayout>
    <div class="app-page help-page">
      <header class="help-head">
        <RouterLink v-if="shopSlug" :to="shopPrefix" class="app-back" style="margin-bottom: 10px">
          <ArrowLeft :size="14" />返回本店选购商品
        </RouterLink>
        <span class="app-eyebrow"><BookOpen :size="12" />GUIDE & POLICIES</span>
        <h1>AI 订阅充值与使用教程</h1>
        <p>一分钟看懂支付宝 / 微信 / USDT 付款、卡密自助秒充与 2FA 成品号登录，全程零密码接触。</p>

        <!-- Quick Portal Bar right at the top of HelpPage -->
        <div class="quick-portal-bar">
          <a href="https://admallfb.xyz/zh" target="_blank" rel="noopener noreferrer" class="app-btn">
            <ExternalLink :size="15" />前往 CDK 自助兑换中心
          </a>
          <a href="https://chatgpt.com/api/auth/session" target="_blank" rel="noopener noreferrer" class="app-btn secondary">
            <ExternalLink :size="15" />获取 ChatGPT Session
          </a>
          <a href="https://2fa.live/" target="_blank" rel="noopener noreferrer" class="app-btn secondary">
            <ExternalLink :size="15" />2FA 动态码工具
          </a>
          <RouterLink :to="`${shopPrefix}/orders`" class="app-btn secondary">
            查询订单 / 提取兑换码 <ArrowRight :size="15" />
          </RouterLink>
        </div>
      </header>

      <!-- 01. ChatGPT Session + CDK Self-Service Guide -->
      <section id="guide" class="doc-card">
        <header class="doc-heading">
          <span class="doc-icon-box"><ListChecks :size="20" /></span>
          <h2>ChatGPT Plus / Pro 自助卡密充值流程</h2>
          <span class="doc-num tabular">01</span>
        </header>

        <div class="doc-body">
          <div class="callout-banner is-notice">
            <span aria-hidden="true">📢</span>
            <strong>无需提供 ChatGPT 登录密码！请提前确保目标账号处于个人版空间（非 Team 空间），且推荐使用 Gmail 邮箱账号。</strong>
          </div>

          <ol class="flow-steps">
            <li>
              <b class="step-badge tabular">1</b>
              <div class="step-main">
                <strong>下单提取充值卡密</strong>
                <p>选择所需档位并填写查单凭证，使用支付宝、微信或 USDT 完成付款，在「订单详情页」复制专属卡密（CDK）。</p>
              </div>
            </li>
            <li>
              <b class="step-badge tabular">2</b>
              <div class="step-main">
                <strong>复制账号 Session</strong>
                <p>电脑浏览器保持目标 ChatGPT 登录，打开下方页面全选复制整段内容（<code>Ctrl+A</code> / <code>Cmd+A</code>）。</p>
                <div class="step-links">
                  <a href="https://chatgpt.com/api/auth/session" target="_blank" rel="noopener noreferrer" class="step-link-pill primary">
                    <ExternalLink :size="12" />打开 Session 页
                  </a>
                  <button type="button" class="step-link-pill" @click="copyUrl('https://chatgpt.com/api/auth/session')">
                    <component :is="copied === 'https://chatgpt.com/api/auth/session' ? Check : Copy" :size="12" />
                    {{ copied === 'https://chatgpt.com/api/auth/session' ? '已复制网址' : '复制网址' }}
                  </button>
                </div>
              </div>
            </li>
            <li>
              <b class="step-badge tabular">3</b>
              <div class="step-main">
                <strong>提交一键秒充</strong>
                <p>进入自助充值通道，粘贴卡密与 Session 提交，等待约 1 分钟刷新页面即刻生效。</p>
                <div class="step-links">
                  <a href="https://admallfb.xyz/zh" target="_blank" rel="noopener noreferrer" class="step-link-pill primary">
                    <ExternalLink :size="12" />前往自助充值页
                  </a>
                  <button type="button" class="step-link-pill" @click="copyUrl('https://admallfb.xyz/zh')">
                    <component :is="copied === 'https://admallfb.xyz/zh' ? Check : Copy" :size="12" />
                    {{ copied === 'https://admallfb.xyz/zh' ? '已复制网址' : '复制网址' }}
                  </button>
                </div>
              </div>
            </li>
          </ol>
        </div>
      </section>

      <!-- 02. Claude UID / Finished Account 2FA / SMS Verification Guide -->
      <section id="other-flows" class="doc-card">
        <header class="doc-heading">
          <span class="doc-icon-box"><ShieldCheck :size="20" /></span>
          <h2>Claude 免密直充、成品号 2FA 与接码说明</h2>
          <span class="doc-num tabular">02</span>
        </header>

        <div class="doc-body">
          <div class="flow-grid-3">
            <div class="mini-flow-box">
              <strong>Claude Pro（UID 免密秒充）</strong>
              <p>确认旧订阅已到期且无逾期账单 → 付款拿卡密 → 在 Claude 设置复制账户 <code>UID</code> 填入自助充值页，1–3 分钟自动开通。</p>
            </div>
            <div class="mini-flow-box">
              <strong>独享成品号（含 2FA 登录）</strong>
              <p>付款后提取账号、密码与 2FA 密钥 → 打开在线 2FA 工具粘贴密钥生成 6 位动态码完成首登；固定纯净 IP 使用满 7 天后再改密码。</p>
              <div class="step-links" style="margin-top: 8px">
                <a href="https://2fa.live/" target="_blank" rel="noopener noreferrer" class="step-link-pill primary">
                  <ExternalLink :size="12" />2FA 验证码生成工具
                </a>
              </div>
            </div>
            <div class="mini-flow-box">
              <strong>ChatGPT / Codex 美区接码</strong>
              <p>付款获取美国号码与收码网址 → <strong>先在验证页输入号码点击发送验证码激活通道</strong> → 打开收码链接读取 6 位短信码完成绑定。</p>
            </div>
          </div>
        </div>
      </section>

      <!-- 03. Payment Methods & Arrival Notice -->
      <section id="payment" class="doc-card">
        <header class="doc-heading">
          <span class="doc-icon-box"><Wallet :size="20" /></span>
          <h2>收款方式与到账说明（支付宝 / 微信 / USDT）</h2>
          <span class="doc-num tabular">03</span>
        </header>

        <div class="doc-body">
          <div class="flow-grid-3" style="margin-bottom: 14px">
            <div class="mini-flow-box">
              <strong>支付宝扫码直付（推荐）</strong>
              <p>提交订单后站内直接展示支付宝付款码，手机支付宝扫一扫确认付款，通常 <strong>3–10 秒</strong>自动回调并立即发卡。</p>
            </div>
            <div class="mini-flow-box">
              <strong>微信扫码支付</strong>
              <p>选择微信扫码弹出专属二维码，使用手机微信扫一扫即可完成人民币支付并自动发放卡密。</p>
            </div>
            <div class="mini-flow-box">
              <strong>USDT 链上直付</strong>
              <p>支持 <code>TRC20</code> / <code>BEP20</code> / <code>Polygon</code> / <code>X Layer</code>，适合海外用户或大额采购，链上自动核账秒发。</p>
            </div>
          </div>
          <ul class="bullet-list">
            <li><strong>USDT 精确到 4 位小数尾数：</strong>使用 USDT 付款时，每张付款单都会分配唯一随机小数尾数（如 <code>17.7042 USDT</code>），链上监听器凭该精确金额自动匹配入账。</li>
            <li><strong>交易所提币手续费请另加：</strong>若从交易所提币，请确保扣除网络提币费后<strong>实际链上到账金额</strong>完全等于付款单所示金额。</li>
            <li><strong>异常转账人工兜底：</strong>若不慎转错尾数、超时到账或扫码后页面未及时刷新，款项不会丢失，请在订单页提交工单附上交易单号 / 哈希（TxID）核验入账。</li>
          </ul>
        </div>
      </section>

      <!-- 04. Aftersales & Privacy -->
      <section id="support" class="doc-card">
        <header class="doc-heading">
          <span class="doc-icon-box"><LifeBuoy :size="20" /></span>
          <h2>售后质保与数据加密保障</h2>
          <span class="doc-num tabular">04</span>
        </header>

        <div class="doc-body">
          <ul class="bullet-list">
            <li><strong>充值失败全额保障：</strong>因供货渠道库存不足、上游退单或卡密本身无法兑换导致的未履约订单，核实后支持原路全额退回。</li>
            <li><strong>质保期内掉订阅售后：</strong>标注「质保 30 天 / 质保订阅」的规格，如在质保期内出现异常掉订阅，可在原订单内发起售后核实按剩余天数退差或补发（因高危乱跳 IP、违规反代等触发的官方封号不在质保范围内）。</li>
            <li><strong>独立密钥加密保护：</strong>客户订单资料在服务端采用独立的 <Lock :size="12" style="vertical-align: -1px" /> <code>AES-256-GCM</code> 密钥加密留档，无需注册即可凭「邮箱 + 查询密码」安全查单与提交工单。</li>
          </ul>
        </div>
      </section>

      <!-- 05. Agent & Independent Sub-Shop Guide (Main Site Only) -->
      <section v-if="!shopSlug" id="agent-guide" class="doc-card">
        <header class="doc-heading">
          <span class="doc-icon-box"><Store :size="20" /></span>
          <h2>一级代理与独立分店开通流程</h2>
          <span class="doc-num tabular">05</span>
        </header>

        <div class="doc-body">
          <ol class="flow-steps">
            <li>
              <b class="step-badge tabular">1</b>
              <div class="step-main">
                <strong>注册普通账号并提交一级代理申请（开通费 5 USDT）</strong>
                <p>在 <RouterLink to="/login" style="color: var(--accent); font-weight: 600">登录/注册页</RouterLink> 注册一个用户账号，登录后进入 <RouterLink to="/agent" style="color: var(--accent); font-weight: 600">代理中心（/agent）</RouterLink> 填写推广渠道或采购说明提交申请，系统会自动生成一笔 <strong>5 USDT</strong> 的一级代理开通订单。</p>
              </div>
            </li>
            <li>
              <b class="step-badge tabular">2</b>
              <div class="step-main">
                <strong>链上支付 5 USDT 开通费，自动秒开「代理供货价」</strong>
                <p>在开通订单页选择任一 USDT 网络（<code>TRC20</code> / <code>BEP20</code> / <code>Polygon</code> / <code>X Layer</code>）完成 <strong>5 USDT</strong> 支付，链上确认到账后账号身份<strong>自动秒级升级为一级代理</strong>（也可由管理员在后台「代理管理」手动核准）。此后代理登录主站选购任何商品，价格自动切换为专属「代理供货价」（如 Plus 代理价 ¥112 vs 零售价 ¥118）。</p>
              </div>
            </li>
            <li>
              <b class="step-badge tabular">3</b>
              <div class="step-main">
                <strong>免费申请开设独立品牌分店（/s/店铺标识）</strong>
                <p>成为一级代理后，在 <RouterLink to="/agent/shop" style="color: var(--accent); font-weight: 600">分店工作台（/agent/shop）</RouterLink> 填写分店名称、专属路径（如 <code>/s/myshop</code>）、主题色与客服联系方式提交开店；管理员在后台「分店管理」点击<strong>核准营业</strong>即刻生效。</p>
              </div>
            </li>
            <li>
              <b class="step-badge tabular">4</b>
              <div class="step-main">
                <strong>免配支付接口，满 24 小时自动解冻、满 ¥50 申请提现</strong>
                <p>代理无需申请任何收款商户号——客户访问 <code>https://www.bxkaishop.com/s/你的分店标识</code> 下单时直接共用总部支付宝与多链 USDT 收银台并自动发卡。订单交付完成无售后满 <strong>24 小时</strong>后，毛利差价（<code>分店零售价 - 代理供货价</code>）自动转入可提现余额；在分店工作台绑定您的 <strong>USDT 钱包地址或支付宝账号</strong>，满 <strong>¥50</strong> 即可发起提现。</p>
                <div class="step-links">
                  <RouterLink to="/agent" class="step-link-pill primary">
                    前往代理与分店中心 <ArrowRight :size="12" />
                  </RouterLink>
                </div>
              </div>
            </li>
          </ol>
        </div>
      </section>
    </div>
  </StoreLayout>
</template>

<style scoped>
.help-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.help-head h1 {
  margin: 6px 0 5px;
  font-size: 25px;
  font-weight: 700;
  letter-spacing: -0.025em;
}
.help-head p {
  margin: 0;
  font-size: 13.5px;
  color: var(--muted);
}
.quick-portal-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 10px;
}
.quick-portal-bar :deep(.app-btn),
.quick-portal-bar .app-btn {
  min-height: 38px;
  padding: 0 16px;
  font-size: 13.5px;
}

.doc-card {
  --doc-green-bg: var(--card-subtle);
  --doc-green-line: var(--border);
  border: 1px solid var(--border);
  border-radius: 16px;
  background: var(--card);
  box-shadow: var(--panel-shadow);
  overflow: hidden;
  scroll-margin-top: 84px;
}
[data-theme="dark"] .doc-card {
  --doc-green-bg: var(--card-subtle);
  --doc-green-line: var(--border);
}

.doc-heading {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 15px 20px;
  background: var(--doc-green-bg);
  border-bottom: 1px solid var(--doc-green-line);
}
.doc-icon-box {
  width: 42px;
  height: 42px;
  border-radius: 13px;
  background: var(--logo-medallion-bg);
  border: 1px solid var(--logo-medallion-border);
  box-shadow: var(--logo-medallion-shadow);
  color: var(--positive-ink);
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
}
.doc-heading h2 {
  margin: 0;
  font-size: 17.5px;
  font-weight: 700;
  color: var(--ink);
}
.doc-num {
  margin-left: auto;
  font-size: 12.5px;
  font-weight: 600;
  letter-spacing: 0.14em;
  color: var(--muted);
}

.doc-body {
  padding: 16px 20px 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--ink-2);
}

.callout-banner.is-notice {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 11px 14px;
  border-radius: 10px;
  background: #fefce8;
  border: 1px solid #fef08a;
  color: #0f172a;
}
[data-theme="dark"] .callout-banner.is-notice {
  background: rgba(250, 204, 21, 0.12);
  border-color: rgba(250, 204, 21, 0.25);
  color: var(--ink);
}

.flow-steps {
  list-style: none;
  margin: 0;
  padding: 0;
}
.flow-steps li {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px 0;
}
.flow-steps li:first-child {
  padding-top: 2px;
}
.flow-steps li + li {
  border-top: 1px solid var(--border);
}
.step-badge {
  width: 26px;
  height: 26px;
  border-radius: 8px;
  background: var(--doc-green-bg);
  border: 1px solid var(--doc-green-line);
  color: var(--positive-ink);
  font-size: 12.5px;
  font-weight: 720;
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
  margin-top: 2px;
}
.step-main strong {
  display: block;
  font-size: 14px;
  font-weight: 680;
  color: var(--ink);
  margin-bottom: 3px;
}
.step-main p {
  margin: 0;
  color: var(--muted);
}

.step-links {
  margin-top: 10px;
  display: flex;
  flex-wrap: wrap;
  gap: 9px;
}
.step-link-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 36px;
  padding: 0 15px;
  border-radius: var(--r-md);
  border: 1px solid var(--border-strong);
  background: var(--card);
  box-shadow: var(--btn-shadow);
  font-size: 13px;
  font-weight: 640;
  color: var(--ink-2);
  transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}
.step-link-pill:hover {
  background: var(--surface);
  color: var(--ink);
}
.step-link-pill.primary {
  background: var(--accent-solid);
  border-color: var(--accent-solid);
  color: var(--accent-ink);
  box-shadow: var(--btn-primary-shadow);
}
.step-link-pill.primary:hover {
  background: var(--accent-hover);
  border-color: var(--accent-hover);
  color: var(--accent-ink);
}

.flow-grid-3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}
.mini-flow-box {
  padding: 13px 14px;
  border-radius: 11px;
  background: var(--card-subtle);
  border: 1px solid var(--border);
}
.mini-flow-box strong {
  display: block;
  font-size: 13.5px;
  color: var(--ink);
  margin-bottom: 5px;
}
.mini-flow-box p {
  margin: 0;
  font-size: 12.5px;
  color: var(--muted);
  line-height: 1.6;
}

.bullet-list {
  margin: 0;
  padding-left: 19px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.bullet-list strong {
  color: var(--ink);
}
code {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--surface);
  font-size: 12px;
}

@media (max-width: 860px) {
  .flow-grid-3 {
    grid-template-columns: 1fr;
  }
}
</style>
