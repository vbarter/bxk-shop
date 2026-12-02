<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { ArrowLeft, FileText, Lock } from '@lucide/vue'
import StoreLayout from '../components/app/StoreLayout.vue'
import { buildShopPrefix, shopCache } from '../lib/shop-context'

const props = defineProps<{ doc: 'terms' | 'privacy' }>()
const route = useRoute()
const shopSlug = computed(() => (typeof route.params.slug === 'string' ? route.params.slug : ''))
const shopPrefix = computed(() => buildShopPrefix(shopSlug.value))
const shopName = computed(() => (shopSlug.value ? shopCache.get(shopSlug.value)?.name || shopSlug.value : '巴小卡AI小店'))
const isTerms = computed(() => props.doc === 'terms')
// Update this date whenever the text below changes.
const effectiveDate = '2026-11-18'
</script>

<template>
  <StoreLayout>
    <div class="app-page legal-page">
      <header class="legal-head">
        <RouterLink v-if="shopSlug" :to="shopPrefix" class="app-back" style="margin-bottom: 10px">
          <ArrowLeft :size="14" />返回本店选购商品
        </RouterLink>
        <span class="app-eyebrow">
          <FileText v-if="isTerms" :size="12" />
          <Lock v-else :size="12" />
          {{ isTerms ? 'TERMS OF SERVICE' : 'PRIVACY POLICY' }}
        </span>
        <h1>{{ isTerms ? `${shopName} 服务条款` : `${shopName} 隐私政策` }}</h1>
        <p class="tabular">生效日期：{{ effectiveDate }}</p>
        <div class="sw-segmented legal-switch">
          <RouterLink :to="`${shopPrefix}/terms`" custom v-slot="{ navigate }">
            <button type="button" :class="{ active: isTerms }" @click="navigate">服务条款</button>
          </RouterLink>
          <RouterLink :to="`${shopPrefix}/privacy`" custom v-slot="{ navigate }">
            <button type="button" :class="{ active: !isTerms }" @click="navigate">隐私政策</button>
          </RouterLink>
        </div>
      </header>

      <article v-if="isTerms" class="app-panel legal-body">
        <h2>1. 服务说明</h2>
        <p>巴小卡AI小店（以下简称“本站”）提供第三方数字订阅、会员与兑换码的代购代充服务。本站并非 OpenAI、Anthropic、X 等平台的官方销售渠道，商品名称与商标归各自权利人所有，仅用于说明服务对象。</p>

        <h2>2. 下单与付款</h2>
        <ul>
          <li>下单前请仔细核对商品规格、目标账号或结算链接等充值资料；因资料填写错误导致的充值失败或误充，责任由下单人承担。</li>
          <li>本站支持支付宝直付、微信扫码及 USDT 链上精确金额收款。使用 USDT 付款时请严格按付款页显示的网络与金额转账；转错网络、少转或逾期到账的款项将由人工核对处理，可能产生延迟或无法追回的链上损失。</li>
          <li>订单价格以下单时页面显示为准，付款后锁定，不因上游成本波动而变化。</li>
        </ul>

        <h2>3. 交付</h2>
        <ul>
          <li>付款确认后系统自动向供货渠道提交订单，通常数分钟内完成；高峰期或上游维护时可能延长，进度可在订单页实时查看。</li>
          <li>本站绝不索取任何平台的登录密码。任何以本站名义索要密码的行为均与本站无关。</li>
        </ul>

        <h2>4. 售后与退款</h2>
        <ul>
          <li>因库存不足、上游退单或无法完成充值导致未履约的订单，经核实后全额退回。</li>
          <li>数字商品一经充值成功或兑换码已发放，除商品页明确标注的质保范围外，不支持无理由退款。</li>
          <li>经核实的退款将按原支付方式（人民币原路或原币种 USDT）退回；涉及链上退币时，网络转账手续费可能由退款金额承担。</li>
          <li>平台账号因用户自身行为（如违反该平台使用条款）被限制或封禁的，不属于本站售后范围。</li>
        </ul>

        <h2>5. 禁止行为</h2>
        <p>不得利用本站从事洗钱、欺诈、盗刷、转售被盗资产或任何违反适用法律的活动。本站有权拒绝或终止可疑订单，并在法律要求时配合有权机关调查。</p>

        <h2>6. 免责声明</h2>
        <p>第三方平台可能随时调整其价格、地区政策或服务内容。对于因第三方平台政策变更、不可抗力或网络故障造成的服务中断，本站在可控范围内尽力协助处理，但不承担间接损失。本站赔偿责任以该笔订单实付金额为上限。</p>

        <h2>7. 条款变更</h2>
        <p>本站可能更新本条款，更新后将在本页公布并标注生效日期。继续使用本站服务即视为接受更新后的条款。</p>

        <h2>8. 联系方式</h2>
        <p>如有疑问，请通过订单页「售后工单」或 <span class="tabular">support@bxkaishop.com</span> 联系我们（请附订单号，切勿发送任何密码）。</p>
      </article>

      <article v-else class="app-panel legal-body">
        <h2>1. 我们收集的信息</h2>
        <ul>
          <li><strong>联系邮箱与订单查询密码</strong>：用于创建订单与免登录查单。查询密码以不可逆哈希方式保存。</li>
          <li><strong>充值资料</strong>：商品要求的目标账号、邮箱或结算链接等，仅用于完成该笔订单。</li>
          <li><strong>付款信息</strong>：链上转账金额、网络与交易哈希（公开区块链数据），本站不接触你的钱包私钥。</li>
          <li><strong>安全日志</strong>：IP 地址、请求时间与人机验证结果，用于防刷与安全审计。</li>
        </ul>

        <h2>2. 信息的使用</h2>
        <p>上述信息仅用于订单履约、售后处理、风险控制与法律合规，不会用于广告推送，也不会出售给任何第三方。</p>

        <h2>3. 信息的共享</h2>
        <ul>
          <li>为完成充值，必要的充值资料会提交给对应的供货渠道。</li>
          <li>人机验证由 Cloudflare Turnstile 提供，会处理你的浏览器与网络信息。</li>
          <li>除法律法规要求或有权机关依法调取外，本站不会向其他第三方披露你的个人信息。</li>
        </ul>

        <h2>4. 存储与安全</h2>
        <ul>
          <li>充值资料在服务端使用独立密钥 AES-256-GCM 加密存储，页面与分店店主仅能看到脱敏摘要。</li>
          <li>数据库每日加密备份，备份密钥与数据分离保存。</li>
          <li>管理员后台强制启用双重验证，所有敏感操作写入审计日志。</li>
        </ul>

        <h2>5. 保存期限与你的权利</h2>
        <p>订单相关记录在完成后保留必要的期限以满足售后、对账与合规要求。你可以通过售后工单申请查询、更正或在法律允许范围内删除你的个人信息。</p>

        <h2>6. Cookie</h2>
        <p>本站仅使用维持登录状态与订单临时查看权限所必需的 Cookie，不使用第三方追踪或广告 Cookie。</p>

        <h2>7. 联系我们</h2>
        <p>隐私相关问题请联系 <span class="tabular">support@bxkaishop.com</span>。</p>
      </article>
    </div>
  </StoreLayout>
</template>

<style scoped>
.legal-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
  max-width: 860px;
}
.legal-head h1 {
  margin: 6px 0 4px;
  font-size: 26px;
  font-weight: 700;
  letter-spacing: -0.03em;
}
.legal-head p {
  margin: 0 0 12px;
  font-size: 12.5px;
  color: var(--muted);
}
.legal-body {
  padding: 24px 28px;
  font-size: 13.5px;
  line-height: 1.8;
  color: var(--ink-2);
}
.legal-body h2 {
  margin: 22px 0 6px;
  font-size: 15px;
  font-weight: 650;
  color: var(--ink);
}
.legal-body h2:first-child {
  margin-top: 0;
}
.legal-body p {
  margin: 0;
}
.legal-body ul {
  margin: 0;
  padding-left: 20px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.legal-body strong {
  color: var(--ink);
}
</style>
