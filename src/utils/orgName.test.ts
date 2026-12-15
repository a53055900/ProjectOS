import { describe, expect, it } from 'vitest'
import { ORG_NAME_MAX, sanitizeOrgName } from '@/utils/orgName'

describe('sanitizeOrgName', () => {
  it('去首尾空格并压缩中间空白', () => {
    expect(sanitizeOrgName('  天讯未来科技开发有限公司  ')).toBe('天讯未来科技开发有限公司')
    expect(sanitizeOrgName('天讯未来　科技开发有限公司')).toBe('天讯未来 科技开发有限公司')
  })

  it('空串 / 单字 / 超长返回 null', () => {
    expect(sanitizeOrgName('')).toBeNull()
    expect(sanitizeOrgName('   ')).toBeNull()
    expect(sanitizeOrgName('天')).toBeNull()
    expect(sanitizeOrgName('天'.repeat(ORG_NAME_MAX + 1))).toBeNull()
  })

  it('边界长度可用', () => {
    expect(sanitizeOrgName('天讯')).toBe('天讯')
    expect(sanitizeOrgName('天'.repeat(ORG_NAME_MAX))).toHaveLength(ORG_NAME_MAX)
  })
})