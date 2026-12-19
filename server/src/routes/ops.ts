/**
 * 业务操作端点（P0 资金安全 / P1 一致性）
 *
 * 通用资源端点只做「整条记录的读写」，凡是"读-改-写"发生在客户端的业务，
 * 都要在这里给一个服务端原子版本：
 *
 *   POST /api/v1/payments/:id/receive   登记一笔回款（原子累加 + 幂等 + 超额拒绝）
 *   POST /api/v1/projects/:id/recalc    重算项目进度与已回款（服务端事实源）
 *
 * 设计约束：
 *  - 不引入新依赖（无 zod / 无 Redis），校验与锁都用 better-sqlite3 的同步事务实现；
 *  - 所有写操作在同一条 SQLite 事务内完成「明细 + 汇总」两处回写，失败一起回滚；
 *  - 幂等键复用 _idempotency 表，同键同响应，避免双击/重试重复记账。
 */
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { randomUUID } from 'node:crypto'

type Entity = Record<string, unknown>
type Row = Record<string, unknown>

const DEFAULT_PHASE_WEIGHT: Record<string, number> = {
  勘察: 5, 设计: 10, 采购: 15, 施工: 35, 安装: 35, 调试: 20, 验收: 10, 竣工: 5,
}

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100
const clamp = (n: number): number => Math.max(0, Math.min(100, n))

function fail(status: number, code: string, message: string, details?: unknown) {
  return { __error: true as const, status, code, message, details, requestId: randomUUID() }
}
type Failure = ReturnType<typeof fail>
const isFailure = (v: unknown): v is Failure => Boolean(v && (v as Failure).__error)

function sendFailure(rep: { status: (s: number) => { send: (b: unknown) => unknown } }, f: Failure, extra?: Record<string, string>) {
  if (extra) for (const [k, v] of Object.entries(extra)) void v
  return rep.status(f.status).send({
    error: { code: f.code, message: f.message, details: f.details, requestId: f.requestId },
  })
}

/** 幂等回放：同 key + 同 method + 同 path 在有效期内直接返回上次响应 */
function replay(db: import('better-sqlite3').Database, key: string | undefined, method: string, path: string) {
  if (!key) return null
  const row = db
    .prepare('SELECT status, body FROM _idempotency WHERE key = ? AND method = ? AND path = ?')
    .get(key, method, path) as { status: number; body: string } | undefined
  if (!row) return null
  return { status: row.status, body: JSON.parse(row.body) as unknown }
}

function remember(db: import('better-sqlite3').Database, key: string | undefined, method: string, path: string, status: number, body: unknown) {
  if (!key) return
  db.prepare(
    'INSERT OR REPLACE INTO _idempotency (key, method, path, status, body, createdAt) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(key, method, path, status, JSON.stringify(body), new Date().toISOString())
}

/* ============================== 项目进度重算 ============================== */

interface Phase { id: string; name: string; progress: number; status: string; weight?: number }

function taskDuration(t: Row): number {
  const d = new Date(String(t.dueDate ?? '')).getTime() - new Date(String(t.startDate ?? '')).getTime()
  if (!Number.isFinite(d)) return 1
  return Math.max(1, Math.round(d / 86400000))
}
const weightOf = (t: Row): number => (typeof t.weight === 'number' ? t.weight : taskDuration(t))

function ratesOf(bom: Row[]) {
  return bom.map((b) => {
    const p = Number(b.planQty ?? 0)
    const pct = (n: unknown) => (p > 0 ? round2((Number(n ?? 0) / p) * 100) : 0)
    return {
      arrived: pct(b.arrivedQty), installed: pct(b.installedQty),
      debugged: pct(b.debuggedQty), accepted: pct(b.acceptedQty),
    }
  })
}

function bomDerivedProgress(name: string, rates: { arrived: number; installed: number; debugged: number; accepted: number }[]): number | null {
  if (!rates.length) return null
  const avg = (k: 'arrived' | 'installed' | 'debugged' | 'accepted') => round2(rates.reduce((a, r) => a + r[k], 0) / rates.length)
  if (/采购|供货|到货/.test(name)) return avg('arrived')
  if (/安装|施工|布线/.test(name)) return avg('installed')
  if (/调试|联调|配置/.test(name)) return avg('debugged')
  if (/验收|竣工/.test(name)) return avg('accepted')
  return null
}

/**
 * 与前端 automation/rules.ts 的 computeAutoProgress 同公式。
 * 搬一份到服务端是有意为之：进度写入必须由服务端裁决，
 * 否则多端各自「算完覆盖」会互相抹掉（V3 实测已证实）。
 */
function computeProgress(db: import('better-sqlite3').Database, project: Row): { autoProgress: number; phases: Phase[] } {
  const tasks = db.prepare('SELECT * FROM tasks WHERE projectId = ? AND deletedAt IS NULL').all(String(project.id)) as Row[]
  const bom = db.prepare('SELECT * FROM bomItems WHERE projectId = ? AND deletedAt IS NULL').all(String(project.id)) as Row[]
  const rates = ratesOf(bom)
  const live = tasks.filter((t) => t.status !== 'canceled')

  let phases: Phase[] = []
  try {
    phases = JSON.parse(String(project.phases ?? '[]')) as Phase[]
  } catch {
    phases = []
  }
  if (!Array.isArray(phases)) phases = []

  // 阶段进度：其下任务加权
  const nextPhases = phases.map((ph) => {
    const own = live.filter((t) => t.phaseId === ph.id)
    if (!own.length) return ph
    const tw = own.reduce((a, t) => a + weightOf(t), 0)
    const v = clamp(round2(own.reduce((a, t) => a + weightOf(t) * Number(t.progress ?? 0), 0) / (tw || 1)))
    const status = v >= 100 ? 'done' : v > 0 ? 'doing' : ph.status
    return { ...ph, progress: v, status }
  })

  let autoProgress = 0
  if (!phases.length) {
    if (live.length) {
      const total = live.reduce((a, t) => a + weightOf(t), 0)
      autoProgress = clamp(round2(live.reduce((a, t) => a + weightOf(t) * Number(t.progress ?? 0), 0) / (total || 1)))
    } else {
      autoProgress = Number(project.autoProgress ?? project.progress ?? 0)
    }
  } else {
    let wSum = 0
    let pSum = 0
    for (const ph of phases) {
      const phaseTasks = live.filter((t) => t.phaseId === ph.id)
      let value: number | null = null
      if (phaseTasks.length) {
        const tw = phaseTasks.reduce((a, t) => a + weightOf(t), 0)
        value = phaseTasks.reduce((a, t) => a + weightOf(t) * Number(t.progress ?? 0), 0) / (tw || 1)
      } else if (ph.status === 'done') {
        value = 100
      } else if (ph.status === 'todo' && !bom.length) {
        value = 0
      } else {
        value = bomDerivedProgress(ph.name, rates)
        if (value === null) value = Number(ph.progress ?? 0)
      }
      const w = ph.weight ?? DEFAULT_PHASE_WEIGHT[ph.name] ?? 10
      wSum += w
      pSum += w * clamp(round2(value))
    }
    autoProgress = wSum ? clamp(round2(pSum / wSum)) : Number(project.progress ?? 0)
  }

  return { autoProgress, phases: nextPhases }
}

function paidAmountOf(db: import('better-sqlite3').Database, projectId: string): number {
  const row = db.prepare('SELECT COALESCE(SUM(received), 0) AS s FROM payments WHERE projectId = ? AND deletedAt IS NULL').get(projectId) as { s: number }
  return round2(Number(row.s ?? 0))
}

/* ============================== 路由注册 ============================== */

export async function registerOpsRoutes(app: FastifyInstance) {
  /**
   * 登记回款：唯一合法入口。
   * 条件 UPDATE 保证「received + amount <= amount」在数据库层成立，不依赖前端校验。
   */
  app.post(
    '/api/v1/payments/:id/receive',
    async (
      req: FastifyRequest<{
        Params: { id: string }
        Body: { amount?: number; date?: string; method?: string; fileIds?: string[]; remark?: string }
        Headers: Record<string, string | undefined>
      }>,
      rep,
    ) => {
      const db = req.workspace!.db
      const id = req.params.id
      const path = `/api/v1/payments/${id}/receive`

      const hit = replay(db, req.headers['idempotency-key'], 'POST', path)
      if (hit) return rep.status(hit.status).send(hit.body)

      const raw = Number(req.body?.amount)
      if (!Number.isFinite(raw) || raw <= 0) {
        return sendFailure(rep, fail(400, 'VALUE_OUT_OF_RANGE', '回款金额必须是大于 0 的数字'))
      }
      if (raw > 1e9) {
        return sendFailure(rep, fail(400, 'VALUE_OUT_OF_RANGE', '单笔回款金额超出合理范围（上限 10 亿元）'))
      }
      const amount = round2(raw)
      if (!amount) return sendFailure(rep, fail(400, 'BAD_AMOUNT', '回款不能小于一分'))
      const date = String(req.body?.date ?? '').slice(0, 10) || new Date().toISOString().slice(0, 10)

      const run = db.transaction((): Entity | Failure => {
        const cur = db.prepare('SELECT * FROM payments WHERE id = ? AND deletedAt IS NULL').get(id) as Row | undefined
        if (!cur) return fail(404, 'NOT_FOUND', '回款计划不存在或已删除')

        const planned = round2(Number(cur.amount ?? 0))
        const received = round2(Number(cur.received ?? 0))
        const rest = round2(planned - received)
        if (rest <= 0.004) return fail(409, 'ALREADY_SETTLED', '该笔回款已结清，无需再登记')
        if (amount > rest + 0.004) {
          return fail(400, 'AMOUNT_EXCEEDED', `本次最多可收 ${rest.toFixed(2)} 元`, { remaining: rest, planned, received })
        }

        const now = new Date().toISOString()
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date) return fail(400, 'BAD_DATE', '请核对到账日期')
        // 到账回单：方式与附件跟着这一笔走，不覆盖历史（09 包）
        const METHODS = new Set(['bank', 'cash', 'wechat', 'alipay', 'acceptance', 'other'])
        const method = METHODS.has(String(req.body?.method ?? '')) ? String(req.body.method) : ''
        const fileIds = Array.isArray(req.body?.fileIds)
          ? req.body.fileIds.filter((x): x is string => typeof x === 'string' && x.length > 0).slice(0, 9)
          : []
        const remark = String(req.body?.remark ?? '').slice(0, 200)
        const receipts: Array<{id:string; date:string; amount:number; legacy?:boolean; method?:string; fileIds?:string[]; remark?:string}> = JSON.parse(String(cur.receipts || '[]'))
        const legacy = round2(received - receipts.reduce((s,r) => s+r.amount,0))
        if (legacy < 0) return fail(409, 'RECONCILE', '回款流水与已收金额不符，请先核对')
        if (legacy > 0) receipts.push({id: randomUUID(), amount:legacy, date:String(cur.receivedAt || ''),legacy:true})
        receipts.push({
          id: randomUUID(), amount, date,
          ...(method ? { method } : {}),
          ...(fileIds.length ? { fileIds } : {}),
          ...(remark ? { remark } : {}),
        })
        // 条件累加：即便前置校验被绕过，数据库层也不会写出超额值
        const upd = db
          .prepare(
            `UPDATE payments
                SET received = ROUND(received + ?, 2), receivedAt = ?, receipts = ?, updatedAt = ?
              WHERE id = ? AND deletedAt IS NULL AND received + ? <= amount + 0.004`,
          )
          .run(amount, date, JSON.stringify(receipts), now, id, amount)
        if (upd.changes !== 1) {
          const latest = db.prepare('SELECT amount, received FROM payments WHERE id = ?').get(id) as Row | undefined
          const left = latest ? round2(Number(latest.amount ?? 0) - Number(latest.received ?? 0)) : 0
          return fail(409, 'AMOUNT_EXCEEDED', `记录已被更新，当前最多可收 ${left.toFixed(2)} 元`, { remaining: left })
        }

        const paidAmount = paidAmountOf(db, String(cur.projectId ?? ''))
        if (cur.projectId) {
          db.prepare('UPDATE projects SET paidAmount = ?, updatedAt = ? WHERE id = ? AND deletedAt IS NULL')
            .run(paidAmount, now, String(cur.projectId))
        }
        const after = db.prepare('SELECT * FROM payments WHERE id = ?').get(id) as Row
        const left = round2(Number(after.amount ?? 0) - Number(after.received ?? 0))
        // JSON 字段在库里是文本，返回给前端前还原
        const payment: Entity = { ...after }
        for (const k of Object.keys(payment)) {
          if (typeof payment[k] === 'string' && /^[[{]/.test(payment[k] as string)) {
            try { payment[k] = JSON.parse(payment[k] as string) } catch { /* 非 JSON 文本原样返回 */ }
          }
        }
        const result = {
          payment,
          projectId: String(cur.projectId ?? ''),
          project: cur.projectId ? { id: String(cur.projectId), paidAmount } : null,
          applied: amount,
          remaining: left,
          settled: left <= 0.004,
        }
        remember(db, req.headers['idempotency-key'], 'POST', path, 200, result)
        return result
      })

      const result = run()
      if (isFailure(result)) return sendFailure(rep, result)
      return result
    },
  )

  /**
   * 服务端重算：进度、阶段、已回款一次算清，前端只负责触发与展示。
   * 不做「整对象覆盖」——只 UPDATE 需要变的列。
   */
  app.post('/api/v1/projects/:id/recalc', async (req: FastifyRequest<{ Params: { id: string } }>, rep) => {
    const db = req.workspace!.db
    const id = req.params.id
    const row = db.prepare('SELECT * FROM projects WHERE id = ? AND deletedAt IS NULL').get(id) as Row | undefined
    if (!row) return sendFailure(rep, fail(404, 'NOT_FOUND', '项目不存在'))

    const { autoProgress, phases } = computeProgress(db, row)
    const mode = String(row.progressMode ?? 'auto')
    const manual = row.manualProgress
    const progress = mode === 'manual' && manual != null ? clamp(round2(Number(manual))) : autoProgress
    const paidAmount = paidAmountOf(db, id)
    const now = new Date().toISOString()

    db.prepare('UPDATE projects SET phases = ?, autoProgress = ?, progress = ?, paidAmount = ?, updatedAt = ? WHERE id = ?')
      .run(JSON.stringify(phases), autoProgress, progress, paidAmount, now, id)

    return {
      id,
      autoProgress,
      progress,
      paidAmount,
      phases,
      progressMode: mode,
      updatedAt: now,
    }
  })
}