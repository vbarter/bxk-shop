<script setup lang="ts">
import { AlertCircle, Inbox, RefreshCw } from '@lucide/vue'

defineProps<{
  loading?: boolean
  error?: string
  empty?: string
}>()
defineEmits<{ retry: [] }>()
</script>

<template>
  <div v-if="loading" class="async-box" role="status" aria-live="polite">
    <span class="spinner" aria-hidden="true" />
    <p>正在加载数据…</p>
  </div>
  <div v-else-if="error" class="async-box is-error" role="alert">
    <AlertCircle :size="22" />
    <p>{{ error }}</p>
    <slot name="error-actions">
      <button type="button" class="app-btn secondary sm" @click="$emit('retry')">
        <RefreshCw :size="13" />重试
      </button>
    </slot>
  </div>
  <div v-else-if="empty" class="async-box is-empty">
    <Inbox :size="24" />
    <p>{{ empty }}</p>
    <slot />
  </div>
</template>

<style scoped>
.async-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 44px 20px;
  border-radius: var(--r-lg);
  border: 1px dashed var(--border-strong);
  background: var(--card-subtle);
  color: var(--muted);
  text-align: center;
}
.async-box p {
  margin: 0;
  font-size: 13px;
  color: var(--ink-2);
}
.async-box.is-error {
  border-style: solid;
  border-color: var(--danger-border);
  background: var(--danger-bg);
  color: var(--danger-ink);
}
.async-box.is-error p {
  color: var(--danger-ink);
}
.spinner {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  border: 2px solid var(--border-strong);
  border-top-color: var(--accent);
  animation: spin 0.7s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
