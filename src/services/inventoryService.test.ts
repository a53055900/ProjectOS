import { describe, it, expect, beforeEach } from 'vitest'
import { inventoryService, warehouseQuantity } from './inventoryService'
import { materialService } from './materialService'
import { db } from '@/database'
import type { Material, Project } from '@/models'

const PID = 'prj_stock_test'

async function seedProject() {
  await db.projects.put({
    id: PID,
    name: '进销存测试项目',
    code: 'PRJ-STK',
    customer: '某局',
    contractor: '天讯未来',
    ownerId: 'e1',
    contactIds: [],
    category: 'monitor',
    status: 'building',
    progress: 0,
    startDate: '2026-01-01',
    endDate: '2026-03-01',
    contractAmount: 100_000,
    address: '绥化',
    hourRate: 50,
  } as Project)
}

async function seedMaterial(price = 100): Promise<Material> {
  return materialService.create({
    code: 'MAT-STK',
    name: '摄像机',
    category: '设备',
    unit: '台',
    stock: 0,
    safeStock: 0,
    unitPrice: price,
    barcode: '6900000000001',
    enabled: true,
  } as Omit<Material, 'id' | 'createdAt' | 'updatedAt'>)
}

const qty = (wh: string, mid: string) => inventoryService.qtyIn(wh, mid)

describe('库存进销存：采购入库 → 调拨 → 领用 → 退库 → 归零', () => {
  beforeEach(async () => {
    await Promise.all([
      db.stockTx.clear(),
      db.stockDocs.clear(),
      db.materials.clear(),
      db.devices.clear(),
      db.costs.clear(),
      db.projects.clear(),
    ])
    await seedProject()
  })

  it('入库 10 台后大库有 10 台，且均价按加权平均摊平', async () => {
    const m = await seedMaterial(100)
    await inventoryService.receive({ lines: [{ materialId: m.id, quantity: 10, unitPrice: 300 }], operator: '测试' })
    const fresh = await db.materials.get(m.id)
    expect(fresh?.stock).toBe(10)
    // 原 0 台，进 10 台 @300 → 均价 300
    expect(fresh?.unitPrice).toBe(300)
    expect(await qty('MAIN', m.id)).toBe(10)
  })

  it('调拨不改变公司总库存，只把货挪进项目仓', async () => {
    const m = await seedMaterial()
    await inventoryService.receive({ lines: [{ materialId: m.id, quantity: 10, unitPrice: 300 }], operator: '测试' })
    await inventoryService.transfer({ projectId: PID, lines: [{ materialId: m.id, quantity: 6 }], operator: '测试' })

    const fresh = await db.materials.get(m.id)
    expect(fresh?.stock).toBe(10) // 总量守恒
    expect(await qty('MAIN', m.id)).toBe(4) // 大库只剩 4
    expect(await qty(`PROJ:${PID}`, m.id)).toBe(6)
    const main = await inventoryService.mainBalances()
    expect(main.find((r) => r.materialId === m.id)?.qty).toBe(4)
  })

  it('项目领用才减总库存并结转成本；退库是搬仓、不增总量', async () => {
    const m = await seedMaterial()
    await inventoryService.receive({ lines: [{ materialId: m.id, quantity: 10, unitPrice: 300 }], operator: '测试' })
    await inventoryService.transfer({ projectId: PID, lines: [{ materialId: m.id, quantity: 8 }], operator: '测试' })
    await inventoryService.issue({ projectId: PID, lines: [{ materialId: m.id, quantity: 5 }], operator: '测试' })
    expect((await db.materials.get(m.id))?.stock).toBe(5) // 10 - 5
    expect(await qty(`PROJ:${PID}`, m.id)).toBe(3) // 8 - 5

    await inventoryService.returnToMain({ projectId: PID, lines: [{ materialId: m.id, quantity: 3 }], operator: '测试' })
    // 退库是搬仓不是入库：总库存不再累加，仍是领用后的 5
    expect((await db.materials.get(m.id))?.stock).toBe(5)
    expect(await qty(`PROJ:${PID}`, m.id)).toBe(0) // 项目仓归零
  })

  it('超量出库会被拦下，报错里带可用量', async () => {
    const m = await seedMaterial()
    await inventoryService.receive({ lines: [{ materialId: m.id, quantity: 2, unitPrice: 100 }], operator: '测试' })
    await expect(
      inventoryService.transfer({ projectId: PID, lines: [{ materialId: m.id, quantity: 5 }], operator: '测试' }),
    ).rejects.toThrow(/只有 2/)
  })

  it('项目有余料时归档被拒绝，清算后可以归档', async () => {
    const m = await seedMaterial()
    await inventoryService.receive({ lines: [{ materialId: m.id, quantity: 10, unitPrice: 300 }], operator: '测试' })
    await inventoryService.transfer({ projectId: PID, lines: [{ materialId: m.id, quantity: 4 }], operator: '测试' })

    const check = await inventoryService.archiveCheck(PID)
    expect(check.zero).toBe(false)
    expect(check.rows).toHaveLength(1)

    await inventoryService.liquidate(PID, { mode: 'return', operator: '测试' })
    const after = await inventoryService.archiveCheck(PID)
    expect(after.zero).toBe(true)
    expect(await qty('MAIN', m.id)).toBe(10) // 全部退回大库
  })

  it('材料申请不动库存，仓库分两次实发（部分出库）后申请完成', async () => {
    const m = await seedMaterial(300)
    await inventoryService.receive({ lines: [{ materialId: m.id, quantity: 10, unitPrice: 300 }], operator: '测试' })

    const req = await inventoryService.requestMaterials({
      projectId: PID,
      lines: [{ materialId: m.id, quantity: 8 }],
      operator: '项目负责人',
      purpose: '8 个点位',
    })
    // 申请阶段：一张流水都不能有，库存必须原封不动
    expect((await db.stockTx.toArray()).filter((t) => t.docId === req.id)).toHaveLength(0)
    expect(await qty('MAIN', m.id)).toBe(10)
    let row = (await inventoryService.materialRequests(PID)).find((r) => r.doc.id === req.id)
    expect(row?.status).toBe('pending')
    expect(row?.remaining).toBe(8)

    // 实发 5 台：大库 -5、项目仓 +5，总量不变
    await inventoryService.issueByRequest(req.id, { lines: [{ materialId: m.id, quantity: 5 }], operator: '库管' })
    row = (await inventoryService.materialRequests(PID)).find((r) => r.doc.id === req.id)
    expect(row?.issued).toBe(5)
    expect(row?.remaining).toBe(3)
    expect(row?.status).toBe('partial')
    expect(await qty('MAIN', m.id)).toBe(5)
    expect(await qty(`PROJ:${PID}`, m.id)).toBe(5)
    expect((await db.materials.get(m.id))?.stock).toBe(10)

    // 补发 3 台后申请完成
    await inventoryService.issueByRequest(req.id, { lines: [{ materialId: m.id, quantity: 3 }], operator: '库管' })
    row = (await inventoryService.materialRequests(PID)).find((r) => r.doc.id === req.id)
    expect(row?.status).toBe('done')
    expect(row?.remaining).toBe(0)
  })

  it('实发数量不能超过申请剩余数量', async () => {
    const m = await seedMaterial(300)
    await inventoryService.receive({ lines: [{ materialId: m.id, quantity: 10, unitPrice: 300 }], operator: '测试' })
    const req = await inventoryService.requestMaterials({ projectId: PID, lines: [{ materialId: m.id, quantity: 2 }], operator: '项目' })
    await inventoryService.issueByRequest(req.id, { lines: [{ materialId: m.id, quantity: 2 }], operator: '库管' })
    await expect(
      inventoryService.issueByRequest(req.id, { lines: [{ materialId: m.id, quantity: 1 }], operator: '库管' }),
    ).rejects.toThrow(/待发/)
  })

  it('退库登记为待维修时进隔离库存，不占可用库存，也不冲减成本', async () => {
    const m = await seedMaterial(300)
    await inventoryService.receive({ lines: [{ materialId: m.id, quantity: 10, unitPrice: 300 }], operator: '测试' })
    await inventoryService.transfer({ projectId: PID, lines: [{ materialId: m.id, quantity: 4 }], operator: '测试' })
    await inventoryService.issue({ projectId: PID, lines: [{ materialId: m.id, quantity: 2 }], operator: '测试' })

    await inventoryService.returnToMain({
      projectId: PID,
      lines: [{ materialId: m.id, quantity: 2 }],
      operator: '库管',
      condition: 'repair',
    })
    expect(await qty(`PROJ:${PID}`, m.id)).toBe(0)
    expect(await qty('REPAIR', m.id)).toBe(2)
    // 可用大库 = 总库存 8 − 项目 0 − 隔离 2 = 6
    const main = (await inventoryService.mainBalances()).find((r) => r.materialId === m.id)
    expect(main?.qty).toBe(6)
    const quar = await inventoryService.quarantineBalances()
    expect(quar.find((q) => q.materialId === m.id)?.warehouseName).toBe('待维修')
  })

  it('盘点单落单据、留账面与实盘，差异生成调整流水', async () => {
    const m = await seedMaterial(300)
    await inventoryService.receive({ lines: [{ materialId: m.id, quantity: 10, unitPrice: 300 }], operator: '测试' })
    const r = await inventoryService.stocktakeDoc({
      warehouseId: 'MAIN',
      lines: [{ materialId: m.id, realQty: 8, reason: '现场丢件' }],
      operator: '盘点员',
    })
    expect(r.doc?.code.startsWith('PD-')).toBe(true)
    expect(r.rows[0]?.diff).toBe(-2)
    expect(await qty('MAIN', m.id)).toBe(8)
    const detail = r.doc?.lines[0]
    expect(detail?.bookQty).toBe(10)
    expect(detail?.realQty).toBe(8)
    expect(detail?.reason).toBe('现场丢件')
  })

  it('按台物料入库后台账条数与在库数量对平', async () => {
    const m = await seedMaterial(300)
    await inventoryService.receive({ lines: [{ materialId: m.id, quantity: 3, unitPrice: 300 }], operator: '测试' })
    const devices = (await db.devices.toArray()).filter((d) => d.materialId === m.id)
    expect(devices).toHaveLength(3)
    const diff = await inventoryService.deviceDiff()
    expect(diff.find((d) => d.materialId === m.id)).toBeUndefined()
  })

  it('演示链路跑完，项目仓必须是 0', async () => {
    const r = await inventoryService.demoFlow(PID)
    expect(r.steps.length).toBeGreaterThanOrEqual(5)
    expect(await inventoryService.qtyIn(`PROJ:${PID}`, r.materialId)).toBe(0)
    const mat = await db.materials.get(r.materialId)
    // 入库 10、领用 5、退库 3（搬仓不增总量）→ 公司结存 5
    expect(mat?.stock).toBe(5)
  })

  it('报损第一步只进隔离仓：总量不变，大库可用减少，可以再退回大库修好', async () => {
    const m = await seedMaterial(300)
    await inventoryService.receive({ lines: [{ materialId: m.id, quantity: 5, unitPrice: 300 }], operator: '测试' })
    const doc = await inventoryService.scrap({
      lines: [{ materialId: m.id, quantity: 2 }],
      operator: '库管',
    })
    expect(doc.toWhere).toBe('DAMAGED')
    expect(await qty('DAMAGED', m.id)).toBe(2)
    const mat = await db.materials.get(m.id)
    // 搬仓不是出账：公司总库存仍是 5，只是 2 台不再算可用
    expect(mat?.stock).toBe(5)
    expect((await inventoryService.mainBalances()).find((r) => r.materialId === m.id)?.qty).toBe(3)
  })

  it('报废第二步：隔离仓 → 报废点，货出账且不动大库', async () => {
    const m = await seedMaterial(300)
    await inventoryService.receive({ lines: [{ materialId: m.id, quantity: 4, unitPrice: 300 }], operator: '测试' })
    await inventoryService.scrap({ lines: [{ materialId: m.id, quantity: 3 }], operator: '库管' })
    expect(await qty('DAMAGED', m.id)).toBe(3)

    const doc = await inventoryService.scrapFromQuarantine({
      materialId: m.id,
      quantity: 2,
      from: 'DAMAGED',
      operator: '库管',
    })
    expect(doc.toWhere).toBe('SCRAP')
    expect(await qty('DAMAGED', m.id)).toBe(1)
    expect(await qty('SCRAP', m.id)).toBe(2)
    // 只剩 1 台，大库可用不受影响
    expect((await inventoryService.mainBalances()).find((r) => r.materialId === m.id)?.qty).toBe(1)
    // 报废量不能超过隔离库存
    await expect(
      inventoryService.scrapFromQuarantine({ materialId: m.id, quantity: 5, from: 'DAMAGED' }),
    ).rejects.toThrow(/隔离库存/)
    // 按台物料：报废出账同时销台账，不能留着一台「已经不存在的机器」
    const scrapped = (await db.devices.toArray()).filter((d) => d.materialId === m.id && d.status === 'scrapped')
    expect(scrapped).toHaveLength(2)
    expect((await inventoryService.deviceDiff()).find((d) => d.materialId === m.id)).toBeUndefined()
  })

  it('存量补台账：给有实物没建档的设备补齐，并把老台账回填 materialId', async () => {
    const m = await seedMaterial(300)
    // 模拟历史数据：入库 4 台但台账全没建（直接写流水绕过 receive 的自动建档）
    await inventoryService.receive({ lines: [{ materialId: m.id, quantity: 1, unitPrice: 300 }], operator: '测试' })
    await db.devices.clear()
    await inventoryService.receive({ lines: [{ materialId: m.id, quantity: 3, unitPrice: 300 }], operator: '测试' })
    const before = (await db.devices.toArray()).filter((d) => d.materialId === m.id)
    expect(before).toHaveLength(3)

    const res = await inventoryService.backfillDevices()
    const row = res.find((r) => r.materialId === m.id)
    expect(row?.created).toBe(1)
    const after = (await db.devices.toArray()).filter((d) => d.materialId === m.id)
    expect(after).toHaveLength(4)
    // 补建后编码不撞号
    const codes = after.map((d) => d.code)
    expect(new Set(codes).size).toBe(4)
    expect((await inventoryService.deviceDiff()).find((d) => d.materialId === m.id)).toBeUndefined()
  })
})
it('库位摘要按单位分组，线缆和摄像机不得相加', () => {
  expect(warehouseQuantity([{qty: 49.9, unit: '米'}, {qty: 2, unit: '台'}, {qty: 0.1, unit: '米'}])).toBe('50 米、2 台')
})
