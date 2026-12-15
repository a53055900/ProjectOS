#!/usr/bin/env node
// 工程项目中台 · 零依赖本地静态服务器
// 仅使用 Node 内置模块，无需 npm install。
// 用法: node serve.mjs [dist目录] [端口] [--open]
//   node serve.mjs                 -> 服务 ./dist，端口 4173
//   node serve.mjs ./dist 8080     -> 服务 ./dist，端口 8080
//   node serve.mjs --open          -> 服务后自动打开默认浏览器

import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'

const __dirname = fileURLToPath(new URL('.', import.meta.url))

// ---- 解析参数 ----
let distArg = null
let portArg = null
let openFlag = false
for (const a of process.argv.slice(2)) {
  if (a === '--open') openFlag = true
  else if (/^\d+$/.test(a)) portArg = Number(a)
  else distArg = a
}

const ROOT = resolve(distArg || join(__dirname, '..', 'dist'))
const PORT = Number(portArg || process.env.PORT || 4173)
const HOST = '127.0.0.1'

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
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
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
}

async function tryRead(p) {
  try {
    const s = await stat(p)
    if (s.isDirectory()) return readFile(join(p, 'index.html'))
    return readFile(p)
  } catch {
    return null
  }
}

const server = createServer(async (req, res) => {
  try {
    let urlPath = decodeURIComponent((req.url || '/').split('?')[0])
    if (urlPath === '/' || urlPath === '') urlPath = '/index.html'
    const filePath = normalize(join(ROOT, urlPath))
    // 防目录穿越
    if (filePath !== ROOT && !filePath.startsWith(ROOT + sep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('403 Forbidden')
      return
    }
    let data = await tryRead(filePath)
    // SPA 回退：未知路径返回 index.html（本项目用 hash 路由，正常只会请求 /）
    if (!data) data = await tryRead(join(ROOT, 'index.html'))
    if (!data) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('404 Not Found')
      return
    }
    const ext = extPath(filePath)
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    })
    res.end(data)
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('500 Server Error')
  }
})

function extPath(p) {
  return extname(p).toLowerCase()
}

server.listen(PORT, HOST, () => {
  const url = `http://${HOST}:${PORT}/`
  console.log(`\n  工程项目中台 已启动`)
  console.log(`  ➜  本地地址: ${url}`)
  console.log(`  ➜  数据存放: 浏览器本地 (IndexedDB)，完全离线\n`)
  if (openFlag) openBrowser(url)
})

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`端口 ${PORT} 已被占用，请换一个端口：node serve.mjs ${ROOT} ${PORT + 1}`)
  } else {
    console.error('服务器启动失败:', e.message)
  }
  process.exit(1)
})

function openBrowser(url) {
  const platform = process.platform
  let cmd
  if (platform === 'darwin') cmd = ['open', [url]]
  else if (platform === 'win32') cmd = ['cmd', ['/c', 'start', '', url]]
  else cmd = ['xdg-open', [url]]
  try {
    spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true }).unref()
  } catch {
    /* 忽略：用户可手动复制地址打开 */
  }
}
