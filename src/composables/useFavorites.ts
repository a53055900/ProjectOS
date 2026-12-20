/**
 * 我的常用（r202）：抽屉/手机侧栏顶部的 4–6 个入口。
 * 默认按岗位给一套，用户可自选；只存路径，不存图标文案，菜单改名后自动跟着变。
 */
import { computed, ref } from 'vue'
import { DUTY_PRESETS, allNavItems } from '@/config/nav'
import type { Role } from '@/constants/permissions'

const KEY = 'projectos.nav.favorites'
export const MAX_FAVORITES = 6

function read(): string[] | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return null
    return parsed.filter((x): x is string => typeof x === 'string')
  } catch {
    return null
  }
}

export const favoritePaths = ref<string[] | null>(read())

function save(list: string[]) {
  favoritePaths.value = list
  try {
    localStorage.setItem(KEY, JSON.stringify(list))
  } catch {
    /* 隐私模式忽略，本次会话内仍然生效 */
  }
}

/** 当前该显示哪些常用项：用户自选优先，否则按岗位默认，最后过滤掉无权限的 */
export function useFavorites(role: Role) {
  const items = computed(() => {
    const allowed = new Map(allNavItems().map((it) => [it.to, it]))
    const base = favoritePaths.value ?? DUTY_PRESETS[role] ?? DUTY_PRESETS.owner!
    const seen = new Set<string>()
    const list = []
    for (const to of base) {
      const hit = allowed.get(to)
      if (!hit || seen.has(to)) continue
      seen.add(to)
      list.push(hit)
      if (list.length >= MAX_FAVORITES) break
    }
    return list
  })

  function toggle(to: string) {
    const cur = (favoritePaths.value ?? DUTY_PRESETS[role] ?? []).slice()
    const i = cur.indexOf(to)
    if (i >= 0) cur.splice(i, 1)
    else if (cur.length < MAX_FAVORITES) cur.push(to)
    save(cur)
  }

  function reset() {
    try {
      localStorage.removeItem(KEY)
    } catch {
      /* 忽略 */
    }
    favoritePaths.value = null
  }

  return { items, toggle, reset, isPicked: (to: string) => (favoritePaths.value ?? DUTY_PRESETS[role] ?? []).includes(to) }
}