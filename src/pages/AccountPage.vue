<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { KeyRound, LogOut, ShieldCheck, Smartphone } from '@lucide/vue'
import StoreLayout from '../components/app/StoreLayout.vue'
import SensitiveInput from '../components/app/SensitiveInput.vue'
import { api, date, refreshSession, session } from '../lib/api'

const router = useRouter()

const sessions = ref<{ current: boolean; expiresAt: number }[]>([])
const mfa = ref<{ configured: boolean; enabled: boolean; recoveryRemaining: number } | null>(null)
const enroll = ref<{ secret: string; uri: string; expiresAt: number } | null>(null)
const recoveryCodes = ref<string[]>([])

const newPassword = ref('')
const otpCode = ref('')
const busy = ref(false)
const message = ref('')
const error = ref('')

async function load() {
  try {
    sessions.value = await api('/account/sessions')
    if (session.user?.role === 'admin') {
      mfa.value = await api('/account/mfa')
    }
  } catch (e) {
    error.value = (e as Error).message
  }
}

async function changePassword() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  message.value = ''
  try {
    await api('/account/password', { newPassword: newPassword.value })
    newPassword.value = ''
    message.value = '密码已更新，其余设备会话已自动注销。'
    await load()
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

async function revokeOthers() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  message.value = ''
  try {
    const res = await api<{ revoked: number }>('/account/sessions/revoke', {})
    message.value = `已退出其余 ${res.revoked} 台设备的登录状态。`
    await load()
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

async function startMfa() {
  busy.value = true
  error.value = ''
  try {
    enroll.value = await api('/account/mfa/start', {})
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

async function enableMfa() {
  busy.value = true
  error.value = ''
  try {
    const res = await api<{ enabled: boolean; recoveryCodes: string[] }>('/account/mfa/enable', { otp: otpCode.value })
    recoveryCodes.value = res.recoveryCodes
    enroll.value = null
    otpCode.value = ''
    await refreshSession()
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

async function logout() {
  await api('/auth/logout', {})
  session.user = null
  await router.push('/')
}

onMounted(load)
</script>

<template>
  <StoreLayout>
    <div class="app-page account-page">
      <header class="page-head">
        <div>
          <span class="app-eyebrow">ACCOUNT SECURITY</span>
          <h1>个人中心与账户安全</h1>
          <p>{{ session.user?.name }} · {{ session.user?.email }}</p>
        </div>
        <button type="button" class="app-btn secondary sm" @click="logout">
          <LogOut :size="14" />退出当前登录
        </button>
      </header>

      <p v-if="message" class="app-notice" role="status">{{ message }}</p>
      <p v-if="error" class="app-error" role="alert">{{ error }}</p>

      <div class="account-grid">
        <section class="app-panel block-card">
          <div class="card-head">
            <KeyRound :size="18" />
            <div>
              <h2>修改登录密码</h2>
              <p>更新密码后将自动吊销其他浏览器与设备上的旧会话。</p>
            </div>
          </div>

          <form v-if="session.user?.hasPassword" class="stack-form" @submit.prevent="changePassword">
            <label for="new-pwd">新密码（至少 10 个字符）</label>
            <SensitiveInput id="new-pwd" v-model="newPassword" required :minlength="10" :maxlength="128" placeholder="请输入新的独立登录密码" />
            <div class="right-btn">
              <button type="submit" class="app-btn sm" :disabled="busy">验证原密码并修改</button>
            </div>
          </form>
          <p v-else class="muted-note">当前为本地开发体验账号，未设置固定密码。</p>
        </section>

        <section class="app-panel block-card">
          <div class="card-head">
            <ShieldCheck :size="18" />
            <div>
              <h2>在线设备会话</h2>
              <p>共 {{ sessions.length }} 个有效会话。</p>
            </div>
          </div>

          <ul class="session-list">
            <li v-for="(s, i) in sessions" :key="i">
              <span>{{ s.current ? '当前浏览器会话' : '其他已登录设备' }}</span>
              <small class="tabular">到期：{{ date(new Date(s.expiresAt).toISOString()) }}</small>
            </li>
          </ul>
          <div v-if="sessions.length > 1" class="right-btn">
            <button type="button" class="app-btn secondary sm" :disabled="busy" @click="revokeOthers">
              退出其他所有设备
            </button>
          </div>
        </section>

        <section v-if="session.user?.role === 'admin' && mfa" class="app-panel block-card span-2">
          <div class="card-head">
            <Smartphone :size="18" />
            <div>
              <h2>管理员 TOTP 双重验证 (MFA)</h2>
              <p>启用后，登录管理后台及改价、审核退款等高危写操作必须核验动态验证码。</p>
            </div>
            <span class="app-badge" :class="{ positive: mfa.enabled }">
              {{ mfa.enabled ? `已启用（剩余恢复码 ${mfa.recoveryRemaining} 个）` : mfa.configured ? '未启用' : '未配置密钥' }}
            </span>
          </div>

          <div v-if="recoveryCodes.length" class="recovery-alert">
            <strong>请立即离线备份以下一次性恢复码（仅展示一次）：</strong>
            <div class="code-grid tabular">
              <code v-for="c in recoveryCodes" :key="c">{{ c }}</code>
            </div>
          </div>

          <div v-if="!mfa.enabled && mfa.configured">
            <button v-if="!enroll" type="button" class="app-btn sm" :disabled="busy" @click="startMfa">
              开始绑定验证器 (Authenticator)
            </button>
            <form v-else class="stack-form" @submit.prevent="enableMfa">
              <p class="muted-note">请在身份验证器 App 中手动添加以下密钥，然后输入 6 位动态码完成激活（激活后需重新登录）：</p>
              <code class="secret-code tabular">{{ enroll.secret }}</code>
              <input v-model="otpCode" type="text" required maxlength="6" placeholder="输入验证器显示的 6 位数字" />
              <div class="right-btn">
                <button type="submit" class="app-btn sm" :disabled="busy">确认启用 MFA</button>
              </div>
            </form>
          </div>
        </section>
      </div>
    </div>
  </StoreLayout>
</template>

<style scoped>
.account-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.page-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.page-head h1 {
  margin: 6px 0 4px;
  font-size: 24px;
  font-weight: 680;
}
.page-head p {
  margin: 0;
  font-size: 13px;
  color: var(--muted);
}
.account-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}
.span-2 {
  grid-column: 1 / -1;
}
.block-card {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.card-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  color: var(--accent);
}
.card-head h2 {
  margin: 0;
  font-size: 15.5px;
  font-weight: 650;
  color: var(--ink);
}
.card-head p {
  margin: 3px 0 0;
  font-size: 12px;
  color: var(--muted);
}
.card-head .app-badge {
  margin-left: auto;
}
.stack-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.stack-form label {
  font-size: 12.5px;
  font-weight: 600;
}
.right-btn {
  display: flex;
  justify-content: flex-end;
  margin-top: 4px;
}
.session-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.session-list li {
  display: flex;
  justify-content: space-between;
  padding: 9px 11px;
  border-radius: var(--r-md);
  background: var(--card-subtle);
  border: 1px solid var(--border);
  font-size: 12.5px;
}
.session-list small {
  color: var(--muted);
}
.muted-note {
  margin: 0;
  font-size: 12.5px;
  color: var(--muted);
}
.secret-code {
  padding: 10px 12px;
  border-radius: var(--r-md);
  background: var(--surface);
  font-size: 14px;
  font-weight: 700;
  letter-spacing: 0.08em;
}
.recovery-alert {
  padding: 12px 14px;
  border-radius: var(--r-md);
  background: var(--warn-bg);
  border: 1px solid var(--warn-border);
  color: var(--warn-ink);
  font-size: 12.5px;
}
.code-grid {
  margin-top: 8px;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 6px;
}
.code-grid code {
  padding: 5px 8px;
  border-radius: 5px;
  background: var(--card);
  color: var(--ink);
  font-size: 11.5px;
}
@media (max-width: 760px) {
  .account-grid {
    grid-template-columns: 1fr;
  }
}
</style>
