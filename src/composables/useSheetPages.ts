/**
 * 单据分页测量
 *
 * 打印视图里每张纸都是固定 210×297mm 的容器，但内容多了浏览器会自己再翻页，
 * 而「骑缝章」必须知道这一份到底几页。这里在渲染完成后量高度，
 * 按 A4 高度折算页数，并用 ResizeObserver 跟随凭证图加载等后续变化。
 */
import { nextTick, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'

/** 297mm 在 CSS px 下的值（96dpi） */
export const A4_HEIGHT_PX = (297 * 96) / 25.4

export function useSheetPages(rootRef: Ref<HTMLElement | null>, selector = '.doc-sheet') {
  /** 与 DOM 中的单据顺序一一对应 */
  const counts = ref<number[]>([])
  let ro: ResizeObserver | null = null
  /** 已经挂上观察的单据节点，数据异步到达后要补挂 */
  const watched = new WeakSet<Element>()
  let timer: number | undefined
  let raf = 0

  function measure() {
    const root = rootRef.value
    if (!root) return
    const nodes = Array.from(root.querySelectorAll<HTMLElement>(selector))
    // 单据是异步渲染出来的：每轮测量顺手把新节点补进观察列表
    if (ro) nodes.forEach((el) => {
      if (!watched.has(el)) {
        watched.add(el)
        ro?.observe(el)
      }
    })
    const next = nodes.map((el) => {
      // 单据会被我们按页数撑高（min-height = 页数 × 297mm）。
      // 测量时必须先量「真实内容高度」，否则量到的是撑高后的整页，页数永远收敛不了。
      const prev = el.style.minHeight
      if (prev) el.style.minHeight = '0px'
      const h = el.getBoundingClientRect().height
      if (prev) el.style.minHeight = prev
      // 减 4px 容差：min-height 恰好 297mm 时别被算成 2 页
      return Math.max(1, Math.ceil((h - 4) / A4_HEIGHT_PX))
    })
    if (next.join(',') !== counts.value.join(',')) counts.value = next
  }

  function schedule() {
    cancelAnimationFrame(raf)
    raf = requestAnimationFrame(measure)
  }

  onMounted(async () => {
    await nextTick()
    await document.fonts?.ready
    // 凭证图、logo 都是异步解码，给一次重排窗口
    timer = window.setTimeout(measure, 300)
    ro = new ResizeObserver(schedule)
    const root = rootRef.value
    // 根节点也观察：从「正在生成…」切到真单据时高度会变
    if (root) ro.observe(root)
    measure()
  })

  /**
   * 单张单据的根节点是 v-else 才挂上的（先显示「正在生成…」），
   * onMounted 时还不存在，必须等它出现再观察，否则永远测不到页数。
   */
  watch(rootRef, (el) => {
    if (!el || !ro) return
    ro.observe(el)
    schedule()
  })

  onBeforeUnmount(() => {
    window.clearTimeout(timer)
    cancelAnimationFrame(raf)
    ro?.disconnect()
  })

  return { counts, measure: schedule }
}
