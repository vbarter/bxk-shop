<script setup lang="ts">
defineProps<{ size?: number }>()
</script>

<template>
  <span class="xb-brand-mark" :style="{ width: (size || 34) + 'px', height: (size || 34) + 'px' }" aria-hidden="true">
    <svg viewBox="0 0 36 36" fill="none">
      <defs>
        <linearGradient id="xb-mark-grad" x1="0" y1="0" x2="36" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="var(--brand-bg-start, #1c6650)" />
          <stop offset="100%" stop-color="var(--brand-bg-end, #124234)" />
        </linearGradient>
      </defs>
      <rect width="36" height="36" rx="9" fill="url(#xb-mark-grad)" />
      <path d="M11.5 11.5L24.5 24.5M24.5 11.5L11.5 24.5" stroke="var(--brand-stroke, #f8fafc)" stroke-width="3.2" stroke-linecap="round" />
      <circle cx="25.5" cy="10.5" r="2.4" fill="var(--brand-sun, #f3c16b)" />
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
