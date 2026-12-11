/**
 * 键盘快捷键（P2-3）
 * 工地现场经常没鼠标，全键盘操作必须能用。
 *
 * 默认绑定：
 *   ⌘K / Ctrl+K        全局搜索（如果有 GlobalSearch 组件）
 *   ⌘N / Ctrl+N        新建（根据当前路由，落到 /projects/new / /reports?new=1 / /devices?new=1 ...）
 *   ⌘S / Ctrl+S        保存（ProjectEditView / ReportForm 等监听 onShortcutSave）
 *   ⌘1..9              切换项目详情页签（仅在 ProjectDetailView 激活时生效）
 *   Esc                 关闭最上层 sheet / modal
 *   ⌘P / Ctrl+P        打印当前页
 *
 * 用法：
 *   useShortcuts({ onSave, onNew })
 *   // 在 onMounted/onBeforeUnmount 自动挂载/卸载
 */
import { onBeforeUnmount, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'

export interface ShortcutHandlers {
  onSave?: () => void
  onNew?: () => void
  onPrint?: () => void
  onSelectTab?: (index: number) => void
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

export function metaKey(e: KeyboardEvent): boolean {
  return isMac ? e.metaKey : e.ctrlKey
}

export function useShortcuts(handlers: ShortcutHandlers): void {
  const route = useRoute()
  const router = useRouter()

  function onKey(e: KeyboardEvent) {
    // 避免在输入框内触发
    const t = e.target as HTMLElement | null
    if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return
    if (t?.isContentEditable) return

    const cmd = metaKey(e)

    if (cmd && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault()
      // 全局搜索：触发 CustomEvent 给 GlobalSearch 监听
      window.dispatchEvent(new CustomEvent('wb:open-search'))
      return
    }
    if (cmd && (e.key === 's' || e.key === 'S')) {
      e.preventDefault()
      handlers.onSave?.()
      return
    }
    if (cmd && (e.key === 'n' || e.key === 'N')) {
      e.preventDefault()
      if (handlers.onNew) handlers.onNew()
      else fallbackNewByRoute(route, router)
      return
    }
    if (cmd && (e.key === 'p' || e.key === 'P')) {
      e.preventDefault()
      if (handlers.onPrint) handlers.onPrint()
      else window.print()
      return
    }
    if (cmd && /^[1-9]$/.test(e.key)) {
      if (route.name === 'project-detail' && handlers.onSelectTab) {
        e.preventDefault()
        handlers.onSelectTab(Number(e.key) - 1)
      }
      return
    }
    if (e.key === 'Escape') {
      // 关闭最上层 sheet / modal：派发事件让组件自处理
      window.dispatchEvent(new CustomEvent('wb:close-top'))
    }
  }

  onMounted(() => window.addEventListener('keydown', onKey))
  onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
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

/** 跨组件触发：save 按钮可监听 wb:request-save 让自己执行保存 */
export function fireSave(): void {
  window.dispatchEvent(new CustomEvent('wb:request-save'))
}

/** 跨组件触发：close 按钮可监听 wb:close-top */
export function fireCloseTop(): void {
  window.dispatchEvent(new CustomEvent('wb:close-top'))
}
