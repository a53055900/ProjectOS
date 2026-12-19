import { beforeEach, afterEach, it, expect, describe } from 'vitest'
import { createRequire } from 'node:module'
import Database from 'better-sqlite3'
import Fastify from 'fastify'
import { randomUUID } from 'node:crypto'
import { SCHEMA_SQL } from '../src/db/schema'
import { registerStockRoutes } from '../src/routes/stock'
import { registerResourceRoutes } from '../src/routes/resources'

const require = createRequire(import.meta.url)
// 补丁是 CJS（生产由 boot.cjs 装载），这里按同样方式挂到测试实例上
const registerDocGuards = require('../patches/doc-guards.cjs')

let db: Database.Database
let app: ReturnType<typeof Fastify>

beforeEach(async () => {
  db = new Database(':memory:')
  db.exec(SCHEMA_SQL)
  db.exec(`
    INSERT INTO materials (id,code,name,unit,stock,unitPrice) VALUES ('m','CAM','相机','台',0,300);
    INSERT INTO projects (id,name,status) VALUES ('p','现场','active');
    INSERT INTO projects (id,name,status) VALUES ('pa','归档项目','archived');
  `)
  app = Fastify()
  app.addHook('onRequest', async (req) => {
    Object.assign(req, { workspace: { id: 'legacy', db }, session: { username: 'local', role: 'admin' } })
  })
  await registerDocGuards(app)
  await registerStockRoutes(app)
  await registerResourceRoutes(app)
})

afterEach(async () => {
  await app.close()
  db.close()
})

const post = (body: object) =>
  app.inject({ method: 'POST', url: '/api/v1/stock-docs/post', payload: body, headers: { 'idempotency-key': randomUUID() } })

describe('单据状态级复核（07 / A4）', () => {
  it('已过账的库存单据不许改、不许删，只能作废', async () => {
    const res = await post({ kind: 'in', txType: 'in', sourceType: 'manual', date: '2026-12-19', lines: [{ materialId: 'm', quantity: 10, unitPrice: 300 }] })
    expect(res.statusCode).toBe(200)
    const body = res.json() as { data?: { id?: string }; id?: string }
    const id = body.data?.id ?? body.id ?? ''
    expect(id, '过账后应返回单据 id').toBeTruthy()

    const patch = await app.inject({ method: 'PATCH', url: `/api/v1/stock-docs/${id}`, payload: { remark: '偷偷改一下' } })
    expect(patch.statusCode).toBe(409)
    expect(patch.json().error.code).toBe('DOC_IMMUTABLE')

    const del = await app.inject({ method: 'DELETE', url: `/api/v1/stock-docs/${id}` })
    expect(del.statusCode).toBe(409)
    expect(del.json().error.code).toBe('DOC_IMMUTABLE')

    // 作废通道仍然可用，且作废后库存回冲
    const voided = await app.inject({ method: 'POST', url: '/api/v1/stock-docs/void', payload: { id, reason: '测试作废' }, headers: { 'idempotency-key': randomUUID() } })
    expect(voided.statusCode).toBe(200)
    expect(db.prepare('SELECT stock FROM materials WHERE id=?').pluck().get('m')).toBe(0)
  })

  it('库存流水改不动：路由不收写请求，补丁再兜一层', async () => {
    const patch = await app.inject({ method: 'PATCH', url: '/api/v1/stock-tx/any-id', payload: { quantity: 1 } })
    expect([404, 409]).toContain(patch.statusCode)
    if (patch.statusCode === 409) expect(patch.json().error.code).toBe('LEDGER_IMMUTABLE')
    const del = await app.inject({ method: 'DELETE', url: '/api/v1/stock-tx/any-id' })
    expect([404, 409]).toContain(del.statusCode)
  })

  it('归档项目不再接受新业务写入，未归档项目不受影响', async () => {
    const blocked = await app.inject({ method: 'POST', url: '/api/v1/payments', payload: { projectId: 'pa', amount: 100 } })
    expect(blocked.statusCode).toBe(409)
    expect(blocked.json().error.code).toBe('PROJECT_ARCHIVED')

    const ok = await post({ kind: 'in', txType: 'in', sourceType: 'manual', projectId: 'p', date: '2026-12-19', lines: [{ materialId: 'm', quantity: 1, unitPrice: 300 }] })
    expect(ok.statusCode).toBe(200)
  })

  it('已作废的分包流水是终态，不能再改', async () => {
    db.prepare(`INSERT INTO "laborEntries" (id,"subcontractorId","projectId",type,date,amount,"voidedAt","voidReason") VALUES ('lb-x','sc-1','p','付款','2026-12-19',8000,'2026-12-19T10:00:00.000Z','重复录入')`).run()
    const patch = await app.inject({ method: 'PATCH', url: '/api/v1/labor-entries/lb-x', payload: { amount: 100 } })
    expect(patch.statusCode).toBe(409)
    expect(patch.json().error.code).toBe('ENTRY_VOIDED')
  })
})