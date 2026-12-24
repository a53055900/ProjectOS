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
/**
 * 日结工（2026-12 r227）：
 * 一人跨两个项目各记工日，出勤天数要分别统计，金额按「工日 × 单价」进各自项目；
 * 结算确认是金额覆盖，但不能把出勤天数抹掉——人确实干了那么多天。
 */
describe('日结工 / 工日与跨项目', () => {
  const daySub = { ...sub, id: 'sc_day', kind: '个人', settleMode: '按工日', unitPrice: 320, projectId: 'prj_a' } as Subcontractor

  it('同一人两个项目，工日分别统计且合计正确', () => {
    const list = [
      entry({ subcontractorId: 'sc_day', projectId: 'prj_a', type: '进度确认', amount: 640, days: 2, date: '2026-12-01' }),
      entry({ subcontractorId: 'sc_day', projectId: 'prj_a', type: '进度确认', amount: 320, days: 1, date: '2026-12-02' }),
      entry({ subcontractorId: 'sc_day', projectId: 'prj_b', type: '进度确认', amount: 960, days: 3, date: '2026-12-03' }),
    ]
    const acc = computeAccount(daySub, list)
    const a = acc.projects.find((p) => p.projectId === 'prj_a')!
    const b = acc.projects.find((p) => p.projectId === 'prj_b')!
    expect(a.days).toBe(3)
    expect(a.payable).toBe(960)
    expect(b.days).toBe(3)
    expect(b.payable).toBe(960)
    expect(acc.days).toBe(6)
    expect(acc.payable).toBe(1920)
  })

  it('结算确认覆盖金额，但出勤工日不跟着被覆盖', () => {
    const list = [
      entry({ subcontractorId: 'sc_day', projectId: 'prj_a', type: '进度确认', amount: 960, days: 3, date: '2026-12-01' }),
      entry({ subcontractorId: 'sc_day', projectId: 'prj_a', type: '结算确认', amount: 1000, date: '2026-12-05' }),
    ]
    const d = computeProjectDetail('prj_a', list)
    expect(d.confirmed).toBe(1000)   // 金额被终价覆盖
    expect(d.days).toBe(3)           // 工日照实记 3 天
  })

  it('付款和扣款不带工日，不计入出勤', () => {
    const list = [
      entry({ subcontractorId: 'sc_day', type: '进度确认', amount: 320, days: 1, date: '2026-12-01' }),
      entry({ subcontractorId: 'sc_day', type: '付款', amount: 320, date: '2026-12-02' }),
      entry({ subcontractorId: 'sc_day', type: '扣款', amount: 20, date: '2026-12-03' }),
    ]
    expect(computeAccount(daySub, list).days).toBe(1)
  })

  it('没填工日的老流水按 0 算，不影响金额', () => {
    const list = [entry({ subcontractorId: 'sc_day', type: '进度确认', amount: 800, date: '2026-11-01' })]
    const acc = computeAccount(daySub, list)
    expect(acc.days).toBe(0)
    expect(acc.payable).toBe(800)
  })
})
