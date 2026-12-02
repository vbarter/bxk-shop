<script setup lang="ts">
import { Check, Clock, Copy, ExternalLink, Lock, ShieldCheck, Zap } from '@lucide/vue'
import type { GuideStep } from '../../lib/product-guide'

defineProps<{
  steps: GuideStep[]
  copiedUrl: string
}>()

const emit = defineEmits<{
  copy: [url: string]
}>()
</script>

<template>
  <div class="pgf-wrap">
    <div class="pgf-meta-strip">
      <span class="pgf-meta-tag"><Lock :size="11.5" />免密码代充</span>
      <span class="pgf-meta-tag"><Zap :size="11.5" />24h 自动发卡</span>
      <span class="pgf-meta-tag"><ShieldCheck :size="11.5" />支付宝 · 微信 · USDT</span>
    </div>

    <ol class="pgf-timeline">
      <li v-for="(st, idx) in steps" :key="idx" class="pgf-row">
        <div class="pgf-rail" aria-hidden="true">
          <span class="pgf-num tabular">{{ idx + 1 }}</span>
          <span v-if="idx < steps.length - 1" class="pgf-connector" />
        </div>

        <div class="pgf-card">
          <div class="pgf-head">
            <div class="pgf-title-group">
              <strong class="pgf-title">{{ st.title }}</strong>
              <kbd v-if="st.hint" class="pgf-kbd">{{ st.hint }}</kbd>
            </div>
            <span v-if="st.duration" class="pgf-time tabular">
              <Clock :size="11" />{{ st.duration }}
            </span>
          </div>

          <p class="pgf-desc">{{ st.desc }}</p>

          <div v-if="st.links?.length" class="pgf-actions">
            <template v-for="lk in st.links" :key="lk.url">
              <a :href="lk.url" target="_blank" rel="noopener noreferrer" class="pgf-btn primary">
                <ExternalLink :size="14" />{{ lk.label }}
              </a>
              <button type="button" class="pgf-btn" @click="emit('copy', lk.url)">
                <component :is="copiedUrl === lk.url ? Check : Copy" :size="14" />
                {{ copiedUrl === lk.url ? '已复制' : '复制网址' }}
              </button>
            </template>
          </div>
        </div>
      </li>
    </ol>
  </div>
</template>

<style scoped>
.pgf-wrap {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.pgf-meta-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.pgf-meta-tag {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: var(--r-sm);
  font-size: 11.5px;
  font-weight: 560;
  color: var(--ink-2);
  background: var(--card-subtle);
  border: 1px solid var(--border);
}

.pgf-timeline {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}

.pgf-row {
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr);
  gap: 11px;
}

.pgf-rail {
  display: flex;
  flex-direction: column;
  align-items: center;
}

.pgf-num {
  width: 24px;
  height: 24px;
  border-radius: 7px;
  background: var(--surface);
  border: 1px solid var(--border-strong);
  color: var(--ink);
  display: grid;
  place-items: center;
  font-size: 11.5px;
  font-weight: 700;
  flex-shrink: 0;
  margin-top: 8px;
}

.pgf-connector {
  width: 1px;
  flex: 1;
  min-height: 10px;
  margin: 4px 0 -4px;
  background: var(--border-strong);
}

.pgf-card {
  margin-bottom: 9px;
  padding: 10px 13px;
  border-radius: var(--r-md);
  background: var(--card-subtle);
  border: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 5px;
  transition: border-color 0.14s ease, background-color 0.14s ease;
}

.pgf-row:hover .pgf-card {
  border-color: var(--border-strong);
}

.pgf-row:last-child .pgf-card {
  margin-bottom: 0;
}

.pgf-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.pgf-title-group {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}

.pgf-title {
  font-size: 13.5px;
  font-weight: 660;
  color: var(--ink);
  line-height: 1.35;
}

.pgf-kbd {
  padding: 1px 6px;
  border-radius: 4px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 10.5px;
  font-weight: 550;
  color: var(--muted);
  background: var(--card);
  border: 1px solid var(--border-strong);
}

.pgf-time {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  font-weight: 520;
  color: var(--muted);
}

.pgf-desc {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--muted);
}

.pgf-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 5px;
}

.pgf-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 36px;
  padding: 0 14px;
  border-radius: var(--r-md);
  font-size: 13px;
  font-weight: 640;
  color: var(--ink-2);
  background: var(--card);
  border: 1px solid var(--border-strong);
  box-shadow: var(--btn-shadow);
  cursor: pointer;
  transition: border-color 0.14s ease, background-color 0.14s ease, color 0.14s ease;
}

.pgf-btn:hover {
  background: var(--surface);
  color: var(--ink);
}

.pgf-btn.primary {
  color: var(--accent-ink);
  background: var(--accent-solid);
  border-color: var(--accent-solid);
  box-shadow: var(--btn-primary-shadow);
}

.pgf-btn.primary:hover {
  color: var(--accent-ink);
  background: var(--accent-hover);
  border-color: var(--accent-hover);
}
</style>
