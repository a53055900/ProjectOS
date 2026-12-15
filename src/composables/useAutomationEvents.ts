import { onBeforeUnmount, onMounted } from 'vue'
import { AUTOMATION_EVENT } from '@/automation/engine'

/**
 * 监听自动化引擎事件（P1-1 实时联动）：
 * 业务动作（保存日报 / 设备 / 工单 / 问题 / 变更 / 延期 / 验收等）触发 dispatch 后，
 * 监听页面节流刷新，替代纯轮询等待。
 */
export function useAutomationEvents(callback: () => void | Promise<void>, debounceMs = 500) {
  let timer: ReturnType<typeof setTimeout> | null = null

  function handler() {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      void callback()
    }, debounceMs)
  }

  onMounted(() => window.addEventListener(AUTOMATION_EVENT, handler))
  onBeforeUnmount(() => {
    window.removeEventListener(AUTOMATION_EVENT, handler)
    if (timer) clearTimeout(timer)
  })
}
