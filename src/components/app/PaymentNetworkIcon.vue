<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ network: string; size?: number }>()

const files: Record<string, string> = {
  trc20: 'trc20.svg',
  bep20: 'bep20.svg',
  polygon: 'polygon.png',
  xlayer: 'xlayer.svg',
  arb: 'arbitrum.svg',
  arbusdc: 'arbitrum.svg',
}

const iconSrc = computed(() => {
  const key = props.network.toLowerCase()
  return Object.hasOwn(files, key) ? `/brands/networks/${files[key]}` : ''
})
</script>

<template>
  <img
    v-if="iconSrc"
    :src="iconSrc"
    alt=""
    :style="{ width: (size || 18) + 'px', height: (size || 18) + 'px' }"
    class="net-icon"
  />
</template>

<style scoped>
.net-icon {
  object-fit: contain;
  flex-shrink: 0;
  padding: 2px;
  border-radius: 5px;
  background: #ffffff;
}
</style>
