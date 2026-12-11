import { describe, it, expect } from 'vitest'
import * as XLSX from 'xlsx'
import { sanitizeRow, safeReadWorkbook, safeSheetToJson } from './safeXlsx'
import { LIMITS } from '@/constants/limits'

const has = (o: Record<string, unknown>, k: string) => Object.prototype.hasOwnProperty.call(o, k)

describe('safeXlsx 安全解析（SEC-1 防御纵深）', () => {
  it('sanitizeRow 剥离 __proto__/constructor/prototype 键', () => {
    const dirty = { name: 'a', __proto__: { polluted: 'x' }, constructor: 'evil', prototype: 1 }
    const clean = sanitizeRow(dirty)
    expect(has(clean, '__proto__')).toBe(false)
    expect(has(clean, 'constructor')).toBe(false)
    expect(has(clean, 'prototype')).toBe(false)
    expect(clean.name).toBe('a')
  })

  it('sanitizeRow 递归清理嵌套对象与数组', () => {
    const dirty = { a: { __proto__: { x: 1 } }, b: [{ __proto__: { y: 2 } }] }
    const clean = sanitizeRow(dirty)
    expect(has(clean.a as Record<string, unknown>, '__proto__')).toBe(false)
    expect(has((clean.b as unknown as Record<string, unknown>[])[0], '__proto__')).toBe(false)
  })

  it('safeSheetToJson 剥离危险键', () => {
    const ws = XLSX.utils.json_to_sheet([{ name: 'a', __proto__: 'bad' } as Record<string, unknown>])
    const rows = safeSheetToJson(ws)
    expect(rows).toHaveLength(1)
    expect(has(rows[0] as Record<string, unknown>, '__proto__')).toBe(false)
    expect((rows[0] as Record<string, unknown>).name).toBe('a')
  })

  it('safeReadWorkbook 拒绝超大文件', async () => {
    const big = new File([new Uint8Array(LIMITS.EXCEL_IMPORT_MAX_BYTES + 10)], 'big.xlsx')
    await expect(safeReadWorkbook(big)).rejects.toThrow(/上限/)
  })

  it('端到端：含 __proto__ 的恶意 xlsx 导入后被清理', async () => {
    const ws = XLSX.utils.json_to_sheet([{ name: '设备A', __proto__: 'polluted' } as Record<string, unknown>])
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, '设备库存')
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
    const file = new File([buf], 'evil.xlsx')
    const parsed = await safeReadWorkbook(file)
    const rows = safeSheetToJson(parsed.Sheets['设备库存'])
    expect(has(rows[0] as Record<string, unknown>, '__proto__')).toBe(false)
    expect((rows[0] as Record<string, unknown>).name).toBe('设备A')
  })
})
