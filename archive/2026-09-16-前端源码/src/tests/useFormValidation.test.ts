import { describe, it, expect } from 'vitest'
import { ref } from 'vue'
import { useFormValidation, required, isPositiveNumber, dateNotBefore } from '@/composables/useFormValidation'

describe('useFormValidation', () => {
  it('required 校验空值/空格/undefined', () => {
    expect(required('名称')('')).toBe('名称不能为空')
    expect(required('名称')('   ')).toBe('名称不能为空')
    expect(required('名称')(undefined)).toBe('名称不能为空')
    expect(required('名称')('摄像机')).toBeUndefined()
  })

  it('isPositiveNumber 校验 <=0 与非法值', () => {
    expect(isPositiveNumber('数量')(0)).toBe('数量需大于 0')
    expect(isPositiveNumber('数量')(-2)).toBe('数量需大于 0')
    expect(isPositiveNumber('数量')('')).toBe('数量需大于 0')
    expect(isPositiveNumber('数量')(3)).toBeUndefined()
  })

  it('dateNotBefore 校验结束日期早于开始日期', () => {
    const rule = dateNotBefore(() => '2026-01-01', '结束日期')
    expect(rule('2025-12-31')).toBe('结束日期不能早于开始日期')
    expect(rule('2026-01-01')).toBeUndefined()
    expect(rule('2026-02-01')).toBeUndefined()
  })

  it('errors 仅在 touched 后显示，validate 一次性全亮', () => {
    const form = ref<Record<string, unknown>>({ name: '' })
    const { errors, markTouched, validate } = useFormValidation(
      (k) => form.value[k],
      { name: [required('名称')] },
    )
    // 未触碰，不报错
    expect(errors.value.name).toBeUndefined()
    // 失焦点亮
    markTouched('name')
    expect(errors.value.name).toBe('名称不能为空')
    // validate 不依赖 touched，直接返回是否通过
    expect(validate()).toBe(false)
    form.value.name = '测试'
    expect(validate()).toBe(true)
  })
})
