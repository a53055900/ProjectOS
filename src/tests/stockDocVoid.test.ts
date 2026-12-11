import { describe, it, expect, beforeEach } from 'vitest'
import { stockDocService } from '@/services/stockDocService'
import { materialService } from '@/services/materialService'
import { db } from '@/database'
import type { Material } from '@/models'

/**
 * 库存单据作废（红冲）行为测试
 *
 * 业务约定：库存变动一律挂在单据上，作废不删除单据，而是生成反向流水把库存冲平，
 * 单据留 voidedAt / voidedBy / voidReason 三个痕迹，保证「每件库存怎么来的」可追溯。
 */
async function makeMaterial(stock: number): Promise<Material> {
  return materialService.create({
    name: '测试摄像头',
    spec: '400万 / POE',
    unit: '台',
    category: '监控设备',
    stock,
    price: 320,
    minStock: 2,
  } as Omit<Material, 'id' | 'createdAt' | 'updatedAt'>)
}

async function stockOf(id: string): Promise<number> {
  const m = await db.materials.get(id)
  return m?.stock ?? -1
}

describe('stockDocService.voidDoc', () => {
  beforeEach(async () => {
    await db.stockDocs.clear()
    await db.stockTx.clear()
    await db.materials.clear()
  })

  it('入库单作废：库存回滚、生成反向流水、单据留痕但不删除', async () => {
    const mat = await makeMaterial(0)
    const doc = await stockDocService.create({
      kind: 'in',
      txType: 'in',
      sourceType: 'manual',
      date: '2026-12-11',
      operator: '张三',
      lines: [{ materialId: mat.id, materialName: mat.name, quantity: 5, unitPrice: 320 }],
    })

    expect(await stockOf(mat.id)).toBe(5)
    expect(doc.amount).toBe(1600)
    expect(doc.code.startsWith('RK-')).toBe(true)

    const voided = await stockDocService.voidDoc(doc.id, { operator: '李四', reason: '入库数量录错' })
    expect(voided.voidedAt).toBeTruthy()
    expect(voided.voidedBy).toBe('李四')
    expect(voided.voidReason).toBe('入库数量录错')

    // 库存被冲平
    expect(await stockOf(mat.id)).toBe(0)

    // 原单据仍在库里
    const still = await db.stockDocs.get(doc.id)
    expect(still).toBeTruthy()

    // 反向流水：一条 out，origin=void，挂在原单据下
    const txs = await db.stockTx.where('materialId').equals(mat.id).toArray()
    const reverse = txs.filter((t) => t.origin === 'void')
    expect(reverse).toHaveLength(1)
    expect(reverse[0]!.type).toBe('out')
    expect(reverse[0]!.quantity).toBe(5)
    expect(reverse[0]!.docId).toBe(doc.id)
    expect(reverse[0]!.remark).toContain(doc.code)
  })

  it('出库单作废：库存回补', async () => {
    const mat = await makeMaterial(10)
    const doc = await stockDocService.create({
      kind: 'out',
      txType: 'issue',
      sourceType: 'manual',
      date: '2026-12-11',
      operator: '张三',
      employeeName: '王五',
      purpose: '现场安装',
      lines: [{ materialId: mat.id, materialName: mat.name, quantity: 3, unitPrice: 320 }],
    })
    expect(await stockOf(mat.id)).toBe(7)

    await stockDocService.voidDoc(doc.id, { operator: '张三' })
    expect(await stockOf(mat.id)).toBe(10)
  })

  it('重复作废被拒绝，且不会二次冲账', async () => {
    const mat = await makeMaterial(0)
    const doc = await stockDocService.create({
      kind: 'in',
      txType: 'in',
      sourceType: 'manual',
      date: '2026-12-11',
      operator: '张三',
      lines: [{ materialId: mat.id, materialName: mat.name, quantity: 2, unitPrice: 100 }],
    })
    await stockDocService.voidDoc(doc.id)
    expect(await stockOf(mat.id)).toBe(0)

    await expect(stockDocService.voidDoc(doc.id)).rejects.toThrow(/已作废/)
    expect(await stockOf(mat.id)).toBe(0)
  })

  it('单据明细为空时拒绝建单', async () => {
    await expect(
      stockDocService.create({
        kind: 'in',
        txType: 'in',
        sourceType: 'manual',
        date: '2026-12-11',
        operator: '张三',
        lines: [],
      }),
    ).rejects.toThrow(/至少需要一条有效明细/)
  })
})