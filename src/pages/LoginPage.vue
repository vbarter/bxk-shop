<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { KeyRound, ShieldCheck, Sparkles, UserPlus } from '@lucide/vue'
import StoreLayout from '../components/app/StoreLayout.vue'
import SensitiveInput from '../components/app/SensitiveInput.vue'
import { api, refreshSession, session } from '../lib/api'

const route = useRoute()
const router = useRouter()

const mode = ref<'login' | 'register'>('login')
const email = ref('')
const name = ref('')
const password = ref('')
const otp = ref('')
const needOtp = ref(false)
const busy = ref(false)
const error = ref('')

const nextPath = computed(() => {
  const n = typeof route.query.next === 'string' ? route.query.next : '/'
  return n.startsWith('/') && !n.startsWith('//') ? n : '/'
})

async function submit() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    if (mode.value === 'login') {
      await api('/auth/login', { email: email.value, password: password.value, ...(otp.value ? { otp: otp.value } : {}) })
    } else {
      await api('/auth/register', { email: email.value, name: name.value, password: password.value })
    }
    password.value = ''
    otp.value = ''
    await refreshSession()
    await router.push(session.user?.role === 'admin' && nextPath.value === '/' ? '/admin' : nextPath.value)
  } catch (e: any) {
    if (e?.code === 'MFA_REQUIRED') {
      needOtp.value = true
    }
    error.value = e?.message || '操作未完成'
  } finally {
    busy.value = false
  }
}

async function switchDemo(role: 'customer' | 'agent' | 'admin') {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await api('/dev/session', { role })
    await refreshSession()
    await router.push(role === 'admin' ? '/admin' : role === 'agent' ? '/agent' : nextPath.value)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <StoreLayout>
    <div class="app-page auth-wrap">
      <section class="app-panel auth-card">
        <header class="auth-head">
          <span class="app-eyebrow"><ShieldCheck :size="12" />ACCOUNT ACCESS</span>
          <h1>{{ mode === 'login' ? '登录 巴小卡AI小店 账户' : '注册新账户' }}</h1>
          <p>普通选购支持免注册游客下单；登录账户可集中管理多笔订单或申请一级代理分店。</p>
        </header>

        <div class="sw-segmented auth-tabs" role="tablist">
          <button type="button" :class="{ active: mode === 'login' }" @click="mode = 'login'; error = ''">
            <KeyRound :size="14" />账号登录
          </button>
          <button type="button" :class="{ active: mode === 'register' }" @click="mode = 'register'; error = ''">
            <UserPlus :size="14" />邮箱注册
          </button>
        </div>

        <form class="auth-form" @submit.prevent="submit">
          <div v-if="mode === 'register'" class="field-item">
            <label for="au-name">称呼 / 昵称</label>
            <input id="au-name" v-model="name" type="text" required maxlength="40" placeholder="例如：Alex 或工作室名称" />
          </div>

          <div class="field-item">
            <label for="au-email">邮箱地址</label>
            <input id="au-email" v-model="email" type="email" required maxlength="254" autocomplete="email" placeholder="name@example.com" />
          </div>

          <div class="field-item">
            <label for="au-pwd">{{ mode === 'login' ? '登录密码' : '设置登录密码（至少 10 位）' }}</label>
            <SensitiveInput id="au-pwd" v-model="password" required :minlength="mode === 'register' ? 10 : 1" :maxlength="128" placeholder="请输入独立强密码" />
          </div>

          <div v-if="mode === 'login' && needOtp" class="field-item">
            <label for="au-otp">管理员双重验证码 / 恢复码</label>
            <input id="au-otp" v-model="otp" type="text" required maxlength="32" autocomplete="one-time-code" placeholder="6 位动态验证码" />
          </div>

          <p v-if="error" class="app-error" role="alert">{{ error }}</p>

          <button type="submit" class="app-btn full-width" :disabled="busy">
            {{ busy ? '正在提交…' : mode === 'login' ? '登录账户' : '创建账户并登录' }}
          </button>
        </form>

        <div v-if="session.demoAccounts" class="demo-box">
          <div class="demo-title">
            <Sparkles :size="14" />
            <span>本地开发环境快捷身份（生产环境已禁用）</span>
          </div>
          <div class="demo-btns">
            <button type="button" class="app-btn secondary sm" :disabled="busy" @click="switchDemo('customer')">体验客户</button>
            <button type="button" class="app-btn secondary sm" :disabled="busy" @click="switchDemo('agent')">体验代理</button>
            <button type="button" class="app-btn secondary sm" :disabled="busy" @click="switchDemo('admin')">体验管理员</button>
          </div>
        </div>
      </section>
    </div>
  </StoreLayout>
</template>

<style scoped>
.auth-wrap {
  display: flex;
  justify-content: center;
}
.auth-card {
  width: min(448px, 100%);
  padding: 28px;
  display: flex;
  flex-direction: column;
  gap: 18px;
  background:
    radial-gradient(300px 140px at 12% 0%, rgba(16, 185, 129, 0.08), transparent 74%),
    radial-gradient(260px 140px at 90% 100%, rgba(56, 189, 248, 0.07), transparent 74%),
    var(--card);
}
.auth-head h1 {
  margin: 6px 0 5px;
  font-size: 22px;
  font-weight: 680;
  letter-spacing: -0.02em;
}
.auth-head p {
  margin: 0;
  font-size: 12.5px;
  color: var(--muted);
  line-height: 1.55;
}
.auth-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
}
.auth-tabs > button {
  min-height: 32px;
}
.auth-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.field-item {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.field-item label {
  font-size: 12.5px;
  font-weight: 600;
}
.demo-box {
  padding: 12px 14px;
  border-radius: var(--r-md);
  background: var(--card-subtle);
  border: 1px dashed var(--border-strong);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.demo-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--muted);
}
.demo-btns {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}
</style>
