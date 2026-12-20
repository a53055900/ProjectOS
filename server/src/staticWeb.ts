/**
 * 内置静态站点托管（Windows 一体化部署用）
 *
 * 为什么需要：Linux 生产是 nginx 托管前端 dist 并反代 /api。
 * Windows 服务器上不装 nginx，就得多一个进程和一份配置——与其引入 nginx，
 * 不如让 API 进程顺手把前端发了：一个进程、一个端口、一个服务，故障面最小。
 *
 * 开关：只有设置了 PROJECTOS_WEB_DIR 才挂载，Linux 生产不设 → 行为完全不变。
 *
 * 细节：
 *  - 未匹配的路径走 notFoundHandler，只在「不是 /api、不是 /health」时才当静态请求；
 *  - 有扩展名却找不到 → 真 404（避免把 js/图片请求回成 index.html 造成诡异的 MIME 报错）；
 *  - 没扩展名 → 回 index.html（Vue Router 的 history 模式回退）；
 *  - /assets/ 长缓存（文件名带 hash），index.html 不缓存（发版立即生效）；
 *  - 文本资源按需 gzip，压缩结果按“路径+修改时间”缓存，只压一次。
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import type { FastifyInstance } from 'fastify'

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf',
}

/** 值得压缩的类型（图片/字体本身已压缩，再 gzip 只是浪费 CPU） */
const COMPRESSIBLE = /^(text\/|application\/(json|manifest\+json|javascript)|image\/svg\+xml)/

const gzipCache = new Map<string, { mtimeMs: number; body: Buffer }>()
const GZIP_CACHE_MAX = 200

function gzip(buf: Buffer, key: string, mtimeMs: number): Buffer {
  const hit = gzipCache.get(key)
  if (hit && hit.mtimeMs === mtimeMs) return hit.body
  const body = zlib.gzipSync(buf, { level: 6 })
  if (gzipCache.size >= GZIP_CACHE_MAX) gzipCache.clear()
  gzipCache.set(key, { mtimeMs, body })
  return body
}

/**
 * 构造「未匹配路径」的处理函数：页面回退 / 静态资源 / 接口 404 都在这一个函数里分流。
 *
 * 不用 registerStaticWeb 单独 setNotFoundHandler —— Fastify 每个前缀只允许设一次，
 * 直接调用会抛 "Not found handler already set"。所以由 app.ts 统一 set 一次，内部委托到这里。
 * 返回 null 表示目录里没有 index.html（打包错了），调用方保留原来的 JSON 404。
 */
export function createStaticHandler(app: FastifyInstance, webRoot: string): ((req: import('fastify').FastifyRequest, rep: import('fastify').FastifyReply) => unknown) | null {
  const root = path.resolve(webRoot)
  const indexFile = path.join(root, 'index.html')
  if (!fs.existsSync(indexFile)) {
    app.log.warn({ webRoot: root }, 'PROJECTOS_WEB_DIR 下没有 index.html，跳过静态托管')
    return null
  }

  const serveIndex = (req: { headers: Record<string, unknown> }, rep: import('fastify').FastifyReply) => {
    const html = fs.readFileSync(indexFile)
    const accepts = String(req.headers['accept-encoding'] ?? '')
    rep.header('Cache-Control', 'no-cache')
    rep.type('text/html; charset=utf-8')
    if (/\bgzip\b/.test(accepts)) {
      rep.header('Content-Encoding', 'gzip')
      return rep.send(gzip(html, indexFile, fs.statSync(indexFile).mtimeMs))
    }
    return rep.send(html)
  }

  const handler = (req: import('fastify').FastifyRequest, rep: import('fastify').FastifyReply) => {
    const url = (req.url || '/').split('?')[0] ?? '/'

    // 接口与探针维持原来的 JSON 404，绝不能被前端页面顶掉
    if (url.startsWith('/api/') || url === '/health' || url.startsWith('/health/')) {
      return rep.status(404).send({
        error: { code: 'NOT_FOUND', message: `无此接口：${req.method} ${req.url}`, requestId: req.id },
      })
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return rep.status(404).send({
        error: { code: 'NOT_FOUND', message: `无此接口：${req.method} ${req.url}`, requestId: req.id },
      })
    }

    let decoded = '/'
    try {
      decoded = decodeURIComponent(url)
    } catch {
      return rep.status(400).send({ error: { code: 'BAD_PATH', message: '路径编码不合法', requestId: req.id } })
    }
    // 目录穿越防护：先按段拦 ..，再规范化后确认仍在 root 之内（双保险）
    if (decoded.split('/').includes('..')) {
      return rep.status(403).send({ error: { code: 'FORBIDDEN', message: '禁止访问', requestId: req.id } })
    }
    const target = path.resolve(root, '.' + path.posix.normalize(decoded))
    if (target !== root && !target.startsWith(root + path.sep)) {
      return rep.status(403).send({ error: { code: 'FORBIDDEN', message: '禁止访问', requestId: req.id } })
    }

    let stat: fs.Stats | null = null
    try {
      stat = fs.statSync(target)
    } catch {
      stat = null
    }

    // 目录 → 该目录的 index.html
    if (stat?.isDirectory()) {
      const sub = path.join(target, 'index.html')
      if (fs.existsSync(sub)) return serveIndex(req, rep)
      return rep.status(404).send({ error: { code: 'NOT_FOUND', message: '无此文件', requestId: req.id } })
    }

    if (!stat?.isFile()) {
      const ext = path.extname(target).toLowerCase()
      // 带扩展名的资源找不到就真 404；页面路由回退到 index.html
      if (ext && ext !== '.html') {
        return rep.status(404).send({ error: { code: 'NOT_FOUND', message: `无此文件：${url}`, requestId: req.id } })
      }
      return serveIndex(req, rep)
    }

    const ext = path.extname(target).toLowerCase()
    const type = MIME[ext] ?? 'application/octet-stream'
    const isHashed = url.startsWith('/assets/')
    rep.header('Cache-Control', isHashed ? 'public, max-age=31536000, immutable' : 'no-cache')
    rep.type(type)

    const body = fs.readFileSync(target)
    const accepts = String(req.headers['accept-encoding'] ?? '')
    if (COMPRESSIBLE.test(type) && body.length > 1024 && /\bgzip\b/.test(accepts)) {
      rep.header('Content-Encoding', 'gzip')
      return rep.send(gzip(body, target, stat.mtimeMs))
    }
    return rep.send(body)
  }

  app.log.info({ webRoot: root }, '内置静态站点已启用')
  return handler
}