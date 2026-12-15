import { describe, it, expect } from 'vitest'
import { buildMetaRows, buildReportFilename, getExportOrgName, setExportOrgName, toCSV } from './exporters'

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

describe('导出表头补公司名（表格塞不进图片）', () => {
  const filters = [{ label: '项目', value: '绥棱林业局高点监控项目' }]

  it('设置了公司名时，第二行是「出具单位」', () => {
    const rows = buildMetaRows({ title: '员工花名册', generatedAt: '2026-12-15 11:30:00', filters, orgName: '天讯未来科技开发有限公司' })
    expect(rows[0]).toMatchObject({ 报表名称: '员工花名册' })
    expect(rows[1]).toMatchObject({ 报表名称: '出具单位', 生成时间: '天讯未来科技开发有限公司' })
  })

  it('公司名为空时不写空行', () => {
    const rows = buildMetaRows({ title: '设备库存', generatedAt: '2026-12-15 11:30:00', filters })
    expect(rows.some((r) => r.报表名称 === '出具单位')).toBe(false)
    expect(rows[1]).toMatchObject({ 报表名称: '项目' })
  })

  it('公司名缓存可读可写，空白会被清掉', () => {
    setExportOrgName('天讯未来科技开发有限公司')
    expect(getExportOrgName()).toBe('天讯未来科技开发有限公司')
    setExportOrgName('   ')
    expect(getExportOrgName()).toBe('')
  })
})
