/**
 * 合同撤销与恢复的级联一致性（95+ 方案 H1）
 *
 * 要点：
 * - 删合同，回款计划同批软删，不留孤儿；
 * - 恢复合同，同批被连带删掉的计划一起回来；
 * - 之前单独删过的计划不跟着复活；
 * - 中途失败不影响主表（由事务保证，这里验证单次请求后的最终状态）。
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../src/app.js'

let app: FastifyInstance

beforeAll(async () => {
  app = await buildApp()
  await app.ready()
})
afterAll(async () => {
  await app.close()
})

const j = (r: { body: string }) => JSON.parse(r.body) as Record<string, never>
const listIds = async (resource: string): Promise<string[]> => {
  const res = await app.inject({ method: 'GET', url: `/api/v1/${resource}?limit=1000` })
  return (j(res).items as unknown as Array<{ id: string }>).map((i) => i.id)
}

beforeEach(async () => {
  for (const id of await listIds('payments')) {
    await app.inject({ method: 'DELETE', url: `/api/v1/payments/${id}` })
  }
  for (const id of await listIds('contracts')) {
    await app.inject({ method: 'DELETE', url: `/api/v1/contracts/${id}` })
  }
  for (const id of await listIds('projects')) {
    await app.inject({ method: 'DELETE', url: `/api/v1/projects/${id}` })
  }
})

/** 合同要挂真实项目：服务端会校验 projectId 引用 */
async function seedProject(id: string, name: string) {
  const r = await app.inject({
    method: 'POST',
    url: '/api/v1/projects',
    payload: { id, name, code: id.toUpperCase(), status: 'building', progress: 0, contractAmount: 0, paidAmount: 0, budgetCost: 0 },
  })
  if (r.statusCode !== 201) throw new Error(`项目创建失败 ${r.statusCode} ${r.body}`)
}

describe('合同删除级联回款计划', () => {
  it('删合同 → 3 条计划同批软删；恢复 → 3 条一起回来', async () => {
    await seedProject('prj_h1', '甲项目')
    await app.inject({ method: 'POST', url: '/api/v1/contracts', payload: { id: 'ct_h1', code: 'HT-H1', projectId: 'prj_h1', amount: 100000 } })
    for (let i = 1; i <= 3; i++) {
      await app.inject({
        method: 'POST',
        url: '/api/v1/payments',
        payload: { id: `pay_h1_${i}`, contractId: 'ct_h1', projectId: 'prj_h1', kind: 'progress', amount: 10000, received: 0, planDate: `2026-12-0${i}` },
      })
    }
    expect(await listIds('payments')).toHaveLength(3)

    const del = await app.inject({ method: 'DELETE', url: '/api/v1/contracts/ct_h1' })
    expect(del.statusCode).toBe(200)
    expect(await listIds('contracts')).not.toContain('ct_h1')
    // 关键：合同没了，计划也不能留成孤儿
    expect(await listIds('payments')).toHaveLength(0)

    const restored = await app.inject({ method: 'POST', url: '/api/v1/contracts/ct_h1/restore' })
    expect(restored.statusCode).toBe(200)
    expect(await listIds('contracts')).toContain('ct_h1')
    expect(await listIds('payments')).toHaveLength(3)
  })

  it('早先单独删掉的计划不会被合同恢复顺手复活', async () => {
    await seedProject('prj_h2', '乙项目')
    await app.inject({ method: 'POST', url: '/api/v1/contracts', payload: { id: 'ct_h2', code: 'HT-H2', projectId: 'prj_h2', amount: 50000 } })
    for (let i = 1; i <= 2; i++) {
      await app.inject({
        method: 'POST',
        url: '/api/v1/payments',
        payload: { id: `pay_h2_${i}`, contractId: 'ct_h2', projectId: 'prj_h2', kind: 'progress', amount: 5000, received: 0, planDate: `2026-12-0${i}` },
      })
    }
    // 先单独撤掉第一条计划
    await app.inject({ method: 'DELETE', url: '/api/v1/payments/pay_h2_1' })
    // 再删合同（此时只有第二条同批撤销）
    await app.inject({ method: 'DELETE', url: '/api/v1/contracts/ct_h2' })
    // 恢复合同
    await app.inject({ method: 'POST', url: '/api/v1/contracts/ct_h2/restore' })

    const ids = await listIds('payments')
    expect(ids).toContain('pay_h2_2')
    expect(ids).not.toContain('pay_h2_1')
  })
})