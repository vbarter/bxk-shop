<script setup lang="ts">
import { nextTick, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ShieldCheck, RefreshCw, X } from '@lucide/vue'
import SensitiveInput from './SensitiveInput.vue'
import { pendingVerification, cancelVerification } from '../../lib/verification'

type Turnstile = {
  render: (el: HTMLElement, options: Record<string, unknown>) => string
  remove: (id: string) => void
}
declare global {
  interface Window {
    turnstile?: Turnstile
  }
}

const dialog = ref<HTMLDialogElement>()
const container = ref<HTMLDivElement>()
const error = ref('')
const token = ref('')
const password = ref('')
const otp = ref('')
const loading = ref(false)
const retrying = ref(false)
const route = useRoute()

let widget: string | undefined
let scriptPromise: Promise<void> | null = null
let sequence = 0
let timeout: ReturnType<typeof setTimeout> | undefined

function loadScript() {
  if (window.turnstile) return Promise.resolve()
  if (scriptPromise) return scriptPromise
  scriptPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    script.async = true
    const timer = setTimeout(() => {
      script.remove()
      scriptPromise = null
      reject(Error('验证服务加载超时，请检查网络后重试'))
    }, 15000)
    script.onload = () => {
      clearTimeout(timer)
      if (window.turnstile) resolve()
      else {
        script.remove()
        scriptPromise = null
        reject(Error('验证服务暂时无法加载'))
      }
    }
    script.onerror = () => {
      clearTimeout(timer)
      script.remove()
      scriptPromise = null
      reject(Error('无法连接验证服务，请检查网络后重试'))
    }
    document.head.appendChild(script)
  })
  return scriptPromise
}

function removeWidget() {
  if (widget !== undefined) {
    window.turnstile?.remove(widget)
    widget = undefined
  }
  if (timeout) clearTimeout(timeout)
}

async function render() {
  const current = pendingVerification.value
  if (!current) return
  const run = ++sequence
  removeWidget()
  token.value = ''
  password.value = ''
  otp.value = ''
  error.value = ''
  loading.value = true
  try {
    await nextTick()
    if (!dialog.value?.open) dialog.value?.showModal()
    const challenge = current.challenge
    timeout = setTimeout(() => {
      if (run === sequence && pendingVerification.value) {
        token.value = ''
        loading.value = false
        error.value = '验证已过期，请重新验证。'
      }
    }, Math.max(0, challenge.expiresAt - Date.now()))
    if (challenge.requiresCaptcha === false) {
      loading.value = false
      return
    }
    await loadScript()
    if (run !== sequence || !container.value || !pendingVerification.value) return
    widget = window.turnstile!.render(container.value, {
      sitekey: challenge.siteKey,
      action: challenge.action,
      cData: challenge.cdata,
      theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
      size: container.value.clientWidth < 300 ? 'compact' : 'flexible',
      language: 'zh-cn',
      'response-field': false,
      retry: 'never',
      'refresh-expired': 'never',
      callback: (value: string) => {
        if (run !== sequence || !pendingVerification.value) return
        token.value = value
        loading.value = false
        if (!challenge.requiresPassword && !challenge.requiresMfa) complete()
      },
      'error-callback': () => {
        if (run === sequence) {
          loading.value = false
          token.value = ''
          error.value = '验证未完成，请重新验证。'
        }
      },
      'expired-callback': () => {
        if (run === sequence) {
          token.value = ''
          error.value = '验证已过期，请重新验证。'
        }
      },
      'timeout-callback': () => {
        if (run === sequence) {
          token.value = ''
          loading.value = false
          error.value = '验证等待超时，请重试。'
        }
      },
    })
  } catch (e) {
    if (run === sequence) {
      error.value = (e as Error).message
      loading.value = false
    }
  }
}

function complete() {
  const current = pendingVerification.value
  if (
    !current ||
    (current.challenge.requiresCaptcha !== false && !token.value) ||
    current.challenge.expiresAt <= Date.now() ||
    (current.challenge.requiresPassword && !password.value) ||
    (current.challenge.requiresMfa && !otp.value)
  ) return
  current.resolve({
    id: current.challenge.id,
    token: token.value,
    ...(current.challenge.requiresPassword ? { password: password.value } : {}),
    ...(current.challenge.requiresMfa ? { otp: otp.value } : {}),
  })
}

async function retry() {
  retrying.value = true
  error.value = ''
  try {
    await pendingVerification.value?.retry()
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    retrying.value = false
  }
}

watch(() => pendingVerification.value?.challenge.id, async id => {
  if (id) await render()
  else {
    sequence++
    removeWidget()
    dialog.value?.close()
    password.value = ''
    otp.value = ''
    token.value = ''
  }
})
watch(() => route.fullPath, () => cancelVerification())
onUnmounted(() => {
  sequence++
  removeWidget()
  cancelVerification()
})
</script>

<template>
  <dialog ref="dialog" class="security-dialog" aria-labelledby="sec-title" aria-describedby="sec-desc" @cancel.prevent="cancelVerification">
    <div class="sec-header">
      <span class="sec-icon"><ShieldCheck :size="20" /></span>
      <div>
        <h2 id="sec-title">安全验证</h2>
        <p id="sec-desc">{{ pendingVerification?.challenge.label }}前，请完成请求校验。</p>
      </div>
      <button type="button" class="sec-close" aria-label="取消验证" @click="cancelVerification">
        <X :size="16" />
      </button>
    </div>

    <form class="sec-form" @submit.prevent="complete">
      <div v-if="pendingVerification?.challenge.requiresCaptcha !== false" ref="container" class="turnstile-box" />
      <p v-if="loading" class="sec-hint" role="status">正在加载安全验证组件…</p>

      <template v-if="pendingVerification?.challenge.requiresPassword">
        <div class="sec-field">
          <label for="sec-pwd">{{ pendingVerification?.challenge.passwordLabel || '当前登录密码' }}</label>
          <SensitiveInput id="sec-pwd" v-model="password" required :maxlength="128" placeholder="请输入密码核验身份" />
          <small>敏感操作需要复核当前身份凭据。</small>
        </div>
        <div v-if="pendingVerification?.challenge.requiresMfa" class="sec-field">
          <label for="sec-otp">管理员动态验证码 / 恢复码</label>
          <input id="sec-otp" v-model="otp" type="text" required maxlength="32" autocomplete="one-time-code" placeholder="6 位动态码或 32 位恢复码" />
        </div>
        <button
          type="submit"
          class="app-btn full-width"
          :disabled="(pendingVerification?.challenge.requiresCaptcha !== false && !token) || !password || (pendingVerification?.challenge.requiresMfa && !otp)"
        >
          确认并继续
        </button>
      </template>
    </form>

    <p v-if="error" class="app-error" role="alert">{{ error }}</p>
    <div class="sec-footer">
      <button v-if="error" type="button" class="app-btn secondary sm" :disabled="retrying" @click="retry">
        <RefreshCw :size="13" />{{ retrying ? '刷新中…' : '重新获取验证' }}
      </button>
      <button type="button" class="sec-cancel" @click="cancelVerification">取消操作</button>
    </div>
  </dialog>
</template>

<style scoped>
.sec-header {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  margin-bottom: 16px;
}
.sec-icon {
  width: 36px;
  height: 36px;
  border-radius: var(--r-md);
  background: var(--accent-soft);
  color: var(--accent);
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
}
.sec-header h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 650;
}
.sec-header p {
  margin: 4px 0 0;
  font-size: 12.5px;
  color: var(--muted);
}
.sec-close {
  margin-left: auto;
  width: 28px;
  height: 28px;
  border-radius: 6px;
  display: inline-grid;
  place-items: center;
  color: var(--muted);
}
.sec-close:hover {
  background: var(--surface);
  color: var(--ink);
}
.sec-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.turnstile-box {
  min-height: 65px;
}
.sec-hint {
  margin: 0;
  font-size: 12px;
  color: var(--muted);
}
.sec-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.sec-field label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ink);
}
.sec-field small {
  font-size: 11.5px;
  color: var(--muted);
}
.sec-footer {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.sec-cancel {
  margin-left: auto;
  font-size: 12.5px;
  color: var(--muted);
  padding: 4px 8px;
  border-radius: 6px;
}
.sec-cancel:hover {
  background: var(--surface);
  color: var(--ink);
}
</style>
