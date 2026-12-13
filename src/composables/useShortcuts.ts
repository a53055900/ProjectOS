/**
 * 键盘快捷键（P2-3）
 * 工地现场经常没鼠标，全键盘操作必须能用。
 *
 * 默认绑定：
 *   ⌘K / Ctrl+K        全局搜索（如果有 GlobalSearch 组件）
 *   ⌘N / Ctrl+N        新建（根据当前路由，落到 /projects/new / projects?new=1 ...）
 *   ⌘S / Ctrl+S        保存（ProjectEditView / ReportForm 等监听 onShortcutSave）
 *   ⌘1..9              切换项目详情页签（仅在 ProjectDetailView 激活时生效）
 *   Esc                 关闭最上层 sheet / modal
 *   ⌘P / Ctrl+P        打印当前页
 *
 * 用法：
 *   useShortcuts({ onSave, onNew })
 *   // 在 onMounted / onBeforeUnmount 自动注册与注销
 *
 * 实现要点（V4 修复）：全站只保留 **一个** window keydown 监听器，
 * 各组件只把自己的 handlers 注册进模块级队列。这样即便某个视图的
 * 卸载钩子在过渡动画期间被跳过，也不会在 window 上堆积监听器
 * （历史问题：每切换一次路由净增 1~2 个 keydown，长会话下持续上涨）。
 */
import { onBeforeUnmount, onMounted } from 'vue'
import { useRoute, useRouter, type Router, type RouteLocationNormalizedLoaded } from 'vue-router'

export interface ShortcutHandlers {
  onSave?: () => void
  onNew?: () => void
  onPrint?: () => void
  onSelectTab?: (index: number) => void
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

/** 向当前页面广播一次“保存”请求（编辑页监听 wb:request-save） */
export function fireSave(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('wb:request-save'))
}

export function metaKey(e: KeyboardEvent): boolean {
  return isMac ? e.metaKey : e.ctrlKey
}

interface Entry {
  handlers: ShortcutHandlers
  route: RouteLocationNormalizedLoaded
  router: Router
  alive: boolean
}

const entries: Entry[] = []
let bound = false

function dispatch(e: KeyboardEvent, it: Entry): boolean {
  const t = e.target as HTMLElement | null
  if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return false
  if (t?.isContentEditable) return false

  const cmd = metaKey(e)
  const { handlers, route, router } = it

  if (cmd && (e.key === 'k' || e.key === 'K')) {
    e.preventDefault()
    window.dispatchEvent(new CustomEvent('wb:open-search'))
    return true
  }
  if (cmd && (e.key === 's' || e.key === 'S')) {
    e.preventDefault()
    handlers.onSave?.()
    return true
  }
  if (cmd && (e.key === 'n' || e.key === 'N')) {
    e.preventDefault()
    if (handlers.onNew) handlers.onNew()
    else fallbackNewByRoute(route, router)
    return true
  }
  if (cmd && (e.key === 'p' || e.key === 'P')) {
    e.preventDefault()
    if (handlers.onPrint) handlers.onPrint()
    else window.print()
    return true
  }
  if (cmd && /^[1-9]$/.test(e.key)) {
    if (route.name === 'project-detail' && handlers.onSelectTab) {
      e.preventDefault()
      handlers.onSelectTab(Number(e.key) - 1)
      return true
    }
    return false
  }
  if (e.key === 'Escape') {
    // 关闭最上层 sheet / modal：派发事件让组件自处理（只派发一次）
    window.dispatchEvent(new CustomEvent('wb:close-top'))
    return true
  }
  return false
}

function onKeyGlobal(e: KeyboardEvent) {
  for (let i = entries.length - 1; i >= 0; i--) {
    const it = entries[i]
    if (!it || !it.alive) continue
    if (dispatch(e, it)) return
  }
}

function bind() {
  if (bound || typeof window === 'undefined') return
  window.addEventListener('keydown', onKeyGlobal)
  bound = true
}

function unbind() {
  if (!bound || typeof window === 'undefined' || entries.length > 0) return
  window.removeEventListener('keydown', onKeyGlobal)
  bound = false
}

export function useShortcuts(handlers: ShortcutHandlers): void {
  const route = useRoute()
  const router = useRouter()
  let entry: Entry | null = null

  onMounted(() => {
    entry = { handlers, route, router, alive: true }
    entries.push(entry)
    bind()
  })

  onBeforeUnmount(() => {
    if (entry) {
      entry.alive = false
      const i = entries.indexOf(entry)
      if (i >= 0) entries.splice(i, 1)
      entry = null
    }
    unbind()
  })
}

function fallbackNewByRoute(route: ReturnType<typeof useRoute>, router: ReturnType<typeof useRouter>) {
  const r = String(route.name ?? '')
  if (r === 'projects' || r === 'project-detail') return router.push('/projects/new')
  if (r === 'reports' || r === 'project-detail') return router.push('/reports?new=1')
  if (r === 'devices') return router.push('/devices?new=1')
  if (r === 'materials') return router.push('/materials?new=1')
  if (r === 'employees') return router.push('/employees?new=1')
  if (r === 'contracts') return router.push('/contracts?new=1')
  if (r === 'issues') return router.push('/issues?new=1')
  return router.push('/projects/new')
}