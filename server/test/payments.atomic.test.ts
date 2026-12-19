/**
 * 回款原子性与入参校验（P0/P1 回归测试）
 *
 * 覆盖 V3 深度实测暴露的四个真实缺陷：
 *  1. 双击登记 → 记两笔（应只记一笔）
 *  2. 10 人并发各收 100 → 只落 200（应 1000）
 *  3. 超额登记 → 被接收（应 400 AMOUNT_EXCEEDED）
 *  4. 非法 JSON → 500（应 400）
 */
import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../src/app.js'
// 先建库文件，让 buildApp 能把测试库 adopt 成 legacy 工作区（与其他接口测试同款前置）
import '../src/db/index.js'

let app: FastifyInstance
const j = (r: { body: string }) => JSON.parse(r.body) as Record<string, never>

beforeAll(async () => {
  app = await buildApp()
  await app.ready()
})
afterAll(async () => {
  await app.close()
})

async function mkProject(id: string) {
  const r = await app.inject({
    method: 'POST', url: '/api/v1/projects',
    payload: { id, name: `测试项目 ${id}`, status: 'executing', contractAmount: 1000, progressMode: 'auto' },
  })
  expect([200, 201]).toContain(r.statusCode)
}

async function mkPayment(id: string, projectId: string, amount: number) {
  const ct = `ct-${id}`
  await app.inject({
    method: 'POST', url: '/api/v1/contracts',
    payload: { id: ct, projectId, code: `HT-${id}`, name: '测试合同', amount, status: 'signed', signDate: '2026-01-01' },
  })
  const r = await app.inject({
    method: 'POST', url: '/api/v1/payments',
    payload: { id, projectId, contractId: ct, kind: 'advance', amount, received: 0, planDate: '2026-02-01' },
  })
  expect([200, 201]).toContain(r.statusCode)
}

describe('回款登记：原子性与防重', () => {
  it('双击（同一幂等键）只记一笔', async () => {
    const pid = 'p-dbl'
    const payId = 'pay-dbl'
    await mkProject(pid)
    await mkPayment(payId, pid, 1000)

    const send = () => app.inject({
      method: 'POST', url: `/api/v1/payments/${payId}/receive`,
      headers: { 'idempotency-key': 'same-key-1' },
      payload: { amount: 100 },
    })
    const [a, b] = await Promise.all([send(), send()])
    expect([a.statusCode, b.statusCode]).toEqual([200, 200])
    expect(j(a).applied).toBe(100)

    const one = await app.inject({ method: 'GET', url: `/api/v1/payments/${payId}` })
    expect(j(one).received).toBe(100)
  })

  it('10 人并发各收 100（应收 1000）→ 全部入账 1000，无 409 丢单', async () => {
    const pid = 'p-conc'
    const payId = 'pay-conc'
    await mkProject(pid)
    await mkPayment(payId, pid, 1000)

    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) => app.inject({
        method: 'POST', url: `/api/v1/payments/${payId}/receive`,
        headers: { 'idempotency-key': `conc-${i}` },
        payload: { amount: 100 },
      })),
    )
    expect(results.every((r) => r.statusCode === 200)).toBe(true)

    const one = await app.inject({ method: 'GET', url: `/api/v1/payments/${payId}` })
    expect(j(one).received).toBe(1000)

    const proj = await app.inject({ method: 'GET', url: `/api/v1/projects/${pid}` })
    expect(j(proj).paidAmount).toBe(1000)
  })

  it('超额登记被拒（400 AMOUNT_EXCEEDED），金额不变', async () => {
    const pid = 'p-over'
    const payId = 'pay-over'
    await mkProject(pid)
    await mkPayment(payId, pid, 100)

    const r = await app.inject({
      method: 'POST', url: `/api/v1/payments/${payId}/receive`,
      payload: { amount: 500 },
    })
    expect(r.statusCode).toBe(400)
    expect(j(r).error.code).toBe('AMOUNT_EXCEEDED')

    const one = await app.inject({ method: 'GET', url: `/api/v1/payments/${payId}` })
    expect(j(one).received).toBe(0)
  })

  it('负数 / 非数字金额被拒', async () => {
    const pid = 'p-neg'
    const payId = 'pay-neg'
    await mkProject(pid)
    await mkPayment(payId, pid, 100)
    for (const amount of [-1, 0, 'abc']) {
      const r = await app.inject({
        method: 'POST', url: `/api/v1/payments/${payId}/receive`,
        payload: { amount },
      })
      expect(r.statusCode).toBe(400)
    }
  })
})

describe('服务端重算', () => {
  it('重算只改该改的列，并按任务进度加权', async () => {
    const pid = 'p-recalc'
    await mkProject(pid)
    await app.inject({
      method: 'POST', url: '/api/v1/tasks',
      payload: { id: 'tk-1', projectId: pid, name: '布线', status: 'doing', progress: 100, startDate: '2026-01-01', dueDate: '2026-01-11' },
    })
    const r = await app.inject({ method: 'POST', url: `/api/v1/projects/${pid}/recalc` })
    expect(r.statusCode).toBe(200)
    expect(j(r).autoProgress).toBe(100)
  })
})

describe('入参校验', () => {
  it('非法 JSON 返回 400 而不是 500', async () => {
    const r = await app.inject({
      method: 'POST', url: '/api/v1/projects',
      headers: { 'content-type': 'application/json' },
      payload: '{bad json',
    })
    expect(r.statusCode).toBe(400)
  })

  it('数字字段传非数字 → 400；文本超长 → 400', async () => {
    const bad = await app.inject({
      method: 'POST', url: '/api/v1/projects',
      payload: { id: 'p-bad', name: 'x', budgetCost: '很多钱' },
    })
    expect(bad.statusCode).toBe(400)

    const long = await app.inject({
      method: 'POST', url: '/api/v1/projects',
      payload: { id: 'p-long', name: 'x'.repeat(300) },
    })
    expect(long.statusCode).toBe(400)
  })

  it('引用不存在的项目 → 400 REFERENCE_INVALID（不再落孤儿任务）', async () => {
    const r = await app.inject({
      method: 'POST', url: '/api/v1/tasks',
      payload: { id: 'tk-orphan', projectId: 'no-such-project', name: '孤儿任务', status: 'todo' },
    })
    expect(r.statusCode).toBe(400)
    expect(j(r).error.code).toBe('REFERENCE_INVALID')
  })
  it('到账回单：方式与附件跟着这一笔到账走，历史条目不被覆盖（09 包）', async () => {
    const pid = 'p-receipt'
    const payId = 'pay-receipt'
    await mkProject(pid)
    await mkPayment(payId, pid, 1000)

    const first = await app.inject({
      method: 'POST', url: `/api/v1/payments/${payId}/receive`,
      payload: { amount: 300, date: '2026-03-01', method: 'bank', fileIds: ['doc-1', 'doc-2'], remark: '工行回单' },
    })
    expect(first.statusCode).toBe(200)
    const r1 = j(first) as unknown as { payment: { receipts: Array<Record<string, unknown>> } }
    expect(r1.payment.receipts).toHaveLength(1)
    expect(r1.payment.receipts[0]).toMatchObject({ amount: 300, method: 'bank', fileIds: ['doc-1', 'doc-2'], remark: '工行回单' })

    const second = await app.inject({
      method: 'POST', url: `/api/v1/payments/${payId}/receive`,
      payload: { amount: 200, date: '2026-03-02', method: 'cash' },
    })
    const r2 = j(second) as unknown as { payment: { receipts: Array<Record<string, unknown>> } }
    expect(r2.payment.receipts).toHaveLength(2)
    // 第二笔没有附件，但不影响第一笔的附件
    expect(r2.payment.receipts[0].fileIds).toEqual(['doc-1', 'doc-2'])
    expect(r2.payment.receipts[1]).toMatchObject({ amount: 200, method: 'cash' })
    expect(r2.payment.receipts[1].fileIds).toBeUndefined()
  })

  it('到账回单：非法方式被忽略，附件超出 9 个被截断', async () => {
    const pid = 'p-receipt2'
    const payId = 'pay-receipt2'
    await mkProject(pid)
    await mkPayment(payId, pid, 500)
    const r = await app.inject({
      method: 'POST', url: `/api/v1/payments/${payId}/receive`,
      payload: { amount: 100, method: 'bitcoin', fileIds: Array.from({ length: 12 }, (_, i) => `f-${i}`) },
    })
    expect(r.statusCode).toBe(200)
    const body = j(r) as unknown as { payment: { receipts: Array<Record<string, unknown>> } }
    const last = body.payment.receipts.at(-1)!
    expect(last.method).toBeUndefined()
    expect((last.fileIds as string[]).length).toBe(9)
  })
})
