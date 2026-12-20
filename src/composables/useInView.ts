import { onBeforeUnmount, onMounted, ref, type Ref } from 'vue'

/**
 * 「滚动到才渲染」：给首屏以下的重量级区块（图表、长列表）用。
 *
 * - 目标进入视口（提前 200px）才把 ready 置 true，避免首屏就下载 echarts 这类大块；
 * - 浏览器不支持 IntersectionObserver、或元素一直没露头时，3 秒后兜底放行，
 *   保证「用户不动也可能需要」的场景不会永久空白。
 */
export function useInView(options: { rootMargin?: string; fallbackMs?: number } = {}) {
  const target: Ref<HTMLElement | null> = ref(null)
  const ready = ref(false)
  let observer: IntersectionObserver | null = null
  let timer: ReturnType<typeof setTimeout> | null = null

  function flush() {
    ready.value = true
    observer?.disconnect()
    observer = null
    if (timer) clearTimeout(timer)
    timer = null
  }

  onMounted(() => {
    const el = target.value
    if (!el) {
      // 目标还没挂上（v-if 之类），直接放行，避免永久占位
      ready.value = true
      return
    }
    if (typeof IntersectionObserver === 'undefined') {
      ready.value = true
      return
    }
    observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) flush()
      },
      { rootMargin: options.rootMargin ?? '200px' },
    )
    observer.observe(el)
    timer = setTimeout(() => {
      if (!ready.value) ready.value = true
    }, options.fallbackMs ?? 3000)
  })

  onBeforeUnmount(() => {
    observer?.disconnect()
    observer = null
    if (timer) clearTimeout(timer)
    timer = null
  })

  return { target, ready }
}