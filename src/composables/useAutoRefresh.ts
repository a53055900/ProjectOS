import { onUnmounted } from 'vue'
import { AUTOMATION_EVENT } from '@/automation/engine'

export function useAutoRefresh(load: () => Promise<void> | void, opts: { pollingInterval: number }) {
  let timer: ReturnType<typeof setInterval> | null = null
  let evtTimer: ReturnType<typeof setTimeout> | null = null

  /** 自动化事件到达时节流触发一次刷新（业务保存后页面近实时联动） */
  function onAutomationEvent() {
    if (evtTimer) clearTimeout(evtTimer)
    evtTimer = setTimeout(() => {
      evtTimer = null
      void load()
    }, 500)
  }

  function start() {
    stop()
    timer = setInterval(() => void load(), opts.pollingInterval)
    if (typeof window !== 'undefined') window.addEventListener(AUTOMATION_EVENT, onAutomationEvent)
  }
  function stop() {
    if (timer) { clearInterval(timer); timer = null }
    if (typeof window !== 'undefined') window.removeEventListener(AUTOMATION_EVENT, onAutomationEvent)
    if (evtTimer) { clearTimeout(evtTimer); evtTimer = null }
  }

  start()
  onUnmounted(stop)
  return { start, stop }
}

export function useDashboardRefresh(load: () => Promise<void> | void) {
  return useAutoRefresh(load, { pollingInterval: 5 * 60 * 1000 })
}

export function useReportsCenterRefresh(load: () => Promise<void> | void) {
  return useAutoRefresh(load, { pollingInterval: 10 * 60 * 1000 })
}

export function useAlertsRefresh(load: () => Promise<void> | void) {
  return useAutoRefresh(load, { pollingInterval: 15 * 60 * 1000 })
}
