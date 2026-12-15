import { ref } from 'vue'

export type ToastTone = 'info' | 'ok' | 'warn' | 'risk'

export interface ToastItem {
  id: number
  title: string
  desc?: string
  tone: ToastTone
}

const items = ref<ToastItem[]>([])
let seq = 0

export function useToast() {
  function push(title: string, desc?: string, tone: ToastTone = 'info', duration = 2800) {
    const id = ++seq
    if (tone === 'ok') items.value = items.value.filter(item => item.tone !== 'ok')
    items.value.push({ id, title, desc, tone })
    setTimeout(() => {
      items.value = items.value.filter((t) => t.id !== id)
    }, duration)
  }
  return {
    items,
    push,
    ok: (title: string, desc?: string) => push(title, desc, 'ok'),
    warn: (title: string, desc?: string) => push(title, desc, 'warn'),
    error: (title: string, desc?: string) => push(title, desc, 'risk'),
    /** error 的简写别名，业务代码两种写法都支持 */
    err: (title: string, desc?: string) => push(title, desc, 'risk'),
    info: (title: string, desc?: string) => push(title, desc, 'info'),
  }
}
