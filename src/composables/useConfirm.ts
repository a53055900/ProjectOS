import { reactive } from 'vue'

/**
 * 全局确认弹窗：替代 window.confirm。
 * 原生 confirm 的毛病：样式跟系统走（和液态玻璃完全两套）、手机上位置飘、
 * 危险动作默认「确定」还带键盘回车，且没法说清楚"冲回哪几张单"。
 * 这里给一个 Promise API，调用处仍是 `if (!(await confirmAction({...}))) return`。
 */
export interface ConfirmOptions {
  title: string
  /** 一句话说清后果；支持多行 */
  message: string
  /** 会受影响的对象清单（单据号、金额、笔数），逐条列出 */
  items?: string[]
  confirmText?: string
  cancelText?: string
  /** danger：红色危险按钮，默认焦点在「取消」 */
  tone?: 'default' | 'danger'
}

interface ConfirmState extends ConfirmOptions {
  open: boolean
  resolve: ((v: boolean) => void) | null
}

export const confirmState = reactive<ConfirmState>({
  open: false,
  title: '',
  message: '',
  items: [],
  confirmText: '确定',
  cancelText: '取消',
  tone: 'default',
  resolve: null,
})

export function confirmAction(opts: ConfirmOptions): Promise<boolean> {
  // 上一笔还没答就来了新的：旧的一律按取消处理，避免 Promise 悬空
  if (confirmState.resolve) {
    confirmState.resolve(false)
    confirmState.resolve = null
  }
  Object.assign(confirmState, {
    open: true,
    items: opts.items ?? [],
    confirmText: opts.confirmText ?? (opts.tone === 'danger' ? '确认删除' : '确定'),
    cancelText: opts.cancelText ?? '取消',
    tone: opts.tone ?? 'default',
    title: opts.title,
    message: opts.message,
  })
  return new Promise<boolean>((resolve) => {
    confirmState.resolve = resolve
  })
}

export function answerConfirm(ok: boolean) {
  const r = confirmState.resolve
  confirmState.resolve = null
  confirmState.open = false
  r?.(ok)
}