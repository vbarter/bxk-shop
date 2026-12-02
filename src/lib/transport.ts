export class ApiError extends Error {
  status: number
  code: string
  retryAfter?: number
  constructor(message: string, status = 500, code = 'REQUEST_FAILED', retryAfter?: number) {
    super(message)
    this.status = status
    this.code = code
    this.retryAfter = retryAfter
  }
}

export async function request<T>(path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const method = body === undefined ? 'GET' : 'POST'
  const res = await fetch('/api' + path, {
    method,
    credentials: 'same-origin',
    headers: {
      Accept: 'application/json',
      ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: method === 'POST' ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new ApiError(data?.message || '请求未完成，请稍后重试', res.status, data?.code, data?.retryAfter)
  }
  return data as T
}
