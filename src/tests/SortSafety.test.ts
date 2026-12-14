/**
 * 排序健壮性回归测试
 *
 * 事故背景：压测时用接口直建了 3 个项目，没带 startDate / endDate。
 * 项目列表按 endDate 排序时 `a.endDate.localeCompare(...)` 抛 TypeError，
 * 手机和桌面都变成「页面渲染出错 / 重试」——用户看到的就是点进项目、返回后重试。
 *
 * 这里锁住三件事：
 *  1. cmpText / cmpNum 对 null、undefined、数字、日期混合免疫
 *  2. 缺字段的列表能正常排序，不抛异常，长度不变
 *  3. 源码里不再出现裸的 `xx.field.localeCompare(`（由 ESLint 规则同步兜住）
 */
import { describe, expect, it } from 'vitest'
import { cmpNum, cmpText } from '@/utils/sort'
import { clamp } from '@/utils'

describe('cmpText / cmpNum 对脏数据免疫', () => {
  it('null / undefined 不抛，且排在最前', () => {
    expect(() => cmpText(null, undefined)).not.toThrow()
    expect(cmpText(undefined, '2026-01-01')).toBeLessThan(0)
    expect(cmpText('2026-01-01', undefined)).toBeGreaterThan(0)
    expect(cmpText(undefined, undefined)).toBe(0)
  })

  it('中文按拼音序；纯数字串按文本序（与 ISO 日期序一致，不改变既有排序行为）', () => {
    expect(cmpText('安装', '调试')).toBeLessThan(0)
    expect(cmpText('2026-01-02', '2026-01-10')).toBeLessThan(0)
  })

  it('数值缺值当 0，不产生 NaN', () => {
    expect(cmpNum(undefined, 5)).toBe(-5)
    expect(cmpNum('abc', 0)).toBe(0)
    // 注意 Array.sort 会把 undefined 元素固定排到末尾（语言规范），这里用 null 验证 0 值语义
    expect([3, null, 1].sort(cmpNum)).toEqual([null, 1, 3])
  })
})

describe('列表排序不因缺字段崩页', () => {
  const rows = [
    { id: 'a', name: '有日期', endDate: '2026-05-01' },
    { id: 'b', name: '缺日期' },
    { id: 'c', name: '空日期', endDate: '' },
    { id: 'd', name: '再来一个', endDate: '2026-03-01' },
  ]

  it('按 endDate 升序不抛异常', () => {
    const sorted = [...rows].sort((x, y) => cmpText(x.endDate, y.endDate))
    expect(sorted).toHaveLength(4)
    expect(sorted[sorted.length - 1].endDate).toBe('2026-05-01')
  })

  it('按 name 搜索过滤 + 排序同样安全', () => {
    const k = '日期'
    const filtered = rows.filter((p) => [p.name, p.endDate].some((v) => (v ?? '').toLowerCase().includes(k)))
    expect(() => filtered.sort((x, y) => cmpText(x.endDate, y.endDate))).not.toThrow()
    expect(filtered.length).toBe(3)
  })

  it('缺金额的项目用 cmpNum 排序不抛', () => {
    const list = [{ contractAmount: 100 }, {}, { contractAmount: 50 }]
    expect(() => [...list].sort((x, y) => cmpNum(y.contractAmount, x.contractAmount))).not.toThrow()
    expect([...list].sort((x, y) => cmpNum(y.contractAmount, x.contractAmount))[0].contractAmount).toBe(100)
  })
})

describe('进度/金额等展示值兜底', () => {
  it('clamp 遇到缺字段不产出 NaN（卡片曾显示 NaN%）', () => {
    expect(clamp(undefined as unknown as number)).toBe(0)
    expect(clamp(null as unknown as number)).toBe(0)
    expect(clamp(Number.NaN)).toBe(0)
    expect(clamp(120)).toBe(100)
    expect(clamp(-5)).toBe(0)
    expect(clamp(42.6)).toBe(42.6)
  })
})
