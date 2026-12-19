/**
 * v3 修复回归测试（质检必修项复验口径，报告第七章）
 *
 *   P0-1  回滚方向：建快照 → 写脏数据 → rollback → 脏数据消失且快照未被覆盖
 *         + 路径白名单（备份目录外拒绝）+ 快照合法性（非业务库拒绝）
 *   P1-1  CORS：白名单外来源不下发 ACAO，白名单内放行，无 Origin 不受影响
 *   P2-1  PATCH 推进 updatedAt
 *   P2-2  blob 引用软删 → 引用清零 → 物理回收；孤儿清扫（行 + 磁盘文件）
 *   P2-4  /health、admin/* 不外泄内部绝对路径
 */
import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import Database from 'better-sqlite3'
import type { FastifyInstance } from 'fastify'

// CORS 白名单必须在 buildApp 之前注入（origin 回调在装配时读取）
process.env.PROJECTOS_ALLOWED_ORIGINS = 'http://allowed.example.com'

const { buildApp } = await import('../src/app.js')
const { sweepOrphanBlobs } = await import('../src/routes/files.js')
const { db } = await import('../src/db/index.js')

const FILES_DIR = process.env.PROJECTOS_FILES_DIR ?? ''
const BACKUP_DIR = process.env.PROJECTOS_BACKUP_DIR ?? ''
const ALLOWED = 'http://allowed.example.com'

let app: FastifyInstance

beforeAll(async () => {
  app = await buildApp()
  await app.ready()
})
afterAll(async () => {
  await app.close()
})

const j = (r: { body: string }) => JSON.parse(r.body) as Record<string, never>
const shaOf = (p: string) => createHash('sha256').update(fs.readFileSync(p)).digest('hex')

/* --------------------------------- P0-1 --------------------------------- */
describe('P0-1 回滚方向修正', () => {
  it('建快照 → 写脏数据 → rollback → 脏数据消失、旧数据恢复、快照未被覆盖', async () => {
    // ① 快照前：库里有一条旧数据
    const oldName = 'P0-1-旧项目'
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/projects',
      payload: { id: 'P0-KEEP', name: oldName, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
    })
    expect(created.statusCode).toBe(201)

    // ② 建快照
    const snap = await app.inject({ method: 'POST', url: '/api/v1/migration/snapshot' })
    expect(snap.statusCode).toBe(201)
    const snapshot = j(snap).snapshot as string
    const shaBefore = shaOf(snapshot)

    // ③ 写脏数据：改旧记录 + 加新记录
    const dirty = await app.inject({ method: 'PATCH', url: '/api/v1/projects/P0-KEEP', payload: { name: 'P0-1-脏数据' } })
    expect(dirty.statusCode).toBe(200)
    const created2 = await app.inject({
      method: 'POST',
      url: '/api/v1/projects',
      payload: { id: 'P0-DIRTY', name: '脏增量', createdAt: '2026-02-01T00:00:00Z', updatedAt: '2026-02-01T00:00:00Z' },
    })
    expect(created2.statusCode).toBe(201)

    // ④ 回滚
    const rb = await app.inject({ method: 'POST', url: '/api/v1/migration/rollback', payload: { snapshot } })
    expect(rb.statusCode, `回滚响应：${rb.body}`).toBe(200)
    expect(j(rb).success).toBe(true)

    // ⑤ 断言：脏数据消失、旧数据恢复
    const dirtyGone = await app.inject({ method: 'GET', url: '/api/v1/projects/P0-DIRTY' })
    expect(dirtyGone.statusCode).toBe(404)
    const restored = await app.inject({ method: 'GET', url: '/api/v1/projects/P0-KEEP' })
    expect(restored.statusCode).toBe(200)
    expect(j(restored).name).toBe(oldName)

    // ⑥ 快照未被覆盖（修复前：backup 会把脏库写回快照，此断言必失败）
    expect(shaOf(snapshot)).toBe(shaBefore)
  })

  it('snapshot 指向备份目录外的路径被拒绝（防任意路径写原语）', async () => {
    const outside = path.join(os.tmpdir(), 'projectos-outside-test.db')
    const rb = await app.inject({ method: 'POST', url: '/api/v1/migration/rollback', payload: { snapshot: outside } })
    expect(rb.statusCode).toBe(400)
    expect(j(rb).error.code).toBe('SNAPSHOT_FORBIDDEN')
  })

  it('非业务库文件不能当快照回灌', async () => {
    const workspaceBackupDir = path.join(process.env.PROJECTOS_DATA_DIR ?? '', 'backups', 'legacy')
    fs.mkdirSync(workspaceBackupDir, { recursive: true })
    const bogus = path.join(workspaceBackupDir, 'zz-invalid-snapshot-test.db')
    const scratch = new Database(bogus)
    scratch.exec('CREATE TABLE foo (id TEXT)')
    scratch.close()
    const rb = await app.inject({ method: 'POST', url: '/api/v1/migration/rollback', payload: { snapshot: bogus } })
    expect(rb.statusCode).toBe(400)
    expect(j(rb).error.code).toBe('SNAPSHOT_INVALID')
    fs.rmSync(bogus, { force: true })
  })
})

/* --------------------------------- P1-1 --------------------------------- */
describe('P1-1 CORS 白名单收敛', () => {
  it('白名单外来源：不下发 Access-Control-Allow-Origin', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/v1/projects', headers: { origin: 'http://evil.example.com' } })
    expect(r.statusCode).toBe(200)
    expect(r.headers['access-control-allow-origin']).toBeUndefined()
  })

  it('白名单内来源：放行', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/v1/projects', headers: { origin: ALLOWED } })
    expect(r.statusCode).toBe(200)
    expect(r.headers['access-control-allow-origin']).toBe(ALLOWED)
  })

  it('无 Origin 的同源请求（nginx 反代场景）不受影响', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/v1/projects' })
    expect(r.statusCode).toBe(200)
  })

  it('带 Origin 的写请求预检不放行跨源来源', async () => {
    const r = await app.inject({
      method: 'OPTIONS',
      url: '/api/v1/projects',
      headers: { origin: 'http://evil.example.com', 'access-control-request-method': 'POST' },
    })
    expect(r.headers['access-control-allow-origin'] ?? '').not.toContain('evil')
  })
})

/* --------------------------------- P2-1 --------------------------------- */
describe('P2-1 PATCH 推进 updatedAt', () => {
  it('PATCH 后 updatedAt 晚于原值（不再保留客户端传的旧时间）', async () => {
    const t0 = '2026-01-01T00:00:00Z'
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/projects',
      payload: { id: 'P-TS', name: '时间戳', createdAt: t0, updatedAt: t0 },
    })
    expect(created.statusCode).toBe(201)
    await new Promise((r) => setTimeout(r, 20))

    const patched = await app.inject({ method: 'PATCH', url: '/api/v1/projects/P-TS', payload: { name: '改后' } })
    expect(patched.statusCode).toBe(200)
    expect(Date.parse(j(patched).updatedAt as string)).toBeGreaterThan(Date.parse(t0))
  })
})

/* --------------------------------- P2-2 --------------------------------- */
describe('P2-2 blob 孤儿回收', () => {
  function writeFile(rel: string): string {
    const p = path.join(FILES_DIR, rel)
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.writeFileSync(p, `content-${rel}`)
    return p
  }
  function insertBlob(id: string, filePath: string, deletedAt: string | null): void {
    // 直接 SQL 插入，绕开上传通道，聚焦删除/回收语义
    db.prepare(
      'INSERT INTO blobs (id, name, mime, size, sha256, path, createdAt, "deletedAt") VALUES (?, ?, ?, 9, NULL, ?, ?, ?)',
    ).run(id, `${id}.txt`, 'text/plain', filePath, new Date().toISOString(), deletedAt)
  }

  it('引用软删 → 引用清零 → 同端点物理回收', async () => {
    const file = writeFile('orphan-a.txt')
    // 共享测试库：同名固定 id 可能被别的用例留过，先清干净再插
    db.prepare('DELETE FROM photos WHERE id = ?').run('PH-1')
    db.prepare('DELETE FROM blobs WHERE id = ?').run('B-ORPHAN-A')
    insertBlob('B-ORPHAN-A', file, null)
    // photos 引用 B-ORPHAN-A
    db.prepare('INSERT INTO photos (id, "fileId", "createdAt", "updatedAt") VALUES (?, ?, ?, ?)').run('PH-1', 'B-ORPHAN-A', new Date().toISOString(), new Date().toISOString())

    // 第一次 DELETE：有引用 → 软删
    const soft = await app.inject({ method: 'DELETE', url: '/api/v1/blobs/B-ORPHAN-A' })
    expect(soft.statusCode).toBe(200)
    expect(j(soft).physical).toBe(false)
    expect(fs.existsSync(file)).toBe(true)

    // 引用清零（photo 删除）
    db.prepare('DELETE FROM photos WHERE id = ?').run('PH-1')

    // 第二次 DELETE：软删行不再被 404 掩盖，物理回收（修复点）
    const hard = await app.inject({ method: 'DELETE', url: '/api/v1/blobs/B-ORPHAN-A' })
    expect(hard.statusCode).toBe(200)
    expect(j(hard).physical).toBe(true)
    expect(fs.existsSync(file)).toBe(false)
  })

  it('sweepOrphanBlobs：清孤儿（行 + 文件），跳过仍有引用的软删行', async () => {
    const fOrphan = writeFile('orphan-b.txt')
    const fReferenced = writeFile('orphan-c.txt')
    const ts = new Date().toISOString()
    db.prepare('DELETE FROM photos WHERE id = ?').run('PH-2')
    db.prepare('DELETE FROM blobs WHERE id IN (?, ?)').run('B-SWEEP-ORPHAN', 'B-SWEEP-REF')
    insertBlob('B-SWEEP-ORPHAN', fOrphan, ts)
    insertBlob('B-SWEEP-REF', fReferenced, ts)
    db.prepare('INSERT INTO photos (id, "fileId", "createdAt", "updatedAt") VALUES (?, ?, ?, ?)').run('PH-2', 'B-SWEEP-REF', ts, ts)

    const context = (app as FastifyInstance & { workspaceStore: import('../src/db/workspaces.js').WorkspaceStore }).workspaceStore.resolve('legacy')
    const r = sweepOrphanBlobs(context)
    expect(r.swept).toBeGreaterThanOrEqual(1)
    expect(r.skipped).toBeGreaterThanOrEqual(1)
    expect(fs.existsSync(fOrphan)).toBe(false)
    expect(fs.existsSync(fReferenced)).toBe(true)

    // 清理：删掉 photo 后再扫，引用行也应回收
    db.prepare('DELETE FROM photos WHERE id = ?').run('PH-2')
    const r2 = sweepOrphanBlobs(context)
    expect(r2.swept).toBeGreaterThanOrEqual(1)
    expect(fs.existsSync(fReferenced)).toBe(false)
  })
})

/* --------------------------------- P2-4 --------------------------------- */
describe('P2-4 管理接口不泄露内部路径', () => {
  it('/health 只报存活与时间', async () => {
    const r = await app.inject({ method: 'GET', url: '/health' })
    expect(r.statusCode).toBe(200)
    const body = j(r)
    // 只允许存活/依赖状态类字段；任何路径、版本、主机名都不应外露
    // cache 只放命中计数与 TTL，属运维观测值，不含任何数据内容
    expect(Object.keys(body).sort()).toEqual(['cache', 'db', 'schema', 'status', 'time', 'uptime'])
    expect(Object.keys((body as { cache: Record<string, unknown> }).cache).sort()).toEqual(['hits', 'misses', 'size', 'ttlMs'])
    expect(JSON.stringify(body)).not.toMatch(/projectos\.db|\/var\/lib|127\.0\.0\.1|password/i)
  })

  it('admin/health 不含数据库文件路径 / 数据目录路径', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/v1/admin/health' })
    expect(r.statusCode).toBe(200)
    const text = r.body
    expect(text).not.toContain('/tmp/')
    // 只禁「绝对路径」：backup.file 允许是裸文件名（含 .db 后缀），但不能带目录
    expect(text).not.toMatch(/\/[^\s"]*\.db/)
    const body = j(r) as unknown as { database: Record<string, unknown>; backup: { file: string | null } }
    expect(body.database.file).toBeUndefined()
    if (body.backup.file) expect(body.backup.file).not.toContain('/')
  })

  it('admin/backup 响应只含文件名', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/v1/admin/backup' })
    expect(r.statusCode).toBe(201)
    const body = j(r) as unknown as { file: string }
    expect(body.file).not.toContain('/')
    expect(r.body).not.toContain('/tmp/')
  })

  it('admin/status 覆盖系统表（含 _idempotency）且无路径', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/v1/admin/status' })
    expect(r.statusCode).toBe(200)
    const body = j(r) as unknown as { data: { systemCounts: Record<string, number> } }
    expect(Object.keys(body.data.systemCounts)).toContain('_idempotency')
    expect(r.body).not.toContain('/tmp/')
  })
})
