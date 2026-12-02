import { reactive, ref } from 'vue'
import { api, type Shop } from './api'

const STORAGE_KEY = 'xbuding:active-shop-slug'

export const shopCache = reactive(new Map<string, Shop>())
const inflight = new Map<string, Promise<Shop | null>>()

function readInitialSlug(): string {
  if (typeof window === 'undefined') return ''
  try {
    return sessionStorage.getItem(STORAGE_KEY) || ''
  } catch {
    return ''
  }
}

const rememberedSlug = ref<string>(readInitialSlug())

export function rememberShopSlug(slug: string | null | undefined) {
  const clean = typeof slug === 'string' ? slug.trim().toLowerCase() : ''
  if (!clean) return
  rememberedSlug.value = clean
  if (typeof window !== 'undefined') {
    try {
      sessionStorage.setItem(STORAGE_KEY, clean)
    } catch {
      /* ignore private mode storage quota */
    }
  }
}

export function clearRememberedShopSlug() {
  rememberedSlug.value = ''
  if (typeof window !== 'undefined') {
    try {
      sessionStorage.removeItem(STORAGE_KEY)
    } catch {
      /* ignore */
    }
  }
}

export function getRememberedShopSlug(): string {
  return rememberedSlug.value
}

export function primeShopCache(shop: Shop | null | undefined) {
  if (!shop?.slug) return
  shopCache.set(shop.slug, shop)
  rememberShopSlug(shop.slug)
}

export async function ensureShopLoaded(slug: string | null | undefined): Promise<Shop | null> {
  const clean = typeof slug === 'string' ? slug.trim().toLowerCase() : ''
  if (!clean) return null
  const hit = shopCache.get(clean)
  if (hit) return hit
  const pending = inflight.get(clean)
  if (pending) return pending

  const req = api<{ shop: Shop }>('/shops/' + encodeURIComponent(clean))
    .then(res => {
      if (res?.shop) {
        shopCache.set(clean, res.shop)
        return res.shop
      }
      return null
    })
    .catch(() => null)
    .finally(() => {
      inflight.delete(clean)
    })

  inflight.set(clean, req)
  return req
}

export function buildShopPrefix(slug: string | null | undefined): string {
  const clean = typeof slug === 'string' ? slug.trim() : ''
  return clean ? `/s/${encodeURIComponent(clean)}` : ''
}
