<script setup lang="ts">
import { ref } from 'vue'
import { RotateCcw } from '@lucide/vue'
import { api, date, money, type Order } from '../../lib/api'

const props = defineProps<{ order: Order }>()
const emit = defineEmits<{ updated: [order: Order]; busy: [value: boolean] }>()

const openForm = ref(false)
const amountYuan = ref((props.order.refundSummary.available / 100).toFixed(2))
const reason = ref('')
const busy = ref(false)
const error = ref('')
let reqKey = crypto.randomUUID()

const statusLabels: Record<string, string> = {
  requested: '待审核',
  approved: '已核准待退回',
  rejected: '未通过',
  canceled: '已撤回',
  succeeded: '已退款',
}

async function submitRefund() {
  if (busy.value) return
  const cents = Math.round(Number(amountYuan.value) * 100)
  if (!Number.isSafeInteger(cents) || cents <= 0 || cents > props.order.refundSummary.available) {
    error.value = `退款金额须在 ¥0.01 – ¥${money(props.order.refundSummary.available)} 之间`
    return
  }
  busy.value = true
  emit('busy', true)
  error.value = ''
  try {
    const updated = await api<Order>(`/orders/${props.order.id}/refunds`, { amount: cents, reason: reason.value }, reqKey)
    reqKey = crypto.randomUUID()
    reason.value = ''
    openForm.value = false
    emit('updated', updated)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
    emit('busy', false)
  }
}

async function cancelRefund(id: string) {
  if (busy.value) return
  busy.value = true
  emit('busy', true)
  error.value = ''
  try {
    const updated = await api<Order>(`/orders/${props.order.id}/refunds/${id}/cancel`, {})
    emit('updated', updated)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
    emit('busy', false)
  }
}
</script>

<template>
  <section class="app-panel refund-panel">
    <header class="refund-head">
      <div>
        <h2>退款记录与申请</h2>
        <p>可退上限 <span class="tabular">¥{{ money(order.refundSummary.available) }}</span> · 审核期间暂停新的派单操作。</p>
      </div>
      <button
        v-if="order.refundSummary.canRequest && !openForm"
        type="button"
        class="app-btn secondary sm"
        @click="amountYuan = (order.refundSummary.available / 100).toFixed(2); openForm = true"
      >
        <RotateCcw :size="13" />申请退款
      </button>
    </header>

    <div v-if="order.refunds.length" class="refund-list">
      <article v-for="r in order.refunds" :key="r.id" class="refund-item">
        <div class="refund-item-top">
          <strong class="tabular">申请 ¥{{ money(r.requestedAmount) }}<template v-if="r.amount != null"> · 核准 ¥{{ money(r.amount) }}</template></strong>
          <span class="app-badge" :class="{ positive: r.status === 'succeeded', warn: r.status === 'requested' || r.status === 'approved' }">
            {{ statusLabels[r.status] || r.status }}
          </span>
        </div>
        <p class="refund-reason">原因：{{ r.reason }}</p>
        <p v-if="r.reviewNote" class="refund-review">审核说明：{{ r.reviewNote }}</p>
        <div class="refund-meta">
          <small class="tabular">{{ date(r.createdAt) }}</small>
          <small v-if="r.execution" class="tabular">凭据：{{ r.execution.reference.slice(0, 18) }}{{ r.execution.reference.length > 18 ? '…' : '' }}</small>
          <button v-if="r.status === 'requested'" type="button" class="app-btn secondary sm" :disabled="busy" @click="cancelRefund(r.id)">
            撤回申请
          </button>
        </div>
      </article>
    </div>

    <form v-if="openForm" class="refund-form" @submit.prevent="submitRefund">
      <div class="refund-field-row">
        <div>
          <label for="rf-amount">申请金额（元）</label>
          <input id="rf-amount" v-model="amountYuan" type="number" step="0.01" min="0.01" :max="(order.refundSummary.available / 100).toFixed(2)" required />
        </div>
        <div style="flex: 2">
          <label for="rf-reason">申请原因</label>
          <input id="rf-reason" v-model="reason" type="text" required maxlength="300" placeholder="请简述申请退款的原因（如充值失败、下错规格）" />
        </div>
      </div>
      <div class="refund-actions">
        <button type="button" class="app-btn secondary sm" :disabled="busy" @click="openForm = false">取消</button>
        <button type="submit" class="app-btn sm" :disabled="busy">{{ busy ? '提交中…' : '确认提交申请' }}</button>
      </div>
    </form>

    <p v-if="error" class="app-error" role="alert">{{ error }}</p>
  </section>
</template>

<style scoped>
.refund-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.refund-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.refund-head h2 {
  margin: 0;
  font-size: 15.5px;
  font-weight: 650;
}
.refund-head p {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--muted);
}
.refund-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.refund-item {
  padding: 12px 14px;
  border-radius: var(--r-md);
  border: 1px solid var(--border);
  background: var(--card-subtle);
}
.refund-item-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.refund-reason,
.refund-review {
  margin: 6px 0 0;
  font-size: 12.5px;
  color: var(--ink-2);
}
.refund-meta {
  margin-top: 8px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  color: var(--muted);
  font-size: 11.5px;
}
.refund-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--border);
}
.refund-field-row {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
}
.refund-field-row > div {
  flex: 1;
  min-width: 180px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.refund-field-row label {
  font-size: 12px;
  font-weight: 600;
}
.refund-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
