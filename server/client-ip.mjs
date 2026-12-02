import { isIP } from 'node:net'

export function normalizeIp(value) {
  if (typeof value !== 'string' || value.length > 64 || value.includes('%')) return null
  const input = value.trim()
  const version = isIP(input)
  if (version === 4) return input
  if (version !== 6) return null
  const canonical = new URL(`http://[${input}]/`).hostname.slice(1, -1)
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical)
  if (mapped) {
    const parts = mapped.slice(1).map(part => Number.parseInt(part, 16))
    return [parts[0] >>> 8, parts[0] & 255, parts[1] >>> 8, parts[1] & 255].join('.')
  }
  return canonical
}

export function trustedProxyIps(value = '') {
  if (typeof value !== 'string') throw new Error('APP_TRUSTED_PROXY_IPS must contain exact proxy IP addresses')
  if (!value.trim()) return []
  const addresses = value.split(',').map(normalizeIp)
  if (addresses.some(ip => !ip)) throw new Error('APP_TRUSTED_PROXY_IPS requires exact IPs; ranges, wildcards and hostnames are not accepted')
  return [...new Set(addresses)]
}

export function createClientIpResolver(addresses = []) {
  const trusted = new Set(addresses)
  return req => {
    const peer = normalizeIp(req.socket?.remoteAddress)
    if (peer && trusted.has(peer)) return normalizeIp(req.headers?.['x-real-ip']) || peer
    return peer || 'unknown'
  }
}
