/**
 * Fastify 应用装配（架构设计 3.4 / 第 4 章）
 *
 * 与 index.ts 分离，使接口测试可以用 app.inject() 在进程内跑完整的路由与
 * 中间件链路，无需绑定端口——既避免 CI 里抢端口，也让测试覆盖真实行为。
 */
import Fastify, { type FastifyInstance } from 'fastify'
import Database from 'better-sqlite3'
import cors from '@fastify/cors'
import multipart from '@fastify/multipart'
import { registerAdminRoutes } from './routes/admin.js'
import { registerAggregateRoutes } from './routes/aggregate.js'
import { registerFileRoutes } from './routes/files.js'
import { registerMigrationRoutes } from './routes/migration.js'
import { registerResourceRoutes } from './routes/resources.js'
import { registerDeliveryRoutes } from './routes/delivery.js'
import { registerStockRoutes } from './routes/stock.js'
import { registerOpsRoutes } from './routes/ops.js'
import { registerAuthRoutes } from './routes/auth.js'
import { AuthStore } from './auth/store.js'
import { installAuthHook, installWorkspaceHook, installImmutableHook } from './auth/http.js'
import { installListCache } from './http/listCacheHook.js'
import { WorkspaceStore } from './db/workspaces.js'
import { registerWorkspaceRoutes } from './routes/workspaces.js'
import path from 'node:path'
import fs from 'node:fs'
import { dataDir } from './paths.js'
import { createStaticHandler } from './staticWeb.js'

export async function buildApp(opts: { logger?: boolean } = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger
      ? {
          serializers: {
            req: (request: { method: string; url: string; id: string }) => ({
              method: request.method, url: request.url, requestId: request.id,
            }),
          },
        }
      : false,
  })

  // CORS 收敛（P1-1 修复）：旧配置 origin: true 会回显任意来源，用户浏览器打开的
  // 任何网页都能跨源读写全部业务数据。现默认对跨源请求一律不下发 CORS 头
  // （浏览器侧读取被拦截）；应用自身经 nginx 同源反代访问 /api/v1/，不受影响。
  // 如确需放行额外来源（例如单独的前端静态服务），通过环境变量
  // PROJECTOS_ALLOWED_ORIGINS 传逗号分隔的白名单，如:
  //   PROJECTOS_ALLOWED_ORIGINS=http://192.168.1.10:18082,https://pm.example.com
  const allowedOrigins = (process.env.PROJECTOS_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean)
  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin) return cb(null, false)
      cb(null, allowedOrigins.includes(origin.replace(/\/+$/, '')))
    },
  })
  await app.register(multipart, { limits: { fileSize: 50 * 1024 * 1024 } })

  const dataRoot = dataDir()
  fs.mkdirSync(dataRoot, { recursive: true, mode: 0o750 })
  const authDb = new Database(path.join(dataRoot, 'auth.db'))
  const authStore = new AuthStore(authDb)
  const workspaceStore = new WorkspaceStore(dataRoot)
  const legacyDb = process.env.PROJECTOS_DB_PATH ?? path.join(dataRoot, 'projectos.db')
  const legacyFiles = process.env.PROJECTOS_FILES_DIR ?? path.join(dataRoot, 'uploads')
  if (fs.existsSync(legacyDb)) {
    fs.mkdirSync(legacyFiles, { recursive: true, mode: 0o750 })
    workspaceStore.adoptLegacy(legacyDb, legacyFiles)
  }
  // 手机浏览器（夸克 / UC 内核）偶发「Content-Type: json + 空 body」的 PATCH，
  // Fastify 默认回 400 FST_ERR_CTP_EMPTY_JSON_BODY，会把整条初始化流程打断。
  // 这里把空 body 视为 {}，让这类请求变成「无字段更新」而不是错误。
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    const text = typeof body === 'string' ? body.trim() : ''
    if (!text) return done(null, {})
    try {
      done(null, JSON.parse(text))
    } catch {
      // 客户端提交了坏 JSON 是「请求写错了」，不是服务端故障：
      // 显式给 400，避免落进全局 500 处理把客户端错误报成系统故障（V3 实测项）
      const e = Object.assign(new Error('请求体不是合法 JSON'), { statusCode: 400, code: 'INVALID_JSON' })
      done(e as Error, undefined)
    }
  })

  app.decorate('workspaceStore', workspaceStore)
  /**
   * 首次部署自动建一个工作区（仅在显式开启时生效）
   *
   * 全新数据目录里一个工作区都没有时，登录后会停在「选择工作区」页面，
   * 对「双击安装就该能用」的一体化部署来说等于装完了不能用。
   * 安装脚本会带 PROJECTOS_AUTO_WORKSPACE=1；Linux 既有环境不设这个变量，行为不变。
   */
  if (process.env.PROJECTOS_AUTO_WORKSPACE === '1') {
    try {
      if (workspaceStore.list().length === 0) {
        const name = (process.env.PROJECTOS_AUTO_WORKSPACE_NAME ?? '默认工作区').slice(0, 80)
        const ctx = workspaceStore.create(name)
        app.log.info({ workspaceId: ctx.id, name }, '已创建默认工作区')
      }
    } catch (e) {
      app.log.warn({ err: e }, '自动创建默认工作区失败，可登录后手工新建')
    }
  }
  installWorkspaceHook(app, workspaceStore)
  // 工作区钩子先解析已登录请求；匿名业务请求不提前报工作区错误，
  // 交给认证钩子统一返回 401。
  installAuthHook(app, authStore)
  // 审计日志只追加：独立钩子，不受测试后门影响
  installImmutableHook(app)
  // 全局写操作审计由 patches/audit-trail.cjs 承担（在 boot 层挂 onResponse，
  // 覆盖全部模块，含以后新增的表）。这里不再重复注册，否则每条操作记两遍。
  // GET 列表短缓存必须挂在鉴权之后：未登录请求不能进缓存，key 也依赖 session/workspace
  const listCache = installListCache(app)
  app.decorate('listCache', listCache)
  await registerAuthRoutes(app, authStore)
  await registerWorkspaceRoutes(app, workspaceStore)
  app.addHook('onClose', async () => {
    workspaceStore.close()
    authDb.close()
  })

  // 存活探针（不带版本前缀，便于反向代理 / LB 使用）
  // 加一次真实读库：只回 {status:ok} 而数据库已损坏的「假存活」会骗过监控
  app.get('/health', async () => {
    let dbOk = true
    let schema = 0
    try {
      const probe = (app as FastifyInstance & { workspaceStore?: WorkspaceStore }).workspaceStore
      const db = probe?.defaultDb?.()
      if (db) {
        schema = Number((db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined)?.user_version ?? 0)
        db.prepare('SELECT 1').get()
      }
    } catch {
      dbOk = false
    }
    return {
      status: dbOk ? 'ok' : 'degraded',
      db: dbOk ? 'up' : 'down',
      schema,
      uptime: Math.round(process.uptime()),
      cache: listCache.stats(),
      time: new Date().toISOString(),
    }
  })

  // 注册顺序：先静态路径的专用路由，再挂 /:resource 通配，避免通配抢占
  await registerAdminRoutes(app)
  await registerAggregateRoutes(app)
  await registerFileRoutes(app)
  await registerMigrationRoutes(app)
  await registerOpsRoutes(app)
  registerStockRoutes(app)
  registerDeliveryRoutes(app)
  await registerResourceRoutes(app)

  /**
   * 一体化部署（Windows 单进程方案）：设置了 PROJECTOS_WEB_DIR 才托管前端 dist。
   *
   * 注意 Fastify 每个前缀只能设一次 setNotFoundHandler，所以这里只设一次，
   * 有前端目录就委托给静态处理器，没有就保持原来的 JSON 404。
   * Linux 生产不设这个环境变量，行为与升级前完全一致。
   */
  const webDir = process.env.PROJECTOS_WEB_DIR
  const staticHandler = webDir ? createStaticHandler(app, webDir) : null
  app.setNotFoundHandler((req, rep) => {
    if (staticHandler) return staticHandler(req, rep)
    rep.status(404).send({
      error: { code: 'NOT_FOUND', message: `无此接口：${req.method} ${req.url}`, requestId: req.id },
    })
  })

  app.setErrorHandler((error: unknown, req, rep) => {
    const code = (error as { code?: string }).code
    const status = (error as { statusCode?: number }).statusCode ?? 500
    if (code === 'SQLITE_BUSY') {
      rep.header('Retry-After', '1')
      return rep.status(503).send({
        error: { code: 'DB_BUSY', message: '数据库锁竞争，请稍后重试', requestId: req.id },
      })
    }
    rep.status(status).send({
      error: {
        code: status >= 500 ? 'INTERNAL' : (code ?? 'VALIDATION_FAILED'),
        message: error instanceof Error ? error.message : String(error),
        requestId: req.id,
      },
    })
  })

  return app
}
