/**
 * 主题控制：跟随系统 / 深色 / 浅色
 * - 读取 app.settings.theme
 * - 'system' 时监听 prefers-color-scheme 实时变化
 * - 将解析结果写入 <html data-theme> 与 color-scheme，并同步 theme-color meta
 */
import { watch } from 'vue'
import { useAppStore } from '@/stores/app'
import type { AppSettings } from '@/models'

export type ThemeMode = AppSettings['theme'] // 'system' | 'dark' | 'light'
export type ResolvedTheme = 'dark' | 'light'

const mq =
  typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null

function systemPref(): ResolvedTheme {
  return mq?.matches ? 'dark' : 'light'
}

export function resolveTheme(mode: ThemeMode): ResolvedTheme {
  return mode === 'system' ? systemPref() : mode
}

function apply(mode: ThemeMode) {
  if (typeof document === 'undefined') return
  const resolved = resolveTheme(mode)
  const root = document.documentElement
  root.setAttribute('data-theme', resolved)
  root.style.colorScheme = resolved
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', resolved === 'dark' ? '#08090b' : '#f3f4f8')
  try {
    localStorage.setItem('theme', mode)
  } catch {
    /* ignore */
  }
}

export function applyTheme(mode: ThemeMode) {
  apply(mode)
}

/** 在应用初始化后调用：应用设置并监听变化 */
export function useTheme() {
  const app = useAppStore()
  apply(app.settings.theme)

  watch(
    () => app.settings.theme,
    (m) => apply(m),
  )

  if (mq) {
    const onChange = () => {
      if (app.settings.theme === 'system') apply('system')
    }
    mq.addEventListener('change', onChange)
  }

  return { applyTheme }
}
