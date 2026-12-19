import { describe, expect, it } from 'vitest'
import { computeAccount, computeProjectDetail } from './laborService'
import type { LaborEntry, Subcontractor } from '@/models'

/**
 * 分包结算口径回归（95+ 方案 C1）
 *
 * 历史 bug：把「结算确认」当成和「进度确认」同类的增量直接相加，
 * 录了进度 6 万 + 终价 10 万，应付被算成 16 万。
 * 正确：终价是项目累计总价，覆盖此前进度，只新增 4 万。
 */

function entry(patch: Partial<LaborEntry> & Pick<LaborEntry, 'type' | 'amount'>): LaborEntry {
  return {
    id: `lb_${Math.random().toString(36).slice(2, 8)}`,
    subcontractorId: 'sc_a',
    projectId: 'prj_a',
    date: '2026-12-01',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...patch,
  } as LaborEntry
}

const sub: Subcontractor = {
  id: 'sc_a',
  name: '张班组',
  kind: '班组',
  trade: '综合布线',
  projectId: 'prj_a',
  settleMode: '按进度',
  unitPrice: 0,
  contractAmount: 0,
  startDate: '2026-11-01',
  status: '合作中',
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
} as Subcontractor

describe('computeProjectDetail / 结算确认是累计终价', () => {
  it('进度 6 万 + 终价 10 万 = 应付 10 万，不是 16 万', () => {
    const list = [
      entry({ type: '进度确认', amount: 60000, date: '2026-11-10' }),
      entry({ type: '结算确认', amount: 100000, date: '2026-12-01' }),
    ]
    const d = computeProjectDetail('prj_a', list)
    expect(d.progress).toBe(60000)
    expect(d.settledTotal).toBe(100000)
    expect(d.confirmed).toBe(100000)
    expect(d.payable).toBe(100000)
  })

  it('终价之后又报的进度算增补', () => {
    const list = [
      entry({ type: '进度确认', amount: 60000, date: '2026-11-10' }),
      entry({ type: '结算确认', amount: 100000, date: '2026-12-01' }),
      entry({ type: '进度确认', amount: 5000, date: '2026-12-10' }),
    ]
    const d = computeProjectDetail('prj_a', list)
    expect(d.confirmed).toBe(105000)
  })

  it('终价下调留负向调整', () => {
    const list = [
      entry({ type: '进度确认', amount: 60000, date: '2026-11-10' }),
      entry({ type: '结算确认', amount: 55000, date: '2026-12-01' }),
    ]
    expect(computeProjectDetail('prj_a', list).confirmed).toBe(55000)
  })

  it('只有进度确认时按进度合计', () => {
    const list = [
      entry({ type: '进度确认', amount: 30000, date: '2026-11-10' }),
      entry({ type: '进度确认', amount: 20000, date: '2026-11-20' }),
    ]
    expect(computeProjectDetail('prj_a', list).confirmed).toBe(50000)
  })
})

describe('computeAccount / 跨项目与付款', () => {
  it('同一分包商两个项目各自结算，互不覆盖；付款只减总额', () => {
    const list = [
      entry({ type: '进度确认', amount: 60000, projectId: 'prj_a' }),
      entry({ type: '结算确认', amount: 100000, projectId: 'prj_a', date: '2026-12-01' }),
      entry({ type: '结算确认', amount: 80000, projectId: 'prj_b', date: '2026-12-02' }),
    ]
    const acc = computeAccount(sub, list)
    expect(acc.payable).toBe(180000)
    expect(acc.projects).toHaveLength(2)
  })

  it('付 6 万 + 扣 0.01 后再付 39999.99，余额归零', () => {
    const list = [
      entry({ type: '结算确认', amount: 100000, date: '2026-12-01' }),
      entry({ type: '扣款', amount: 0.01, date: '2026-12-02' }),
      entry({ type: '付款', amount: 60000, date: '2026-12-03' }),
      entry({ type: '付款', amount: 39999.99, date: '2026-12-04' }),
    ]
    const acc = computeAccount(sub, list)
    expect(acc.payable).toBe(99999.99)
    expect(acc.paid).toBe(99999.99)
    expect(acc.due).toBe(0)
  })

  it('同日多条按创建时间定先后', () => {
    const list = [
      entry({ type: '结算确认', amount: 100000, date: '2026-12-01', createdAt: '2026-12-01T09:00:00.000Z' }),
      entry({ type: '进度确认', amount: 20000, date: '2026-12-01', createdAt: '2026-12-01T10:00:00.000Z' }),
    ]
    expect(computeProjectDetail('prj_a', list).confirmed).toBe(120000)
  })
})