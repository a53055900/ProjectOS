import { describe, expect, it } from 'vitest'
import { reconcileStock } from './stockRecon'

const mat = (id: string, stock: number) => ({ id, code: id, name: `物料${id}`, unit: '个', stock })

describe('账实对账（05 包）', () => {
  it('档案与流水一致时不进差异清单', () => {
    const rows = reconcileStock(
      [mat('a', 10)],
      [{ materialId: 'a', type: 'in', quantity: 10, toWhere: 'MAIN', docId: 'd1' }],
    )
    expect(rows).toEqual([])
  })

  it('调拨不动总量，领用才减；差额与建议同时给出', () => {
    const rows = reconcileStock(
      [mat('a', 12)],
      [
        { materialId: 'a', type: 'in', quantity: 10, toWhere: 'MAIN', docId: 'd1' },
        { materialId: 'a', type: 'transfer', quantity: 6, toWhere: 'PROJ:p1' },
        { materialId: 'a', type: 'issue', quantity: 6, toWhere: 'CONSUME', projectId: 'p1' },
      ],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].ledger).toBe(4)
    expect(rows[0].diff).toBe(8)
    expect(rows[0].advice).toContain('盘点单调减')
  })

  it('入库没有单据要单独提示补单', () => {
    const rows = reconcileStock(
      [mat('b', 2)],
      [{ materialId: 'b', type: 'in', quantity: 2, toWhere: 'MAIN' }],
    )
    expect(rows[0].diff).toBe(0)
    expect(rows[0].noDoc).toBe(1)
    expect(rows[0].advice).toContain('补建入库单')
  })

  it('没有仓位维度的老流水不计结存，但会标出来', () => {
    const rows = reconcileStock(
      [mat('c', 3)],
      [{ materialId: 'c', type: 'out', quantity: 3, toWhere: '某工地' }],
    )
    expect(rows[0].ledger).toBe(0)
    expect(rows[0].missing).toBe(1)
    expect(rows[0].advice).toContain('没有仓位')
  })

  it('流水结存为负时提示补齐历史入库', () => {
    const rows = reconcileStock(
      [mat('d', 0)],
      [{ materialId: 'd', type: 'issue', quantity: 1, toWhere: 'CONSUME', projectId: 'p1' }],
    )
    expect(rows[0].ledger).toBe(-1)
    expect(rows[0].advice).toContain('补齐历史入库')
  })
})