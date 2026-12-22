/**
 * 施工工费模板的金额口径。
 *
 * 这张表的取费基数、税金顺序一旦算错，报出去的价格就是错的，
 * 所以口径用「手算一遍」的方式钉死在测试里，而不是只测函数不报错。
 */
import { describe, expect, it } from 'vitest'
import { calcTemplate, SEED_LABOR_TEMPLATE } from './quoteService'

describe('calcTemplate 施工工费模板口径', () => {
  it('内置防爆工费表：16 项小计 12168，取费 2433.6，税金 9% 后含税 15915.74', () => {
    const r = calcTemplate(SEED_LABOR_TEMPLATE)

    expect(SEED_LABOR_TEMPLATE.lines).toHaveLength(16)
    expect(r.lineTotal).toBe(12168)

    // 取费基数都是「分项工费小计」，不累进
    expect(r.feeRows.map((f) => f.amount)).toEqual([608.4, 365.04, 608.4, 851.76])
    expect(r.feeTotal).toBe(2433.6)
    expect(r.netTotal).toBe(14601.6)
    expect(r.tax).toBe(1314.14)
    expect(r.gross).toBe(15915.74)
  })

  it('税金按「分项 + 取费」计取，不是只按分项', () => {
    const only = calcTemplate({ lines: [{ name: 'a', unit: '台', price: 1000 }], fees: [], taxRate: 0.09 })
    const withFee = calcTemplate({
      lines: [{ name: 'a', unit: '台', price: 1000 }],
      fees: [{ name: '管理费', rate: 0.1 }],
      taxRate: 0.09,
    })
    expect(only.tax).toBe(90)
    expect(withFee.netTotal).toBe(1100)
    expect(withFee.tax).toBe(99)
    expect(withFee.gross).toBe(1199)
  })

  it('空表与零税率不产生 NaN', () => {
    const empty = calcTemplate({ lines: [], fees: [], taxRate: 0.09 })
    expect(empty).toMatchObject({ lineTotal: 0, feeTotal: 0, netTotal: 0, tax: 0, gross: 0 })

    const noTax = calcTemplate({ lines: [{ name: 'a', unit: '项', price: 500 }], fees: [], taxRate: 0 })
    expect(noTax.tax).toBe(0)
    expect(noTax.gross).toBe(500)
  })

  it('单价被清空（0）时该项按 0 计，不报错', () => {
    const r = calcTemplate({
      lines: [
        { name: 'a', unit: '台', price: 300 },
        { name: 'b', unit: '台', price: 0 },
      ],
      fees: [{ name: '利润', rate: 0.07 }],
      taxRate: 0.09,
    })
    expect(r.lineTotal).toBe(300)
    expect(r.feeTotal).toBe(21)
    expect(r.gross).toBe(349.89)
  })
})

describe('内置模板内容与用户表格一致', () => {
  it('4 项取费、9% 税金、10 条条款、报价单位为天讯未来', () => {
    expect(SEED_LABOR_TEMPLATE.fees.map((f) => f.name)).toEqual([
      '安全文明施工及措施费',
      '现场管理费',
      '企业管理费',
      '利润',
    ])
    expect(SEED_LABOR_TEMPLATE.fees.map((f) => f.rate)).toEqual([0.05, 0.03, 0.05, 0.07])
    expect(SEED_LABOR_TEMPLATE.taxRate).toBe(0.09)
    expect(SEED_LABOR_TEMPLATE.terms).toHaveLength(10)
    expect(SEED_LABOR_TEMPLATE.company).toBe('天讯未来科技开发有限公司')
  })

  it('16 项分项名称不空、单价为正、都写了工作内容', () => {
    for (const l of SEED_LABOR_TEMPLATE.lines) {
      expect(l.name.trim()).not.toBe('')
      expect(l.price).toBeGreaterThan(0)
      expect((l.content ?? '').trim()).not.toBe('')
    }
  })
})