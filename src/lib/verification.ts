import { shallowRef } from 'vue'
import { request, ApiError } from './transport'

export interface Challenge {
  id: string
  siteKey: string
  action: string
  cdata: string
  label: string
  expiresAt: number
  testMode: boolean
  requiresCaptcha?: boolean
  requiresPassword: boolean
  requiresMfa?: boolean
  passwordLabel?: string
}

export interface Verification {
  id: string
  token: string
  password?: string
  otp?: string
}

export interface PendingVerification {
  challenge: Challenge
  resolve: (proof: Verification) => void
  reject: (error: Error) => void
  retry: () => Promise<void>
}

export const pendingVerification = shallowRef<PendingVerification | null>(null)
let busy = false
let generation = 0

export async function verifyOperation(path: string, data: unknown, key?: string): Promise<Verification> {
  if (busy) throw new ApiError('请先完成当前安全验证', 409, 'VERIFICATION_IN_PROGRESS')
  busy = true
  const run = ++generation
  try {
    const bytes = new TextEncoder().encode(JSON.stringify(data))
    const payloadHash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
      .map(b => b.toString(16).padStart(2, '0'))
      .join('')
    const getChallenge = () => request<Challenge>('/security/challenge', { path, payloadHash, idempotencyKey: key || '' })
    const challenge = await getChallenge()
    if (run !== generation) throw new ApiError('已取消安全验证，操作尚未提交', 400, 'VERIFICATION_CANCELLED')
    if (challenge.requiresCaptcha === false && !challenge.requiresPassword && !challenge.requiresMfa) {
      return { id: challenge.id, token: '' }
    }
    return await new Promise<Verification>((resolve, reject) => {
      const resolveOnce = (proof: Verification) => { pendingVerification.value = null; resolve(proof) }
      const rejectOnce = (error: Error) => { pendingVerification.value = null; reject(error) }
      const retry = async () => {
        const next = await getChallenge()
        if (pendingVerification.value) pendingVerification.value = { ...pendingVerification.value, challenge: next }
      }
      pendingVerification.value = { challenge, resolve: resolveOnce, reject: rejectOnce, retry }
    })
  } finally {
    busy = false
  }
}

export function cancelVerification() {
  generation++
  pendingVerification.value?.reject(new ApiError('已取消安全验证，操作尚未提交', 400, 'VERIFICATION_CANCELLED'))
}
