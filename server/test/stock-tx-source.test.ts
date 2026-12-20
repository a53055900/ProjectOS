import { beforeEach, afterEach, it, expect, describe } from 'vitest'
import { createRequire } from 'node:module'
import Database from 'better-sqlite3'
import Fastify from 'fastify'
import { randomUUID } from 'node:crypto'
import { SCHEMA_SQL } from '../src/db/schema'
import { registerStockRoutes } from '../src/routes/stock'
import { registerResourceRoutes } from '../src/routes/resources'

const require = createRequire(import.meta.url)
const registerBusiness = require('../patches/business.cjs')

/**
 * 流水来源校验（r200）
 * POST /api/v1/stock-tx 不允许凭空造流水：要么挂在真实单据下，要么是盘点调整。
 */
let db: Database.Database
let app: ReturnType<typeof Fastify>

beforeEach(async () => {
  db = new Database(':memory:')
  db.exec(SCHEMA_SQL)
  db.exec(`
    INSERT INTO materials (id,code,name,unit,stock,unitPrice) VALUES ('m','CAM','相机','台',20,300);
    INSERT INTO projects (id,name,status) VALUES ('p','现场','active');
    INSERT INTO projects (id,name,status) VALUES ('p2','另一个现场','active');
  `)
  app = Fastify()
  app.addHook('onRequest', async (req) => {
    Object.assign(req, { workspace: { id: 'legacy', db }, session: { username: 'local', role: 'admin' } })
  })
  await registerBusiness(app)
  await registerStockRoutes(app)
  await registerResourceRoutes(app)
})

afterEach(async () => {
  await app.close()
  db.close()
})

const tx = (body: object) =>
  app.inject({ method: 'POST', url: '/api/v1/stock-tx', payload: body, headers: { 'idempotency-key': randomUUID() } })

const doc = (kind: string, projectId = 'p') =>
  app.inject({
    method: 'POST',
    url: '/api/v1/stock-docs/post',
    payload: { kind, txType: kind === 'in' ? 'in' : 'out', sourceType: 'manual', projectId, date: '2026-12-20', lines: [{ materialId: 'm', quantity: 2, unitPrice: 300 }] },
    headers: { 'idempotency-key': randomUUID() },
  })

const txCount = () => db.prepare('SELECT COUNT(*) FROM stockTx').pluck().get() as number

describe('库存流水必须有单据来源（r200）', () => {
  it('没有 docId 又不走盘点 → 409 且不落库', async () => {
    const res = await tx({ materialId: 'm', type: 'out', quantity: 5, unitPrice: 300 })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe('TX_REQUIRES_DOC')
    expect(txCount()).toBe(0)
    expect(db.prepare('SELECT stock FROM materials WHERE id=?').pluck().get('m')).toBe(20)
  })

  it('docId 指向不存在的单据 → 409', async () => {
    const res = await tx({ materialId: 'm', type: 'out', quantity: 5, docId: 'sdc_not_exist' })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe('TX_DOC_NOT_FOUND')
    expect(txCount()).toBe(0)
  })

  it('挂在有效单据下可以建流水（正常链路不受影响）', async () => {
    const created = await doc('in')
    expect(created.statusCode).toBe(200)
    const body = created.json() as { data?: { id?: string }; id?: string }
    const docId = body.data?.id ?? body.id ?? ''
    expect(docId).toBeTruthy()

    const res = await tx({ id: `stx_${randomUUID()}`, materialId: 'm', type: 'in', quantity: 1, unitPrice: 300, date: '2026-12-20', operator: '测试', docId, origin: 'doc' })
    expect([200, 201]).toContain(res.statusCode)
  })

  it('盘点调整走 origin=manual + 盘点备注，允许无单据', async () => {
    const res = await tx({ id: `stx_${randomUUID()}`, materialId: 'm', type: 'out', quantity: 1, unitPrice: 0, date: '2026-12-20', operator: '盘点', toWhere: '盘点调整', origin: 'manual', remark: '盘点盘亏：账面 20 → 实盘 19' })
    expect([200, 201]).toContain(res.statusCode)
  })

  it('单据已作废 → 409，不能再挂流水', async () => {
    const created = await doc('in')
    const body = created.json() as { data?: { id?: string }; id?: string }
    const docId = body.data?.id ?? body.id ?? ''
    const v = await app.inject({ method: 'POST', url: '/api/v1/stock-docs/void', payload: { id: docId, reason: '测试' }, headers: { 'idempotency-key': randomUUID() } })
    expect(v.statusCode).toBe(200)
    const res = await tx({ materialId: 'm', type: 'in', quantity: 1, docId, origin: 'doc' })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe('TX_DOC_VOIDED')
  })
})