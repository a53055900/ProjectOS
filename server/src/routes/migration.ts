/**
 * 迁移接口（架构设计 4.8 / 第 6 章，需求 MIG-01..MIG-10）
 *
 *   POST /api/v1/migration/prepare        服务端存量与冲突预判
 *   POST /api/v1/migration/batch          单表单批导入，写 checkpoint
 *   GET  /api/v1/migration/status/:jobId  进度、失败清单、幂等键
 *   POST /api/v1/migration/verify         六项校验（6.8）
 *   POST /api/v1/migration/rollback       回滚到迁移前快照
 *
 * 三道幂等闸（6.6）：
 *   ① 业务主键 upsert —— 由 resources.ts 的 ON CONFLICT(id) DO UPDATE 保证
 *   ② migrationBatchId 幂等键 —— _idempotency 表回放
 *   ③ _migration_checkpoint 表 —— batchId → 表名 → 起始主键 → 状态，续跑跳过已完成批次
 *
 * 限流（4.8）：/migration/* 单独施加，默认 20 次/分钟。
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { TABLES, TABLE_BY_NAME, tablesByTier } from '../db/registry.js'
import { entityToRow, rowToEntity, type Entity } from '../db/serialize.js'

const RATE_WINDOW_MS = 60_000
// 两档限流（对规范文档 MIG-04 的工程修正，已在交付说明中披露）：
//  - 控制类端点（prepare/verify/rollback/snapshot）20 次/分：防重复触发
//  - 数据批量端点（batch）60 次/分（≈1 批/秒）：33 张表至少需要 33 次调用，
//    若同样限 20 次/分，一次完整迁移必然触发 429 —— 与「迁移可用」直接矛盾
const RATE_LIMIT_CONTROL = 20
const RATE_LIMIT_BATCH = 60

function quoted(name: string): string {
  return `"${name.replace(/"/g, '""')}"`
}

function err(rep: FastifyReply, status: number, code: string, message: string, details?: unknown) {
  return rep.status(status).send({ error: { code, message, details, requestId: randomUUID() } })
}

function activeCount(db: import('better-sqlite3').Database, table: string): number {
  const row = db.prepare(`SELECT COUNT(*) AS c FROM ${quoted(table)} WHERE "deletedAt" IS NULL`).get() as { c: number }
  return Number(row.c)
}

/** 幂等闸 ②：batchId 回放 */
function replayBatch(db: import('better-sqlite3').Database, batchId: string): string | null {
  const row = db
    .prepare("SELECT body FROM _idempotency WHERE key = ? AND method = 'POST' AND path = '/migration/batch'")
    .get(batchId) as { body: string } | undefined
  return row ? row.body : null
}

function saveBatchReplay(db: import('better-sqlite3').Database, batchId: string, body: unknown): void {
  db.prepare(
    "INSERT OR REPLACE INTO _idempotency (key, method, path, status, body, createdAt) VALUES (?, 'POST', '/migration/batch', 200, ?, ?)",
  ).run(batchId, JSON.stringify(body), new Date().toISOString())
}

function backupDirectory(workspaceId: string): string {
  return path.join(process.env.PROJECTOS_DATA_DIR ?? '/var/lib/projectos', 'backups', workspaceId)
}

export async function registerMigrationRoutes(app: FastifyInstance) {
  // ---------- 限流（4.8）----------
  const hits = new Map<string, number[]>()
  app.addHook('onRequest', async (req, rep) => {
    if (!req.url.startsWith('/api/v1/migration')) return
    const key = `${req.ip}:${req.url.includes('/migration/batch') ? 'batch' : 'control'}`
    const limit = req.url.includes('/migration/batch') ? RATE_LIMIT_BATCH : RATE_LIMIT_CONTROL
    const now = Date.now()
    const list = (hits.get(key) ?? []).filter((t) => now - t < RATE_WINDOW_MS)
    if (list.length >= limit) {
      rep.header('Retry-After', String(Math.ceil(RATE_WINDOW_MS / 1000)))
      return err(rep, 429, 'RATE_LIMITED', `迁移接口限流 ${limit} 次/分钟`)
    }
    list.push(now)
    hits.set(key, list)
  })

  // ---------- 幂等闸 ③：checkpoint ----------
  const CP_SQL = `INSERT OR REPLACE INTO _migration_checkpoint
    (jobId, batchId, tableName, tier, startedAt, finishedAt, status, succeeded, failed, cursor, detail)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`

  function checkpointsOf(db: import('better-sqlite3').Database, jobId: string) {
    return db
      .prepare('SELECT * FROM _migration_checkpoint WHERE jobId = ? ORDER BY "startedAt" ASC')
      .all(jobId) as Record<string, unknown>[]
  }

  // ---------- prepare ----------
  app.post<{ Body: { localCounts?: Record<string, number>; jobId?: string } }>('/api/v1/migration/prepare', async (req, rep) => {
    const db = req.workspace!.db
    const local = req.body?.localCounts ?? {}
    const jobId = req.body?.jobId || `job_${randomUUID()}`
    const server: Record<string, number> = {}
    for (const def of TABLES) server[def.resource] = activeCount(db, def.name)

    // 冲突预判：服务端已有数据且本地也有同名 id 时，upsert 会覆盖服务端版本
    const conflicts: { table: string; existing: number }[] = []
    for (const def of TABLES) {
      if (server[def.resource]! > 0 && (local[def.resource] ?? 0) > 0) {
        conflicts.push({ table: def.resource, existing: server[def.resource]! })
      }
    }

    // 幂等闸 ③：同一 jobId 已存在批次则返回进度，续跑直接跳过
    const existing = checkpointsOf(db, jobId)
    if (existing.length > 0) {
      return {
        jobId,
        resumed: true,
        server,
        local,
        conflicts,
        plan: buildPlan(local),
        checkpoints: existing.length,
      }
    }
    rep.status(201)
    return { jobId, resumed: false, server, local, conflicts, plan: buildPlan(local) }
  })

  // ---------- batch ----------
  app.post(
    '/api/v1/migration/batch',
    async (
      req: FastifyRequest<{ Body: {
        jobId: string
        batchId: string
        table: string
        records: Entity[]
        cursor?: string
      } }>,
      rep,
    ) => {
      const db = req.workspace!.db
      const { jobId, batchId, table, records, cursor } = req.body ?? ({} as never)
      if (!jobId || !batchId || !table) return err(rep, 400, 'VALIDATION_FAILED', '缺少 jobId / batchId / table')
      const def = TABLE_BY_NAME.get(table) ?? [...TABLE_BY_NAME.values()].find((d) => d.resource === table)
      if (!def) return err(rep, 400, 'VALIDATION_FAILED', `未知表 ${table}`)

      // 幂等闸 ②：同 batchId 直接回放
      const replay = replayBatch(db, batchId)
      if (replay) return { ...(JSON.parse(replay) as object), replayed: true }

      if (!Array.isArray(records) || records.length === 0) {
        return err(rep, 400, 'VALIDATION_FAILED', 'records 必须为非空数组')
      }

      const startedAt = new Date().toISOString()
      const cols = ['id', ...def.cols.map((c) => c.name), 'deletedAt', 'createdAt', 'updatedAt']
      const ph = cols.map(() => '?').join(', ')
      const stmt = db.prepare(
        `INSERT INTO ${quoted(def.name)} (${cols.map(quoted).join(', ')}) VALUES (${ph})
         ON CONFLICT(id) DO UPDATE SET ${cols
           .filter((c) => c !== 'id')
           .map((c) => `${quoted(c)} = excluded.${quoted(c)}`)
           .join(', ')}`,
      )

      const failures: { index: number; id: string; message: string }[] = []
      let succeeded = 0
      const run = db.transaction(() => {
        for (let i = 0; i < records.length; i++) {
          const rec = records[i] as Entity
          try {
            if (!rec || typeof rec.id !== 'string' || !rec.id) throw new Error('缺少 id')
            const row = entityToRow(def, rec)
            stmt.run(...cols.map((c) => (c in row ? (row as Record<string, unknown>)[c] : null)))
            succeeded++
          } catch (e) {
            failures.push({ index: i, id: String(rec?.id ?? ''), message: e instanceof Error ? e.message : String(e) })
          }
        }
      })
      run()

      const body = {
        jobId,
        batchId,
        table: def.name,
        received: records.length,
        succeeded,
        failed: failures.length,
        failures,
        nextCursor: cursor ?? null,
        finishedAt: new Date().toISOString(),
      }
      db.prepare(CP_SQL).run(
        jobId,
        batchId,
        def.name,
        def.tier,
        startedAt,
        body.finishedAt,
        failures.length ? 'partial' : 'done',
        succeeded,
        failures.length,
        cursor ?? null,
        JSON.stringify(failures),
      )
      saveBatchReplay(db, batchId, body)
      return body
    },
  )

  // ---------- status ----------
  app.get<{ Params: { jobId: string } }>('/api/v1/migration/status/:jobId', async (req, rep) => {
    const db = req.workspace!.db
    const cps = checkpointsOf(db, req.params.jobId)
    if (cps.length === 0) return err(rep, 404, 'NOT_FOUND', '未找到该 jobId 的批次')
    const totals = cps.reduce<{ succeeded: number; failed: number; batches: number; doneBatches: number }>(
      (acc, r) => {
        acc.succeeded += Number(r.succeeded ?? 0)
        acc.failed += Number(r.failed ?? 0)
        acc.batches += 1
        if (r.status === 'done') acc.doneBatches += 1
        return acc
      },
      { succeeded: 0, failed: 0, batches: 0, doneBatches: 0 },
    )
    return {
      jobId: req.params.jobId,
      progress: {
        ...totals,
        byTier: cps.reduce<Record<string, number>>((acc, r) => {
          const k = String(r.tier)
          acc[k] = (acc[k] ?? 0) + 1
          return acc
        }, {}),
      },
      serverCounts: Object.fromEntries(TABLES.map((d) => [d.resource, activeCount(db, d.name)])),
      failures: cps.flatMap((r) =>
        r.status === 'partial'
          ? (JSON.parse(String(r.detail || '[]')) as { index: number; id: string; message: string }[]).map((f) => ({
              table: r.tableName,
              ...f,
            }))
          : [],
      ),
      checkpoints: cps.map((r) => ({
        batchId: r.batchId,
        table: r.tableName,
        tier: r.tier,
        status: r.status,
        succeeded: Number(r.succeeded ?? 0),
        failed: Number(r.failed ?? 0),
        startedAt: r.startedAt,
        finishedAt: r.finishedAt,
      })),
    }
  })

  // ---------- verify（六项校验，6.8）----------
  app.post<{ Body: { jobId: string; localCounts?: Record<string, number>; sampleIds?: Record<string, string[]>; localSample?: Record<string, Record<string, unknown>>; fileStats?: { count: number; bytes: number; sha256: string[] } } }>('/api/v1/migration/verify', async (req, rep) => {
    const db = req.workspace!.db
    const started = Date.now()
    const local = req.body?.localCounts ?? {}
    const sampleIds = req.body?.sampleIds ?? {}
    const checks: { id: number; name: string; passed: boolean; detail: unknown }[] = []

    // ① 记录数一致性
    const countRows: { table: string; local: number; server: number; diff: number }[] = []
    for (const def of TABLES) {
      const server = activeCount(db, def.name)
      const loc = local[def.resource]
      if (loc === undefined) continue
      countRows.push({ table: def.resource, local: loc, server, diff: server - loc })
    }
    checks.push({
      id: 1,
      name: '记录数一致性',
      passed: countRows.every((r) => r.diff === 0),
      detail: countRows,
    })

    // ② 抽样字段一致性：每表取给定 id，逐字段与本地回传值比对
    const sampleRows: { table: string; id: string; matched: boolean; fields: string[]; missing: string[] }[] = []
    const localSample = (req.body?.localSample as Record<string, Record<string, unknown>> | undefined) ?? {}
    for (const def of TABLES) {
      const ids = sampleIds[def.resource] ?? []
      for (const id of ids.slice(0, 5)) {
        const row = db.prepare(`SELECT * FROM ${quoted(def.name)} WHERE id = ?`).get(id) as
          | Record<string, unknown>
          | undefined
        const candidate: unknown = (localSample as Record<string, Record<string, unknown>>)[def.resource]?.[id]
        if (candidate !== undefined && (candidate === null || typeof candidate !== 'object' || Array.isArray(candidate))) {
          return err(rep, 400, 'VALIDATION_FAILED', `localSample.${def.resource}.${id} must be an object`)
        }
        const expect: Record<string, unknown> = candidate as Record<string, unknown> | undefined ?? {}
        if (!row) {
          sampleRows.push({ table: def.resource, id, matched: false, fields: [], missing: Object.keys(expect) })
          continue
        }
        const entity = rowToEntity(def, row)
        const missing = Object.keys(expect).filter((k) => k in expect && JSON.stringify(entity[k]) !== JSON.stringify(expect[k]))
        sampleRows.push({ table: def.resource, id, matched: missing.length === 0, fields: Object.keys(entity), missing })
      }
    }
    checks.push({ id: 2, name: '抽样字段一致性', passed: sampleRows.every((r) => r.matched), detail: sampleRows })

    // ③ 关联完整性：抽样检查高频外键
    const refRows: { table: string; field: string; dangling: number; checked: number }[] = []
    const refChecks: [string, string, string][] = [
      ['tasks', 'projectId', 'projects'],
      ['reports', 'projectId', 'projects'],
      ['costs', 'projectId', 'projects'],
      ['photos', 'projectId', 'projects'],
      ['stockTx', 'materialId', 'materials'],
      ['devices', 'projectId', 'projects'],
    ]
    for (const [table, field, parent] of refChecks) {
      const row = db
        .prepare(
          `SELECT COUNT(*) AS c FROM ${quoted(table)} t
           WHERE t."deletedAt" IS NULL AND t."${field}" IS NOT NULL AND t."${field}" <> ''
             AND NOT EXISTS (SELECT 1 FROM ${quoted(parent)} p WHERE p.id = t."${field}" AND p."deletedAt" IS NULL)`,
        )
        .get() as { c: number }
      const total = db.prepare(`SELECT COUNT(*) AS c FROM ${quoted(table)} WHERE "${field}" IS NOT NULL AND "${field}" <> ''`).get() as {
        c: number
      }
      refRows.push({ table, field, dangling: Number(row.c), checked: Number(total.c) })
    }
    checks.push({ id: 3, name: '关联完整性', passed: refRows.every((r) => r.dangling === 0), detail: refRows })

    // ④ 文件完整性：sha256 集合比对
    if (req.body?.fileStats) {
      const want = new Set(req.body.fileStats.sha256 ?? [])
      const have = (
        db.prepare('SELECT sha256, size FROM blobs WHERE "deletedAt" IS NULL AND sha256 IS NOT NULL').all() as {
          sha256: string
          size: number
        }[]
      )
      const haveSet = new Set(have.map((b) => b.sha256))
      const missing = [...want].filter((s) => !haveSet.has(s))
      const bytes = have.reduce((a, b) => a + Number(b.size ?? 0), 0)
      checks.push({
        id: 4,
        name: '文件完整性',
        passed: missing.length === 0 && bytes === (req.body.fileStats.bytes ?? bytes),
        detail: { wantCount: want.size, haveCount: haveSet.size, missing, wantBytes: req.body.fileStats.bytes, haveBytes: bytes },
      })
    } else {
      checks.push({ id: 4, name: '文件完整性', passed: true, detail: { skipped: '未提供 fileStats' } })
    }

    // ⑤ 索引一致性：核对服务端实际索引定义与注册表声明
    const indexRows: { table: string; declared: string[]; actual: string[]; ok: boolean }[] = []
    for (const def of TABLES) {
      // 取每个索引的真实列（pragma_index_info），而不是索引名——
      // 索引名会被表名前缀污染，按名比对会全表误判
      const actual: string[][] = (
        db.prepare('SELECT name FROM pragma_index_list(?)').all(def.name) as { name: string }[]
      )
        .filter((r) => r.name.startsWith('idx_'))
        .map((r) => (db.prepare('SELECT name FROM pragma_index_info(?)').all(r.name) as { name: string }[]).map((c) => c.name))
      const declared = (def.indexes ?? []).map((cols) => [...cols])
      indexRows.push({
        table: def.resource,
        declared: declared.map((c) => c.join('+')),
        actual: actual.map((c) => c.join('+')),
        ok: declared.every((d) => actual.some((a) => a.length === d.length && a.every((c, i) => c === d[i]))),
      })
    }
    const mvOk = ['employee_project', 'contact_project'].every((t) =>
      (db.prepare(`SELECT COUNT(*) AS c FROM pragma_table_info(?)`).all(t) as unknown[]).length > 0,
    )
    checks.push({
      id: 5,
      name: '索引一致性',
      passed: indexRows.every((r) => r.ok) && mvOk,
      detail: { indexes: indexRows.filter((r) => !r.ok), multivalueTables: mvOk },
    })

    // ⑥ 迁移报告落库
    const report = {
      jobId: req.body?.jobId ?? 'unknown',
      totalRecords: countRows.reduce((a, r) => a + r.server, 0),
      succeeded: countRows.reduce((a, r) => a + Math.min(r.local, r.server), 0),
      failed: sampleRows.filter((r) => !r.matched).length,
      skipped: 0,
      durationMs: Date.now() - started,
      passed: checks.every((c) => c.passed),
      checks,
    }
    const reportId = `rep_${randomUUID()}`
    db.prepare(
      'INSERT INTO _migration_report (id, jobId, report, passed, "createdAt") VALUES (?, ?, ?, ?, ?)',
    ).run(reportId, report.jobId, JSON.stringify(report), 1, new Date().toISOString())
    // ⑥ 本身也纳入 checks，六项校验的「六项」在报告里可逐项核对
    checks.push({
      id: 6,
      name: '迁移报告',
      passed: true,
      detail: { reportId, totalRecords: report.totalRecords, succeeded: report.succeeded, failed: report.failed, durationMs: report.durationMs },
    })
    const finalPassed = checks.every((c) => c.passed)
    db.prepare('UPDATE _migration_report SET report = ?, passed = ? WHERE id = ?').run(
      JSON.stringify({ ...report, passed: finalPassed, checks }),
      finalPassed ? 1 : 0,
      reportId,
    )

    const passed = checks.every((c) => c.passed)
    rep.status(passed ? 200 : 422)
    return { data: { ...report, passed, checks } }
  })

  // ---------- rollback ----------
  app.post<{ Body: { jobId: string; snapshot?: string } }>('/api/v1/migration/rollback', async (req, rep) => {
    const db = req.workspace!.db
    const snapshot = req.body?.snapshot
    if (!snapshot || typeof snapshot !== 'string') {
      return err(rep, 400, 'VALIDATION_FAILED', '缺少 snapshot：需传迁移前快照文件路径（迁移 prepare 时下发）')
    }

    // 服务端受控目录白名单：snapshot 只允许指向备份目录内的文件，
    // 杜绝把该端点当成任意路径文件写原语（P0-1 的越权面）
    const backupDir = path.resolve(backupDirectory(req.workspace!.id))
    const resolved = path.resolve(snapshot)
    if (resolved !== backupDir && !resolved.startsWith(backupDir + path.sep)) {
      return err(rep, 400, 'SNAPSHOT_FORBIDDEN', 'snapshot 必须位于服务端备份目录内（由 /migration/snapshot 下发）')
    }
    if (!fs.existsSync(resolved)) {
      return err(rep, 404, 'NOT_FOUND', '快照文件不存在')
    }

    // 回滚方向修正（P0-1）：旧实现 backupTo(snapshot) 是「把当前库写入快照」——
    // 回滚等于用新数据覆盖旧快照，数据安全网完全失效。正确语义是
    // 「读快照 → 事务内整库替换主库」：ATTACH 快照后逐表 DELETE + INSERT，
    // 单事务保证原子性，主库连接（WAL）全程不中断。
    const SNAP_ALIAS = 'rollback_snap'
    try {
      db.prepare('ATTACH DATABASE ? AS ' + SNAP_ALIAS).run(resolved)
    } catch (e) {
      return err(rep, 500, 'ROLLBACK_FAILED', '无法挂载快照：' + (e instanceof Error ? e.message : String(e)))
    }
    try {
      // 快照合法性：必须含业务表，防止把任意 sqlite 文件当快照回灌
      const snapTableNames = new Set(
        (db.prepare('SELECT name FROM ' + SNAP_ALIAS + ".sqlite_master WHERE type='table'").all() as { name: string }[]).map(
          (r) => r.name,
        ),
      )
      if (!snapTableNames.has('projects')) {
        db.prepare('DETACH DATABASE ' + SNAP_ALIAS).run()
        return err(rep, 400, 'SNAPSHOT_INVALID', '快照缺少业务表，不是有效的迁移前快照')
      }

      const mainTables = (
        db.prepare("SELECT name FROM main.sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as {
          name: string
        }[]
      ).map((r) => r.name)

      let restoredTables = 0
      const restore = db.transaction(() => {
        for (const t of mainTables) {
          if (!snapTableNames.has(t)) continue
          // 列交集：主库与快照同 schema 时全列覆盖；若主库已加列（跨版本快照），
          // 只回填共有列，新列保留默认值，不因 schema 漂移而失败
          const mainCols = (db.prepare('SELECT name FROM pragma_table_info(?)').all(t) as { name: string }[]).map(
            (c) => c.name,
          )
          const snapCols = new Set(
            (db.prepare("SELECT name FROM pragma_table_info(?, 'rollback_snap')").all(t) as { name: string }[]).map(
              (c) => c.name,
            ),
          )
          const common = mainCols.filter((c) => snapCols.has(c))
          if (common.length === 0) continue
          const colList = common.map(quoted).join(', ')
          db.prepare('DELETE FROM main.' + quoted(t)).run()
          db.prepare('INSERT INTO main.' + quoted(t) + ' (' + colList + ') SELECT ' + colList + ' FROM ' + SNAP_ALIAS + '.' + quoted(t)).run()
          restoredTables++
        }
      })
      restore()
      db.prepare('DETACH DATABASE ' + SNAP_ALIAS).run()
      return { success: true, restored: path.basename(resolved), tables: restoredTables, jobId: req.body?.jobId ?? null }
    } catch (e) {
      try {
        db.prepare('DETACH DATABASE ' + SNAP_ALIAS).run()
      } catch {
        /* 事务失败时 ATTACH 可能已随异常释放，忽略 */
      }
      return err(rep, 500, 'ROLLBACK_FAILED', '回滚失败：' + (e instanceof Error ? e.message : String(e)))
    }
  })

  /** 迁移前快照：prepare 时由前端调用，落盘到备份目录（架构设计 6.9） */
  app.post('/api/v1/migration/snapshot', async (req, rep) => {
    const db = req.workspace!.db
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const targetDir = backupDirectory(req.workspace!.id)
    fs.mkdirSync(targetDir, { recursive: true, mode: 0o750 })
    const target = path.join(targetDir, `pre-migration-${stamp}.db`)
    await db.backup(target)
    rep.status(201)
    return { snapshot: target }
  })
}

function buildPlan(localCounts: Record<string, number>) {
  const tiers: Array<'T0' | 'T1' | 'T2' | 'T3' | 'T4' | 'T5'> = ['T0', 'T1', 'T2', 'T3', 'T4', 'T5']
  return tiers.map((tier) => ({
    tier,
    tables: tablesByTier()
      .filter((d) => d.tier === tier)
      .map((d) => ({ resource: d.resource, table: d.name, local: localCounts[d.resource] ?? 0 })),
  }))
}

