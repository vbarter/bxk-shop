import { computed, onMounted, ref } from 'vue'
import { request } from './transport'
import { session, type UsdtOptions } from './api'

export function usePaymentQuote(centsGetter: () => number | null) {
  const liveOptions = ref<UsdtOptions | null>(session.usdt)

  onMounted(async () => {
    if (!session.paymentEnabled) return
    try {
      const res = await request<UsdtOptions | null>('/payment/options')
      if (res) {
        liveOptions.value = res
        session.usdt = res
      }
    } catch {}
  })

  const rate = computed(() => liveOptions.value?.rate ?? session.usdt?.rate ?? null)

  const estimate = computed(() => {
    const cents = centsGetter()
    const r = rate.value
    if (cents == null || cents <= 0 || !r || r <= 0) return null
    const usdt = Math.ceil((cents / 100 / r) * 100) / 100
    return usdt.toFixed(2)
  })

  const rateLabel = computed(() => {
    const r = rate.value
    if (!r) return ''
    return `1 USDT ≈ ¥${r.toFixed(2)}`
  })

  return { estimate, rateLabel, rate }
}
