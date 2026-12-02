<script setup lang="ts">
withDefaults(
  defineProps<{
    method: 'alipay' | 'wechat' | 'usdt'
    size?: number
  }>(),
  { size: 24 }
)
</script>

<template>
  <!-- Alipay Official Blue Squircle + White Glyph -->
  <svg
    v-if="method === 'alipay'"
    :width="size"
    :height="size"
    viewBox="0 0 32 32"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    class="pm-icon"
    aria-hidden="true"
  >
    <rect width="32" height="32" rx="8" fill="#1677FF" />
    <path
      d="M25.6 20.55c-2.02-.82-4.26-1.86-5.68-2.66.77-1.36 1.38-2.89 1.78-4.53h-4.74v-1.88h5.72V9.94h-5.72V7.4h-2.34v2.54H9.1v1.54h5.52v1.88H9.86v1.48h9.39c-.34 1.15-.82 2.23-1.44 3.2-2.06-.95-4.32-1.64-6.37-1.64-3.02 0-4.94 1.56-4.94 3.84 0 2.38 2.02 3.96 5.26 3.96 2.66 0 4.96-1.15 6.72-3.17 1.85.97 4.28 2.18 6.24 2.95l.88-3.43Zm-13.94 2.06c-1.86 0-2.98-.88-2.98-2.24 0-1.32 1.14-2.16 2.94-2.16 1.58 0 3.45.6 5.14 1.45-1.39 1.87-3.14 2.95-5.1 2.95Z"
      fill="#FFFFFF"
    />
  </svg>

  <!-- WeChat Pay Official Green Squircle + White Bubble Check Glyph -->
  <svg
    v-else-if="method === 'wechat'"
    :width="size"
    :height="size"
    viewBox="0 0 32 32"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    class="pm-icon"
    aria-hidden="true"
  >
    <rect width="32" height="32" rx="8" fill="#07C160" />
    <path
      d="M12.92 17.85c-.38 0-.74-.18-.97-.49l-2.12-2.92a.56.56 0 0 1 .14-.79.58.58 0 0 1 .76.1l1.97 1.79c.28.25.69.3.99.11l9.94-5.78c.84-1.64-2.46-2.87-7.63-2.87-5.52 0-10 3.74-10 8.36 0 2.54 1.36 4.82 3.52 6.36.19.13.27.38.2.6l-.48 1.78c-.07.25.19.46.42.33l2.06-1.18c.2-.11.43-.14.65-.08.99.26 2.05.4 3.16.4 5.52 0 10-3.74 10-8.36 0-1.35-.39-2.63-1.08-3.76l-10.97 6.18a1.26 1.26 0 0 1-.56.22Z"
      fill="#FFFFFF"
    />
  </svg>

  <!-- USDT Official Emerald Squircle + White Tether Glyph -->
  <svg
    v-else
    :width="size"
    :height="size"
    viewBox="0 0 32 32"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    class="pm-icon"
    aria-hidden="true"
  >
    <rect width="32" height="32" rx="8" fill="#26A17B" />
    <path
      d="M17.54 17.16v-.01c-.1.01-.62.04-1.56.04-.82 0-1.39-.02-1.59-.04v.01c-3.13-.14-5.47-.68-5.47-1.33 0-.65 2.34-1.19 5.47-1.33v2.12c.21.01.79.05 1.6.05.97 0 1.45-.04 1.55-.05V14.5c3.12.14 5.45.68 5.45 1.33 0 .65-2.33 1.19-5.45 1.33Zm0-2.88v-1.9h4.36V9.45H10.12v2.93h4.36v1.9c-3.55.16-6.22.86-6.22 1.7 0 .84 2.67 1.54 6.22 1.7v6.07h3.06v-6.07c3.54-.16 6.2-.86 6.2-1.7 0-.84-2.66-1.54-6.2-1.7Z"
      fill="#FFFFFF"
    />
  </svg>
</template>

<style scoped>
.pm-icon {
  display: inline-block;
  vertical-align: middle;
  flex-shrink: 0;
}
</style>
