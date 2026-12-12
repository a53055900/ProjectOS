#!/usr/bin/env node
/**
 * ProjectOS 启动入口（补丁层）
 *
 * 内核 dist/index.cjs 现在由 server/src 直接构建（2026-12-12 重建，参数见
 * server/package.json 的 build 脚本），与 git 源码一致，不再需要手工改 dist。
 * 构建参数里的 --external 必须保留：vue 等前端依赖被打进内核，若改成
 * --packages=external，启动会因找不到 vue 直接崩。
 *
 * 做法：读取 dist/index.cjs 源码，剥掉末尾的自执行 main()，把它当作模块加载，
 * 拿到官方的 buildApp 工厂和 sweepAllWorkspaceBlobs，然后在返回的 Fastify 实例上
 * 追加我们自己的钩子与路由。
 *
 * 好处：dist 一个字节都不改，出问题时把 systemd 的 ExecStart 改回 dist/index.cjs
 * 或换回 dist/index.cjs.bak-* 就完全恢复原状。
 *
 * 2026-12-12：补丁装载失败不再只留一行 error。
 *   - 每个补丁失败记录完整堆栈，并汇总成启动报告；
 *   - 装载后逐条核对「关键路由」是否真的存在（缺 settlements 表、重复路由顶掉补丁，
 *     都能在这里立刻暴露），缺失时打 fatal；
 *   - 暴露 GET /health/patches 供部署脚本与巡检读取，避免再次出现「页面静默失效、
 *     日志里只有一行 error」。
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')

const DIST = path.join(__dirname, 'dist', 'index.cjs')

/* 补丁顺序即装载顺序：后面的补丁可以覆盖前面的钩子，不要随意调整。 */
const PATCHES = [
  'patches/integrity',
  'patches/business',
  'patches/access',
  'patches/security',
  'patches/cost',
  'patches/activation',
  'patches/labor',
  'patches/pay-proof',
  'patches/audit-trail',
  'patches/profile',
]

/* 精确路由：少一条就有页面整块失效，启动时直接查路由表。
   注意 settlements 走的是通用资源路由 /api/v1/:resource，不能按具体路径查，
   它在 listen 之后用真实请求探测（404 = 注册表里没这张表）。 */
const CRITICAL_ROUTES = [
  ['GET', '/api/v1/auth/profile'],
  ['PATCH', '/api/v1/auth/profile'],
  ['POST', '/api/v1/auth/change-password'],
  ['GET', '/api/v1/auth/login-audit/mine'],
]

/* 运行期探测：只看状态码是 404 还是别的（401 说明路由在、只是要登录）。 */
const PROBE_PATHS = ['/api/v1/settlements', '/api/v1/costs', '/api/v1/contracts']

function loadCore() {
  let code = fs.readFileSync(DIST, 'utf8')

  // 剥掉自执行入口，改为导出工厂
  const marker = '\nmain().catch((err5) => {'
  const idx = code.lastIndexOf(marker)
  if (idx < 0) throw new Error('[boot] 无法定位 dist 入口 main()，版本可能已变，中止启动')
  code = code.slice(0, idx) + '\nmodule.exports = { buildApp, sweepAllWorkspaceBlobs };'

  const m = new Module(DIST, module)
  m.filename = DIST
  m.paths = Module._nodeModulePaths(path.dirname(DIST))
  m._compile(code, DIST)
  return m.exports
}

async function main() {
  const core = loadCore()
  const { buildApp, sweepAllWorkspaceBlobs } = core
  if (typeof buildApp !== 'function') throw new Error('[boot] dist 未导出 buildApp')

  const app = await buildApp({ logger: true })

  // 补丁装载（每个补丁独立，失败不影响启动，但必须留下可查的证据）
  const report = []
  for (const name of PATCHES) {
    try {
      const patch = require(path.join(__dirname, name + '.cjs'))
      if (typeof patch !== 'function') throw new Error('补丁未导出函数')
      await patch(app)
      report.push({ patch: name, ok: true })
      app.log.info({ patch: name }, '[boot] 补丁已装载')
    } catch (e) {
      report.push({ patch: name, ok: false, error: e && e.message ? e.message : String(e) })
      // 用 stack：一行 message 定位不到是哪条路由重复注册 / 哪个模块缺失
      app.log.error({ patch: name, err: (e && e.stack) || String(e) }, '[boot] 补丁装载失败（该补丁的路由全部缺失）')
    }
  }

  // 关键路由自检：补丁“装载成功”不等于路由真的在，注册表缺表也一样会 404
  const missing = []
  for (const [method, url] of CRITICAL_ROUTES) {
    let ok = false
    try {
      ok = app.hasRoute({ method, url })
    } catch (e) {
      ok = false
    }
    if (!ok) missing.push(`${method} ${url}`)
  }

  if (missing.length) {
    app.log.fatal({ missing }, '[boot] 关键路由缺失：对应页面会整块失效，请检查内核版本与补丁装载报告')
  }
  const failed = report.filter((r) => !r.ok)
  if (failed.length) {
    app.log.fatal({ failed }, `[boot] ${failed.length}/${report.length} 个补丁装载失败`)
  } else if (!missing.length) {
    app.log.info({ patches: report.length }, '[boot] 全部补丁装载完成，关键路由自检通过')
  }

  const health = { status: 'ok', boot: 'patched', patches: report, missingRoutes: missing, probes: [], time: '' }
  app.get('/health/patches', async () => health)

  // 严格模式（PROJECTOS_STRICT_BOOT=1）：宁可起不来，也不要带着残缺路由对外服务
  if (process.env.PROJECTOS_STRICT_BOOT === '1' && (missing.length || failed.length)) {
    app.log.fatal('[boot] 严格模式：补丁或关键路由不完整，拒绝启动')
    await app.close().catch(() => undefined)
    process.exit(1)
  }

  const PORT = parseInt(process.env.PROJECTOS_PORT ?? '18083', 10)
  const HOST = process.env.PROJECTOS_HOST ?? '127.0.0.1'
  const SWEEP_MS = Math.max(60000, parseInt(process.env.PROJECTOS_BLOB_SWEEP_MS ?? '3600000', 10) || 3600000)

  const runSweep = (tag) => {
    try {
      const r = sweepAllWorkspaceBlobs(app.workspaceStore)
      if (r.swept > 0) app.log.info({ swept: r.swept, skipped: r.skipped }, `orphan blob sweep (${tag})`)
    } catch (err) {
      app.log.warn({ err }, `orphan blob sweep failed (${tag})`)
    }
  }
  setTimeout(() => runSweep('startup'), 10000).unref()
  setInterval(() => runSweep('timer'), SWEEP_MS).unref()

  try {
    await app.listen({ port: PORT, host: HOST })
    app.log.info({ port: PORT, host: HOST, boot: 'patched' }, 'projectos server started')
  } catch (err) {
    app.log.error(err)
    process.exit(1)
  }

  /* 起来之后用真实请求核对通用资源路由：404 说明内核注册表里没有这张表，
     页面一进就会「页面渲染出错」，必须让它出现在日志和报告里。 */
  for (const p of PROBE_PATHS) {
    let status = 0
    let err = ''
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}${p}`, { method: 'GET' })
      status = res.status
    } catch (e) {
      err = e && e.message ? e.message : String(e)
    }
    const ok = status !== 404 && status !== 0
    health.probes.push({ path: p, status, ok, error: err || undefined })
    if (!ok) app.log.fatal({ path: p, status, error: err }, '[boot] 资源路由探测失败：该表可能不在内核注册表里')
  }
  health.time = new Date().toISOString()
  if (health.probes.some((x) => !x.ok)) health.status = 'degraded'
  if (missing.length || failed.length) health.status = 'degraded'

  try {
    const fs2 = require('node:fs')
    const path2 = require('node:path')
    const dataDir = process.env.PROJECTOS_DATA_DIR || '/var/lib/projectos'
    fs2.writeFileSync(path2.join(dataDir, 'boot-report.json'), JSON.stringify(health, null, 2))
  } catch (e) {
    app.log.warn({ err: e.message }, '[boot] 启动报告落盘失败')
  }
  if (health.status === 'degraded') {
    app.log.fatal({ health }, '[boot] 启动自检未通过：详见 /var/lib/projectos/boot-report.json')
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})