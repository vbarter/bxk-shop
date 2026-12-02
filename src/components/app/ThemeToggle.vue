<script setup lang="ts">
import { Moon, Sun } from '@lucide/vue'
import { colorTheme, toggleColorTheme } from '../../lib/theme'
</script>

<template>
  <button
    type="button"
    class="stayhere-pref-btn theme-icon-btn"
    :aria-label="colorTheme === 'dark' ? '切换为浅色模式' : '切换为深色模式'"
    :title="colorTheme === 'dark' ? '切换到浅色模式' : '切换到曜石深色'"
    @click="toggleColorTheme"
  >
    <Sun v-if="colorTheme === 'dark'" :size="15" :stroke-width="1.85" />
    <Moon v-else :size="15" :stroke-width="1.85" />
  </button>
</template>

<style scoped>
.theme-icon-btn {
  width: 32px;
  padding: 0;
}
</style>
