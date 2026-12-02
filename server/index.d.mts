import type { IncomingMessage, ServerResponse } from 'node:http'

export function createApi(options?: {
  database?: string
  origin?: string
  testMode?: boolean
  worker?: boolean
  security?: Record<string, unknown>
  admall?: Record<string, unknown>
  payments?: Record<string, unknown>
}): {
  handler: (req: IncomingMessage, res: ServerResponse, next?: () => void) => Promise<void>
  close: () => void
  tick: () => Promise<void>
  ready: () => Promise<void>
}
