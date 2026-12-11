/**
 * 演示数据隔离（B5）
 * 现在的演示数据集（demo- 前缀的项目/成本/回款等）混在业务表里，
 * 会让利润、回款、健康度看起来像真的。这里统一判定 + 开关。
 */
const KEY = 'projectos.hideDemo'

/** 演示数据：id 以 demo- 或 st-demo- 开头 */
export function isDemoId(id?: string | null): boolean {
  return !!id && /^(st-)?demo-/.test(String(id))
}

export function hideDemoEnabled(): boolean {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export function setHideDemo(on: boolean): void {
  try {
    if (on) localStorage.setItem(KEY, '1')
    else localStorage.removeItem(KEY)
  } catch {
    /* 隐私模式忽略 */
  }
}