import { describe, it, expect, beforeEach } from 'vitest'
import { purchaseService } from './purchaseService'
import { materialService } from './materialService'
import { db } from '@/database'
import type { Material, PurchaseOrder, PurchaseOrderItem, Project } from '@/models'

const PID = 'prj_po_test'
const SID = 'sup_po_test'

async function seedProject() {
  await db.projects.put({
    id: PID,
    name: '测试项目',
    code: 'PRJ-PO',
    customer: '某厂区',
    contractor: '鑫海',
    ownerId: 'e1',
    contactIds: [],
    category: 'monitor',
    status: 'building',
    progress: 0,
    startDate: '2026-01-01',
    endDate: '2026-03-01',
    contractAmount: 100_000,
    address: '哈尔滨',
    hourRate: 50,
  } as Project)
}

async function seedMaterial(stock = 0): Promise<Material> {
  return materialService.create({
    code: 'MAT-PO',
    name: '网线',
    category: 'cable',
    unit: '箱',
    stock,
    safeStock: 0,
    unitPrice: 5,
  } as Omit<Material, 'id' | 'createdAt' | 'updatedAt'>)
}

async function seedOrder(matId: string, qty: number) {
  const order = await purchaseService.createWithItems(
    {
      code: 'CG-PO',
      projectId: PID,
      supplierId: SID,
      supplierName: '测试供应商',
      status: 'pending',
      orderDate: '2026-02-01',
      amount: 0,
      approver: '测试员',
    } as Omit<PurchaseOrder, 'id' | 'createdAt' | 'updatedAt' | 'amount'>,
    [{ name: '网线', unit: '箱', quantity: qty, unitPrice: 5, receivedQty: 0, materialId: matId, orderId: '' }],
  )
  const items = await purchaseService.items(order.id)
  return { order, item: items[0] as PurchaseOrderItem }
}

describe('purchaseService.receive 到货自动入库（方向 2 闭环）', () => {
  beforeEach(async () => {
    await Promise.all([
      db.projects.clear(),
      db.materials.clear(),
      db.stockTx.clear(),
      db.orders.clear(),
      db.orderItems.clear(),
      db.costs.clear(),
      db.bomItems.clear(),
    ])
    await seedProject()
  })

  it('增量到货自动生成进货流水并增加库存，采购单状态 pending → partial → received', async () => {
    const mat = await seedMaterial(0)
    const { order, item } = await seedOrder(mat.id, 10)

    // 第一次到货 4 件
    await purchaseService.receive(order.id, item.id, 4)

    let m = await materialService.get(mat.id)
    expect(m?.stock).toBe(4)

    let txs = await materialService.transactions(mat.id, 'in')
    expect(txs).toHaveLength(1)
    expect(txs[0].purchaseOrderId).toBe(order.id)
    expect(txs[0].purchaseItemId).toBe(item.id)
    expect(txs[0].quantity).toBe(4)

    let o = await db.orders.get(order.id)
    expect(o?.status).toBe('partial')
    let oi = await db.orderItems.get(item.id)
    expect(oi?.receivedQty).toBe(4)

    // 第二次到货 10 件：封顶到 10，增量 delta = 6
    await purchaseService.receive(order.id, item.id, 10)

    m = await materialService.get(mat.id)
    expect(m?.stock).toBe(10)

    txs = await materialService.transactions(mat.id, 'in')
    expect(txs).toHaveLength(2)

    o = await db.orders.get(order.id)
    expect(o?.status).toBe('received')
    oi = await db.orderItems.get(item.id)
    expect(oi?.receivedQty).toBe(10)
  })

  it('已足额到货后再 receive（delta=0）不重复生成入库流水、不动库存', async () => {
    const mat = await seedMaterial(0)
    const { order, item } = await seedOrder(mat.id, 10)

    await purchaseService.receive(order.id, item.id, 10)
    expect((await materialService.get(mat.id))?.stock).toBe(10)
    expect((await materialService.transactions(mat.id, 'in'))).toHaveLength(1)

    // 超额到货：receivedQty 已封顶，delta = 0 → 幂等
    await purchaseService.receive(order.id, item.id, 5)

    const m = await materialService.get(mat.id)
    expect(m?.stock).toBe(10)
    const txs = await materialService.transactions(mat.id, 'in')
    expect(txs).toHaveLength(1)
  })

  it('明细未关联物料（materialId 为空）时到货不生成库存流水', async () => {
    const order = await purchaseService.createWithItems(
      {
        code: 'CG-PO2',
        projectId: PID,
        supplierName: '测试供应商',
        status: 'pending',
        orderDate: '2026-02-01',
        amount: 0,
        approver: '测试员',
      } as Omit<PurchaseOrder, 'id' | 'createdAt' | 'updatedAt' | 'amount'>,
      [{ name: '服务', unit: '次', quantity: 3, unitPrice: 100, receivedQty: 0, orderId: '' }],
    )
    const items = await purchaseService.items(order.id)
    await purchaseService.receive(order.id, items[0].id, 3)
    expect(await db.stockTx.count()).toBe(0)
    expect((await db.orders.get(order.id))?.status).toBe('received')
  })
})

describe('materialService.removeTx 删除采购入库流水回滚（方向 2 闭环）', () => {
  beforeEach(async () => {
    await Promise.all([
      db.projects.clear(),
      db.materials.clear(),
      db.stockTx.clear(),
      db.orders.clear(),
      db.orderItems.clear(),
      db.costs.clear(),
      db.bomItems.clear(),
    ])
    await seedProject()
  })

  it('整单回滚：删除入库流水后库存、到货量、采购单状态全部复位', async () => {
    const mat = await seedMaterial(0)
    const { order, item } = await seedOrder(mat.id, 10)
    await purchaseService.receive(order.id, item.id, 10)

    const txs = await materialService.transactions(mat.id, 'in')
    expect(txs).toHaveLength(1)
    await materialService.removeTx(txs[0].id)

    expect((await materialService.get(mat.id))?.stock).toBe(0)
    expect((await db.orderItems.get(item.id))?.receivedQty).toBe(0)
    expect((await db.orders.get(order.id))?.status).toBe('pending')
    expect(await db.stockTx.count()).toBe(0)
  })

  it('部分回滚：删一笔入库流水后剩余到货量>0，采购单状态退为 partial', async () => {
    const mat = await seedMaterial(0)
    const { order, item } = await seedOrder(mat.id, 10)
    // 分两笔到货：6 + 4，receivedQty=10 → received
    await purchaseService.receive(order.id, item.id, 6)
    await purchaseService.receive(order.id, item.id, 6) // 封顶，delta=4

    const txs = await materialService.transactions(mat.id, 'in')
    expect(txs).toHaveLength(2)
    const first = txs.find((t) => t.quantity === 6)!
    await materialService.removeTx(first.id)

    expect((await materialService.get(mat.id))?.stock).toBe(4)
    expect((await db.orderItems.get(item.id))?.receivedQty).toBe(4)
    expect((await db.orders.get(order.id))?.status).toBe('partial')
  })
})
