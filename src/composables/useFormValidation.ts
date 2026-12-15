/**
 * 轻量表单校验 composable
 * --------------------------------------------------
 * 设计目标：让「界面展示型」表单升级为「可直接使用」的表单：
 *  - 基于「字段已被触碰（blur / 提交）」才展示行内错误，避免新表单一打开就满屏红；
 *  - 暴露 validate() 供父组件在提交时一次性点亮所有必填错误；
 *  - 校验逻辑与 UI 解耦，规则集中声明，便于复用与测试。
 */
import { computed, reactive } from 'vue'

/** 单条校验器：返回错误文案，或 undefined 表示通过 */
export type Validator = (value: unknown) => string | undefined

export function useFormValidation(
  /** 按字段名取当前值（通常从 form.value 读取） */
  getValue: (key: string) => unknown,
  /** 字段名 -> 校验器列表（按顺序，命中第一条即止） */
  rules: Record<string, Validator[]>,
) {
  const touched = reactive<Record<string, boolean>>({})

  const errors = computed<Record<string, string>>(() => {
    const out: Record<string, string> = {}
    for (const key in rules) {
      if (!touched[key]) continue
      const validators = rules[key]
      if (!validators) continue
      const val = getValue(key)
      for (const rule of validators) {
        const msg = rule(val)
        if (msg) {
          out[key] = msg
          break
        }
      }
    }
    return out
  })

  function markTouched(key: string) {
    touched[key] = true
  }

  /** 提交时调用：点亮全部字段并返回是否整体通过 */
  function validate(): boolean {
    let ok = true
    for (const key in rules) {
      touched[key] = true
      const validators = rules[key]
      if (!validators) continue
      const val = getValue(key)
      for (const rule of validators) {
        if (rule(val)) {
          ok = false
          break
        }
      }
    }
    return ok
  }

  const isValid = computed(() => {
    for (const key in rules) {
      const validators = rules[key]
      if (!validators) continue
      const val = getValue(key)
      if (!validators.every((rule) => !rule(val))) return false
    }
    return true
  })

  return { errors, touched, markTouched, validate, isValid }
}

/** 必填：空字符串 / undefined / null 均判为未填 */
export const required =
  (label = '该项') =>
  (v: unknown): string | undefined =>
    v === undefined ||
    v === null ||
    v === '' ||
    (typeof v === 'string' && v.trim() === '')
      ? `${label}不能为空`
      : undefined

/** 正数：用于数量 / 计划量等必须 > 0 的字段 */
export const isPositiveNumber =
  (label = '数值') =>
  (v: unknown): string | undefined => {
    const n = Number(v)
    return v === undefined || v === null || v === '' || Number.isNaN(n) || n <= 0
      ? `${label}需大于 0`
      : undefined
  }

/** 日期区间：结束日期不得早于开始日期 */
export const dateNotBefore =
  (startGetter: () => unknown, label = '结束日期') =>
  (v: unknown): string | undefined => {
    const start = startGetter()
    if (!start || !v) return undefined
    return String(v) < String(start) ? `${label}不能早于开始日期` : undefined
  }
