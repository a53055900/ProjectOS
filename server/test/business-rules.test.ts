import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../src/app.js'

let app: FastifyInstance
let headers: Record<string, string>
beforeAll(async () => {
  process.env.NODE_ENV = 'test'
  process.env.PROJECTOS_TEST_AUTH_BYPASS = '1'
  app = await buildApp()
  await app.ready()
  const created = await app.inject({ method: 'POST', url: '/api/v1/workspaces', payload: { name: 'Rules' } })
  headers = { 'x-projectos-workspace': JSON.parse(created.body).data.id }
})
afterAll(async () => { await app.close() })

describe('业务约束与原子事务', () => {
  it('拒绝重复员工工号', async () => {
    const first = await app.inject({ method: 'POST', url: '/api/v1/employees', headers, payload: { id: 'emp-rule-1', name: '甲', code: 'RULE-1' } })
    expect(first.statusCode).toBe(201)
    const duplicate = await app.inject({ method: 'POST', url: '/api/v1/employees', headers, payload: { id: 'emp-rule-2', name: '乙', code: 'RULE-1' } })
    expect(duplicate.statusCode).toBe(409)
    expect(JSON.parse(duplicate.body).error.code).toBe('DUPLICATE_CODE')
  })

  it('事务失败时整体回滚', async () => {
    const response = await app.inject({ method: 'POST', url: '/api/v1/transaction', headers, payload: { operations: [
      { resource: 'employees', action: 'create', entity: { id: 'emp-tx-1', name: '事务员工', code: 'TX-1' } },
      { resource: 'not-found', action: 'create', entity: { id: 'bad' } },
    ] } })
    expect(response.statusCode).toBe(400)
    const check = await app.inject({ method: 'GET', url: '/api/v1/employees/emp-tx-1', headers })
    expect(check.statusCode).toBe(404)
  })
})
