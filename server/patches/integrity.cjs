'use strict'
/**
 * 补丁：数据完整性
 *
 * 1. 级联软删 —— 删除项目时，把挂在它下面的业务数据一并标记 deletedAt
 * 2. 上传内容校验 —— 校验落盘文件的实际大小与 sha256，对不上直接拒收并清掉
 *
 * 全部挂在 Fastify 钩子上，不改 dist 一行代码。任意一项失败只记日志，不影响请求本身。
 */

const CASCADE_EXCLUDE = new Set([
  'auditLogs', // 审计日志必须保留
  'blobs', // 文件本体交给 orphan sweep 处理
  'projects', // 主体由原路由处理
  'settings', // 全局配置
  'employees',
  'customers',
  'contacts',
  'suppliers',
  'templates',
  'tools',
  'permissions',
])

function isTableExists(db, name) {
  try {
    return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name)
  } catch {
    return false
  }
}

function columnsOf(db, table) {
  try {
    return db.prepare(`PRAGMA table_info('${table}')`).all().map((c) => c.name)
  } catch {
    return []
  }
}

function cascadeSoftDelete(app, db, projectId) {
  const now = new Date().toISOString()
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    .all()
    .map((r) => r.name)
    .filter((t) => !t.startsWith('_') && !CASCADE_EXCLUDE.has(t))

  const touched = {}
  let total = 0
  for (const table of tables) {
    const cols = columnsOf(db, table)
    if (!cols.includes('projectId') || !cols.includes('deletedAt')) continue
    try {
      const hasUpdatedAt = cols.includes('updatedAt')
      const sql = hasUpdatedAt
        ? `UPDATE "${table}" SET "deletedAt"=?, "updatedAt"=? WHERE "projectId"=? AND "deletedAt" IS NULL`
        : `UPDATE "${table}" SET "deletedAt"=? WHERE "projectId"=? AND "deletedAt" IS NULL`
      const r = hasUpdatedAt
        ? db.prepare(sql).run(now, now, projectId)
        : db.prepare(sql).run(now, projectId)
      if (r.changes > 0) {
        touched[table] = r.changes
        total += r.changes
      }
    } catch (e) {
      app.log.warn({ table, err: e.message }, '[integrity] 级联软删单项失败')
    }
  }
  return { total, touched }
}

module.exports = async function integrity(app) {
  // ---------- 1. 项目删除级联软删 ----------
  app.addHook('preHandler', async (request, reply) => {
    if (request.method !== 'DELETE') return
    const pathname = request.url.split('?')[0]
    const m = /^\/api\/v1\/projects\/([^/]+)$/.exec(pathname)
    if (!m) return

    const projectId = decodeURIComponent(m[1])
    const db = request.workspace && request.workspace.db
    if (!db || !isTableExists(db, 'projects')) return

    // 项目必须存在且未被删过，否则不做无谓操作
    const row = db.prepare('SELECT id, "deletedAt" FROM projects WHERE id=?').get(projectId)
    if (!row || row.deletedAt) return

    try {
      const r = cascadeSoftDelete(app, db, projectId)
      if (r.total > 0) {
        app.log.info({ projectId, total: r.total, touched: r.touched }, '[integrity] 项目删除已级联软删')
      }
    } catch (e) {
      app.log.error({ projectId, err: e.message }, '[integrity] 级联软删失败')
    }
  })

  // ---------- 2. 上传内容校验 ----------
  app.addHook('onResponse', async (request, reply) => {
    if (request.method !== 'POST') return
    if (!/^\/api\/v1\/blobs\/upload\/?$/.test(request.url.split('?')[0])) return
    if (reply.statusCode !== 201 && reply.statusCode !== 200) return

    const db = request.workspace && request.workspace.db
    if (!db) return

    try {
      // 拿到本次新插入的 blob：取最近一条
      const blob = db
        .prepare(
          'SELECT id, name, size, sha256, path FROM blobs WHERE "deletedAt" IS NULL ORDER BY rowid DESC LIMIT 1',
        )
        .get()
      if (!blob || !blob.path) return

      const fs = require('node:fs')
      const crypto = require('node:crypto')
      if (!fs.existsSync(blob.path)) {
        app.log.warn({ blobId: blob.id }, '[integrity] 上传文件落盘缺失')
        return
      }
      const st = fs.statSync(blob.path)
      let bad = null
      if (blob.size && st.size !== blob.size) bad = `大小不符 声明${blob.size} 实际${st.size}`
      if (!bad && blob.sha256) {
        const h = crypto.createHash('sha256').update(fs.readFileSync(blob.path)).digest('hex')
        if (h !== blob.sha256) bad = `sha256 不符`
      }
      if (bad) {
        const now = new Date().toISOString()
        db.prepare('UPDATE blobs SET "deletedAt"=?, "updatedAt"=? WHERE id=?').run(now, now, blob.id)
        try {
          fs.rmSync(blob.path, { force: true })
        } catch {}
        app.log.error({ blobId: blob.id, reason: bad }, '[integrity] 上传校验失败，已回滚该文件')
      }
    } catch (e) {
      app.log.warn({ err: e.message }, '[integrity] 上传校验异常')
    }
  })

  app.log.info('[integrity] 数据完整性补丁已装载（级联软删 / 上传校验）')
}