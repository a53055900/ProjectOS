import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/database'
import { materialService } from './materialService'
import { stockDocService } from './stockDocService'

/**
 * 05 / B1：新档零库存，期初库存单独出一张入库单
 *
 * 历史问题：Excel 新建物料可以直接把 stock 写成 10，但没有对应单据，
 * 后来对账时「档案数 10、可识别流水 0」，无法解释差额来自哪里。
 */

beforeEach(async () => {
  await Promise.all([db.materials.clear(), db.stockDocs.clear(), db.stockTx.clear()])
})

const draft = (patch: Record<string, unknown> = {}) => ({
  code: 'WL-T1',
  name: '网络半球摄像机',
  category: '视频监控',
  unit: '台',
  stock: 0,
  safeStock: 0,
  unitPrice: 300,
  refPrice: 300,
  enabled: true,
  ...patch,
})

describe('新建物料的期初库存', () => {
  it('期初 10 件 → 零库存建档 + 一张期初入库单，库存由单据驱动', async () => {
    const m = await materialService.create(draft({ stock: 10 }) as never)
    expect(m.stock).toBe(10) // 返回值是单据过账后的最新档案（10 由期初单驱动，不是直接写进去的）
    const docs = await db.stockDocs.toArray()
    expect(docs).toHaveLength(1)
    expect(docs[0]).toMatchObject({ kind: 'in', purpose: '期初建账', toWhere: 'MAIN' })
    expect(docs[0].lines[0]).toMatchObject({ materialId: m.id, quantity: 10 })
    const after = await db.materials.get(m.id)
    expect(after?.stock).toBe(10)
    expect(after?.unitPrice).toBe(300)
  })

  it('不填期初 → 不生成任何单据', async () => {
    const m = await materialService.create(draft() as never)
    expect(m.stock).toBe(0)
    expect(await db.stockDocs.count()).toBe(0)
  })

  it('期初单落库后，流水能反查回原单', async () => {
    const m = await materialService.create(draft({ stock: 6 }) as never)
    const tx = await db.stockTx.where('materialId').equals(m.id).toArray()
    expect(tx).toHaveLength(1)
    expect(tx[0].quantity).toBe(6)
    const docs = await stockDocService.list()
    expect(docs[0].code.startsWith('RK-')).toBe(true)
    expect(tx[0].remark || '').toBeTruthy()
  })
})