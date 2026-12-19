/**
 * 弹窗栈（多层弹窗的正确开合顺序）
 *
 * 解决两个真实问题：
 * 1. 叠了两层弹窗（比如「采购单」上再开「费用登记」），按一次 Esc 会同时关掉两层，
 *    用户正在填的表单一并丢失。只有最上层才该响应 Esc / Tab 焦点圈。
 * 2. body 滚动锁原来用布尔值，内层关闭时会把外层的锁一起解开，背景又能滚了。
 *    改成计数：最后一个关掉才解锁。
 *
 * 这里只维护一个极小的栈，不接管渲染顺序——层级仍由 DOM 顺序决定（后挂载在上）。
 */

const stack: symbol[] = []
let scrollLocks = 0
let savedOverflow = ''

export function pushModal(token: symbol): void {
  if (!stack.includes(token)) stack.push(token)
}

export function popModal(token: symbol): void {
  const i = stack.lastIndexOf(token)
  if (i >= 0) stack.splice(i, 1)
}

/** 只有最上层弹窗才处理键盘事件 */
export function isTopModal(token: symbol): boolean {
  return stack.length > 0 && stack[stack.length - 1] === token
}

export function lockScroll(): void {
  scrollLocks += 1
  if (scrollLocks === 1) {
    savedOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
  }
}

export function unlockScroll(): void {
  scrollLocks = Math.max(0, scrollLocks - 1)
  if (scrollLocks === 0) document.body.style.overflow = savedOverflow
}

/** 测试/异常恢复用：把栈和锁复原 */
export function resetModalStack(): void {
  stack.length = 0
  scrollLocks = 0
  document.body.style.overflow = savedOverflow
}
