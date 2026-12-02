<script setup lang="ts">
import { ref } from 'vue'
import { Eye, EyeOff } from '@lucide/vue'

defineProps<{
  id?: string
  modelValue: string
  placeholder?: string
  required?: boolean
  minlength?: number
  maxlength?: number
  disabled?: boolean
  ariaDescribedby?: string
}>()
defineEmits<{
  'update:modelValue': [value: string]
  input: [event: Event]
}>()

const shown = ref(false)
</script>

<template>
  <div class="sensitive-wrap">
    <input
      :id="id"
      :type="shown ? 'text' : 'password'"
      :value="modelValue"
      :placeholder="placeholder"
      :required="required"
      :minlength="minlength"
      :maxlength="maxlength"
      :disabled="disabled"
      :aria-describedby="ariaDescribedby"
      autocomplete="off"
      @input="e => { $emit('update:modelValue', (e.target as HTMLInputElement).value); $emit('input', e) }"
    />
    <button
      type="button"
      class="sensitive-toggle"
      :aria-label="shown ? '隐藏内容' : '显示内容'"
      @click="shown = !shown"
    >
      <EyeOff v-if="shown" :size="15" />
      <Eye v-else :size="15" />
    </button>
  </div>
</template>

<style scoped>
.sensitive-wrap {
  position: relative;
  display: flex;
  align-items: center;
}
.sensitive-wrap input {
  padding-right: 38px !important;
}
.sensitive-toggle {
  position: absolute;
  right: 6px;
  width: 28px;
  height: 28px;
  border-radius: 6px;
  display: inline-grid;
  place-items: center;
  color: var(--muted);
}
.sensitive-toggle:hover {
  background: var(--surface);
  color: var(--ink);
}
</style>
