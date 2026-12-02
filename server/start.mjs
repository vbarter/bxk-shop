import { createServer } from 'node:http'
import { createReadStream, existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { resolve, extname, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { createApi } from './index.mjs'
import { buildRobotsTxt, buildSitemapXml, renderSeoDocument } from './seo.mjs'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
if (existsSync(resolve(root, '.env.local'))) process.loadEnvFile(resolve(root, '.env.local'))

const port = Number(process.env.PORT || 5200)
const host = process.env.HOST || '127.0.0.1'
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT')

const dist = resolve(root, 'dist')
const indexHtmlPath = resolve(dist, 'index.html')
if (!existsSync(indexHtmlPath)) throw new Error('Build the frontend first: npm run build')
const indexTemplate = readFileSync(indexHtmlPath, 'utf8')
const realDist = realpathSync(dist)

const origin = process.env.APP_ORIGIN || `http://127.0.0.1:${port}`
const app = createApi({ origin, database: process.env.DATABASE_PATH || resolve(root, '.local/data/xbuding.sqlite') })

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
}

let cachedSnapshot = null
let cachedSnapshotAt = 0
const ssrPageCache = new Map()
let cachedRobotsEntry = null
let cachedSitemapEntry = null

function makeCachedTextEntry(statusCode, contentType, cacheControl, bodyStr) {
  const rawBuf = Buffer.from(bodyStr, 'utf8')
  const gzBuf = rawBuf.length > 1024 ? gzipSync(rawBuf) : null
  return { statusCode, contentType, cacheControl, rawBuf, gzBuf }
}

function sendCachedEntry(req, res, entry) {
  res.statusCode = entry.statusCode
  res.setHeader('Content-Type', entry.contentType)
  res.setHeader('Cache-Control', entry.cacheControl)
  res.setHeader('Vary', 'Accept-Encoding')
  const acceptEnc = String(req.headers['accept-encoding'] || '')
  if (entry.gzBuf && /\bgzip\b/.test(acceptEnc)) {
    res.setHeader('Content-Encoding', 'gzip')
    res.setHeader('Content-Length', String(entry.gzBuf.length))
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    res.end(entry.gzBuf)
    return
  }
  res.setHeader('Content-Length', String(entry.rawBuf.length))
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  res.end(entry.rawBuf)
}

async function getMemoizedSeoSnapshot() {
  await app.ready()
  const now = Date.now()
  if (cachedSnapshot && now - cachedSnapshotAt < 3000) {
    return cachedSnapshot
  }
  cachedSnapshot = app.publicSeoSnapshot()
  cachedSnapshotAt = now
  ssrPageCache.clear()
  cachedSitemapEntry = null
  return cachedSnapshot
}

function cacheHeaderForStatic(pathname) {
  if (pathname.startsWith('/assets/') || pathname.startsWith('/fonts/')) {
    return 'public, max-age=31536000, immutable'
  }
  if (
    pathname.startsWith('/brands/') ||
    pathname === '/favicon.svg' ||
    pathname === '/og-cover.png' ||
    pathname === '/apple-touch-icon.png' ||
    pathname === '/alipay-app-icon-512.png' ||
    pathname === '/manifest.webmanifest'
  ) {
    return 'public, max-age=604800, stale-while-revalidate=86400'
  }
  if (pathname === '/theme-init.js') {
    return 'public, max-age=86400, stale-while-revalidate=86400'
  }
  return 'public, max-age=3600'
}

function sendTextResponse(req, res, statusCode, contentType, cacheControl, bodyStr) {
  res.statusCode = statusCode
  res.setHeader('Content-Type', contentType)
  res.setHeader('Cache-Control', cacheControl)
  res.setHeader('Vary', 'Accept-Encoding')
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  const acceptEnc = String(req.headers['accept-encoding'] || '')
  if (bodyStr.length > 1024 && /\bgzip\b/.test(acceptEnc)) {
    const gz = gzipSync(Buffer.from(bodyStr, 'utf8'))
    res.setHeader('Content-Encoding', 'gzip')
    res.setHeader('Content-Length', String(gz.length))
    res.end(gz)
    return
  }
  res.end(bodyStr)
}

const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.setHeader('X-Frame-Options', 'DENY')
  if (req.url?.startsWith('/api/')) return app.handler(req, res)
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405)
    res.end()
    return
  }
  try {
    const pathname = decodeURIComponent(new URL(req.url, origin).pathname)

    if (pathname === '/robots.txt') {
      if (!cachedRobotsEntry) {
        cachedRobotsEntry = makeCachedTextEntry(200, mime['.txt'], 'public, max-age=3600', buildRobotsTxt(origin))
      }
      return sendCachedEntry(req, res, cachedRobotsEntry)
    }

    if (pathname === '/sitemap.xml') {
      const snapshot = await getMemoizedSeoSnapshot()
      if (!cachedSitemapEntry) {
        cachedSitemapEntry = makeCachedTextEntry(
          200,
          mime['.xml'],
          'public, max-age=1800, stale-while-revalidate=3600',
          buildSitemapXml(origin, snapshot)
        )
      }
      return sendCachedEntry(req, res, cachedSitemapEntry)
    }

    // Serve static files from dist/ (excluding index.html so HTML routes go through SEO renderer)
    if (pathname !== '/' && pathname !== '/index.html') {
      const candidate = resolve(dist, '.' + pathname)
      if (candidate.startsWith(dist + sep) && existsSync(candidate)) {
        const st = statSync(candidate)
        if (st.isFile()) {
          if (!realpathSync(candidate).startsWith(realDist + sep)) {
            res.writeHead(403)
            res.end()
            return
          }
          const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`
          res.setHeader('Content-Type', mime[extname(candidate)] || 'application/octet-stream')
          res.setHeader('Cache-Control', cacheHeaderForStatic(pathname))
          res.setHeader('ETag', etag)
          if (req.headers['if-none-match'] === etag) {
            res.writeHead(304)
            res.end()
            return
          }
          if (req.method === 'HEAD') {
            res.setHeader('Content-Length', String(st.size))
            res.end()
            return
          }
          createReadStream(candidate)
            .on('error', () => {
              if (!res.headersSent) res.writeHead(500)
              res.end()
            })
            .pipe(res)
          return
        }
      }
      if (extname(pathname)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('Not found')
        return
      }
    }

    // Dynamic SSR SEO + JSON-LD + boot data injection for SPA HTML routes (pre-gzipped & memoized per 3s snapshot)
    const snapshot = await getMemoizedSeoSnapshot()
    let pageEntry = ssrPageCache.get(pathname)
    if (!pageEntry) {
      const rendered = renderSeoDocument(indexTemplate, pathname, origin, snapshot)
      pageEntry = makeCachedTextEntry(rendered.statusCode, mime['.html'], 'no-cache', rendered.html)
      if (rendered.statusCode === 200 && ssrPageCache.size < 256) {
        ssrPageCache.set(pathname, pageEntry)
      } else if (rendered.statusCode === 404 && !ssrPageCache.has('__404__')) {
        ssrPageCache.set('__404__', pageEntry)
      }
    }
    res.setHeader(
      'Link',
      '</fonts/dm-sans-latin.woff2>; rel=preload; as=font; type=font/woff2; crossorigin'
    )
    return sendCachedEntry(req, res, pageEntry)
  } catch {
    res.writeHead(400)
    res.end('Bad request')
  }
})

server.requestTimeout = 90000
server.headersTimeout = 15000
server.listen(port, host, () => console.log(`巴小卡AI小店 server listening on http://${host}:${port}`))

function close() {
  server.close(() => {
    app.close()
    process.exit(0)
  })
  server.closeIdleConnections()
}
process.on('SIGINT', close)
process.on('SIGTERM', close)
