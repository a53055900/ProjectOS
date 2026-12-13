/**
 * 客户端分页：把"已筛选、已排序"的全量数组切成当前页。
 * 用在没有走 GlassTable 的自定义列表（合同台账、卡片式列表）上，
 * 与表格内置分页保持同一套交互（20/50/100 条每页、上/下页）。
 */
import { computed, ref, watch } from 'vue'

export function usePager<T>(source: () => T[], initialPer = 20) {
  const page = ref(1)
  const per = ref(initialPer)

  const total = computed(() => source().length)
  const pages = computed(() => Math.max(1, Math.ceil(total.value / Math.max(1, per.value))))

  const paged = computed(() => {
    const all = source()
    const start = (page.value - 1) * per.value
    return all.slice(start, start + per.value)
  })

  function go(p: number) {
    page.value = Math.min(pages.value, Math.max(1, p))
  }
  function setPer(n: number) {
    per.value = Math.max(5, n)
    page.value = 1
  }
  /** 筛选条件变化后由页面调用，回到第一页 */
  function reset() {
    page.value = 1
  }

  // 数据变少导致当前页越界时收敛到最后一页
  watch(pages, (n) => {
    if (page.value > n) page.value = n
  })

  return { page, per, total, pages, paged, go, setPer, reset }
}