import { onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

/**
 * 消费列表页 URL 上的「意图参数」`?new=xxx`，自动执行对应动作（通常是打开新增表单）。
 *
 * 两条触发路径：
 * 1. onMounted —— 从其它页面跳转过来（组件首次挂载）。刻意不用 watch 的 immediate：
 *    immediate 会在 setup 阶段同步执行，若视图把 ref 声明写在 useNewIntent 之后，
 *    就会撞上 const 的暂时性死区（TDZ），handler 静默失效。挂载后执行则与调用位置无关。
 * 2. watch —— 已经停留在目标页时再次点击（路由复用，组件不会重新挂载）。
 *
 * 执行后立即把 `?new` 从 URL 上摘掉，避免刷新 / 返回时重复弹窗。
 *
 * @example useNewIntent({ '1': openCreate })          // 处理 /reports?new=1
 * @example useNewIntent({ in: openIn, out: openOut })  // 处理 /materials?new=in
 */
export function useNewIntent(handlers: Record<string, () => void>) {
  const route = useRoute()
  const router = useRouter()

  function consume(raw: unknown) {
    if (raw == null) return
    const fn = handlers[String(raw)]
    if (!fn) return

    // 先摘掉参数再执行，避免表单关闭后 URL 仍带着 new 导致重复弹出
    const query = { ...route.query }
    delete query.new
    void router.replace({ query })

    try {
      fn()
    } catch (e) {
      console.error(`[useNewIntent] 处理 ?new=${String(raw)} 失败`, e)
    }
  }

  onMounted(() => consume(route.query.new))
  watch(
    () => route.query.new,
    (v) => consume(v),
  )
}
