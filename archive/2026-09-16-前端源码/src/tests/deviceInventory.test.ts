import { describe, it, expect } from 'vitest'
import { aggregateDeviceInventory, pct } from '@/utils/deviceInventory'
import type { Device } from '@/models'

function makeDev(p: Partial<Device> & { brand: string; model: string; status: Device['status'] }): Device {
  return {
    id: Math.random().toString(36).slice(2),
    code: p.code ?? 'DEV-001',
    name: p.name ?? '设备',
    brand: p.brand,
    model: p.model,
    status: p.status,
    price: p.price ?? 0,
    category: p.category ?? '前端设备',
    createdAt: '',
    updatedAt: '',
    ...p,
  } as Device
}

describe('aggregateDeviceInventory', () => {
  it('空数组返回空', () => {
    expect(aggregateDeviceInventory([])).toEqual([])
  })

  it('单型号按状态正确聚合 库存/安装/剩余/故障/在库', () => {
    const list = [
      makeDev({ brand: '海康', model: 'DS-2CD3T46', status: 'installed' }),
      makeDev({ brand: '海康', model: 'DS-2CD3T46', status: 'accepted' }),
      makeDev({ brand: '海康', model: 'DS-2CD3T46', status: 'debugging' }),
      makeDev({ brand: '海康', model: 'DS-2CD3T46', status: 'stock' }),
      makeDev({ brand: '海康', model: 'DS-2CD3T46', status: 'stock' }),
      makeDev({ brand: '海康', model: 'DS-2CD3T46', status: 'fault' }),
    ]
    const [g] = aggregateDeviceInventory(list)
    expect(g.total).toBe(6)
    expect(g.onSite).toBe(3) // installed+accepted+debugging
    expect(g.stock).toBe(2)
    expect(g.fault).toBe(1)
    expect(g.remaining).toBe(3) // total - onSite
  })

  it('不同品牌 + 型号各自聚合', () => {
    const list = [
      makeDev({ brand: '海康', model: 'A', status: 'installed' }),
      makeDev({ brand: '海康', model: 'A', status: 'installed' }),
      makeDev({ brand: '大华', model: 'B', status: 'stock' }),
    ]
    const res = aggregateDeviceInventory(list)
    expect(res).toHaveLength(2)
    const ha = res.find((g) => g.model === 'A')!
    const db = res.find((g) => g.model === 'B')!
    expect(ha.brand).toBe('海康')
    expect(ha.total).toBe(2)
    expect(ha.onSite).toBe(2)
    expect(db.brand).toBe('大华')
    expect(db.total).toBe(1)
    expect(db.stock).toBe(1)
    expect(db.remaining).toBe(1)
  })

  it('按 total 降序排序', () => {
    const list = [
      makeDev({ brand: 'X', model: 's', status: 'stock' }),
      makeDev({ brand: 'Y', model: 'big', status: 'stock' }),
      makeDev({ brand: 'Y', model: 'big', status: 'stock' }),
      makeDev({ brand: 'Y', model: 'big', status: 'stock' }),
    ]
    const res = aggregateDeviceInventory(list)
    expect(res[0].model).toBe('big')
    expect(res[0].total).toBe(3)
    expect(res[1].total).toBe(1)
  })

  it('报废计入故障且剩余正确', () => {
    const list = [
      makeDev({ brand: 'Z', model: 'C', status: 'installed' }),
      makeDev({ brand: 'Z', model: 'C', status: 'scrapped' }),
    ]
    const [g] = aggregateDeviceInventory(list)
    expect(g.total).toBe(2)
    expect(g.onSite).toBe(1)
    expect(g.fault).toBe(1)
    expect(g.remaining).toBe(1)
  })
})

describe('pct', () => {
  it('正常比例四舍五入', () => {
    expect(pct(1, 3)).toBe(33)
    expect(pct(2, 3)).toBe(67)
  })
  it('除零返回 0', () => {
    expect(pct(5, 0)).toBe(0)
  })
})
