import { describe, it, expect, beforeEach } from 'vitest'
import { inventoryService } from './inventoryService'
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
    serialized: true,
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

  it('演示链路跑完，项目仓必须是 0', async () => {
    const r = await inventoryService.demoFlow(PID)
    expect(r.steps.length).toBeGreaterThanOrEqual(5)
    expect(await inventoryService.qtyIn(`PROJ:${PID}`, r.materialId)).toBe(0)
    const mat = await db.materials.get(r.materialId)
    // 入库 10、领用 5、退库 3（搬仓不增总量）→ 公司结存 5
    expect(mat?.stock).toBe(5)
  })
})