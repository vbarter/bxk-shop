<script setup lang="ts">
import { computed, watchEffect } from 'vue'
import SecurityDialog from './components/app/SecurityDialog.vue'
import { colorTheme } from './lib/theme'

const isDark = computed(() => colorTheme.value === 'dark')

watchEffect(() => {
  const mode = isDark.value ? 'dark' : 'light'
  document.documentElement.dataset.theme = mode
  document.documentElement.style.colorScheme = mode
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', isDark.value ? '#0c0c0e' : '#f7f8fa')
})
</script>

<template>
  <RouterView :key="$route.path" />
  <SecurityDialog />
</template>
