<script setup lang="ts">
defineProps<{ size?: number }>()
</script>

<template>
  <span class="xb-brand-mark" :style="{ width: (size || 34) + 'px', height: (size || 34) + 'px' }" aria-hidden="true">
    <svg viewBox="0 0 36 36" fill="none">
      <defs>
        <linearGradient id="bxk-mark-grad" x1="0" y1="0" x2="36" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="var(--brand-bg-start, #1c6650)" />
          <stop offset="100%" stop-color="var(--brand-bg-end, #113e31)" />
        </linearGradient>
      </defs>
      <rect width="36" height="36" rx="9" fill="url(#bxk-mark-grad)" />
      <!-- Minimalist smart card silhouette (小卡) -->
      <rect x="7.5" y="10.5" width="21" height="15" rx="3.4" stroke="var(--brand-stroke, #f8fafc)" stroke-width="2.15" />
      <rect x="11" y="15.2" width="5.2" height="3.8" rx="1.1" fill="var(--brand-stroke, #f8fafc)" fill-opacity="0.92" />
      <path d="M11 21.8h7.5" stroke="var(--brand-stroke, #f8fafc)" stroke-width="1.8" stroke-linecap="round" stroke-opacity="0.72" />
      <!-- Warm gold AI 4-point sparkle -->
      <path
        d="M25.6 7.4l.82 2.28 2.28.82-2.28.82-.82 2.28-.82-2.28-2.28-.82 2.28-.82.82-2.28z"
        fill="var(--brand-sun, #f3c16b)"
      />
    </svg>
  </span>
</template>

<style scoped>
.xb-brand-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border-radius: 10px;
  box-shadow:
    0 7px 16px -4px rgba(18, 66, 52, 0.38),
    0 2px 5px rgba(15, 23, 42, 0.12),
    inset 0 1px 0 rgba(255, 255, 255, 0.28);
  transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.2s ease;
}
.xb-brand-mark:hover {
  transform: translateY(-1px) scale(1.03);
}
.xb-brand-mark svg {
  width: 100%;
  height: 100%;
  display: block;
  border-radius: inherit;
}
</style>
