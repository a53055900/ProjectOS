import { describe, it, expect } from 'vitest'
import { buildReportFilename, toCSV } from './exporters'

describe('exporters 报表导出', () => {
  it('buildReportFilename 含报表名与日期时分', () => {
    const f = buildReportFilename('员工花名册')
    expect(f).toMatch(/^员工花名册_\d{8}_\d{4}\.xlsx$/)
  })

  it('toCSV 含 BOM 头防乱码', () => {
    const csv = toCSV([{ 姓名: '张三', 年龄: 30 }])
    expect(csv.startsWith('﻿')).toBe(true)
    expect(csv).toContain('姓名,年龄')
    expect(csv).toContain('张三,30')
  })

  it('toCSV 转义含逗号/引号的字段', () => {
    const csv = toCSV([{ 备注: '他说"好",是的' }])
    expect(csv).toContain('"他说""好"",是的"')
  })

  it('toCSV 空数组返回空串', () => expect(toCSV([])).toBe(''))
})
