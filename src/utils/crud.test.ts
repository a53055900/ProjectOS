import { describe, it, expect } from 'vitest'
import { filterRowsByKeyword } from '@/utils/crud'

const rows = [
  { id: '1', name: '张三', code: 'EMP-001', dept: '工程部', meta: { x: 1 } },
  { id: '2', name: '李四', code: 'EMP-002', dept: '设计部', meta: { x: 2 } },
  { id: '3', name: '王五', code: 'EMP-003', dept: '工程部', meta: { x: 3 } },
]

describe('filterRowsByKeyword', () => {
  it('空关键字返回原数组', () => {
    expect(filterRowsByKeyword(rows, '')).toBe(rows)
    expect(filterRowsByKeyword(rows, '   ')).toHaveLength(3)
  })

  it('大小写不敏感且 trim', () => {
    expect(filterRowsByKeyword(rows, '  EMP-001 ').map((r) => r.id)).toEqual(['1'])
    expect(filterRowsByKeyword(rows, '工程部').map((r) => r.id)).toEqual(['1', '3'])
  })

  it('匹配嵌套对象字段应被忽略', () => {
    expect(filterRowsByKeyword(rows, 'x:1')).toHaveLength(0)
    expect(filterRowsByKeyword(rows, '张三').map((r) => r.id)).toEqual(['1'])
  })

  it('限定 searchFields 后只在这些字段内匹配', () => {
    expect(filterRowsByKeyword(rows, '工程部', ['name'])).toHaveLength(0)
    expect(filterRowsByKeyword(rows, '工程部', ['dept']).map((r) => r.id)).toEqual(['1', '3'])
  })

  it('无匹配返回空数组', () => {
    expect(filterRowsByKeyword(rows, '不存在')).toEqual([])
  })
})
