import { describe, it, expect } from 'vitest'
import {
  money, daysBetween, daysLeft, fmtDate, addDays, isOverdue, clamp, sum, n2,
  percent, relativeDay, makeCode, initials, TODAY,
} from './index'

describe('utils 纯函数', () => {
  it('money(0) => ¥0', () => expect(money(0)).toBe('¥0'))
  it('money 紧凑亿/万', () => {
    expect(money(100_000_000, true)).toBe('1 亿')
    expect(money(10_000, true)).toBe('1 万')
    expect(money(1_234_567, true)).toBe('123.46 万')
  })
  it('money 小数保留', () => expect(money(999.9)).toBe('¥999.9'))
  it('daysBetween 计算天数差', () => expect(daysBetween('2026-01-01', '2026-01-11')).toBe(10))
  it('daysLeft 未来为正', () => expect(daysLeft('2099-01-01')! > 0).toBe(true))
  it('daysLeft 空返回 null', () => expect(daysLeft(undefined)).toBeNull())
  it('fmtDate 空返回 —', () => expect(fmtDate('')).toBe('—'))
  it('fmtDate 格式化', () => expect(fmtDate('2026-03-05')).toBe('2026-03-05'))
  it('addDays 跨月', () => expect(addDays('2026-01-31', 1)).toBe('2026-02-01'))
  it('isOverdue 过去为真', () => expect(isOverdue('2000-01-01')).toBe(true))
  it('isOverdue 空为假', () => expect(isOverdue(undefined)).toBe(false))
  it('clamp 边界', () => {
    expect(clamp(150)).toBe(100)
    expect(clamp(-5)).toBe(0)
    expect(clamp(50)).toBe(50)
  })
  it('sum 忽略非数', () => expect(sum([1, 2, 'x' as never, 3])).toBe(6))
  it('n2 两位小数', () => expect(n2(1.23456)).toBe(1.23))
  it('percent 四舍五入', () => expect(percent(42.6)).toBe('43%'))
  it('relativeDay 今天/明天', () => {
    const today = fmtDate(new Date().toISOString())
    expect(relativeDay(today)).toBe('今天')
    expect(relativeDay(addDays(today, 1))).toBe('明天')
    expect(relativeDay(addDays(today, -1))).toBe('昨天')
  })
  it('makeCode 格式 PRJ-YYYY-005', () => expect(makeCode('PRJ', 5)).toBe(`PRJ-${new Date().getFullYear()}-005`))
  it('initials 中文取末两字', () => expect(initials('哈尔滨')).toBe('尔滨'))
  it('TODAY 返回 YYYY-MM-DD', () => expect(TODAY()).toMatch(/^\d{4}-\d{2}-\d{2}$/))
})
