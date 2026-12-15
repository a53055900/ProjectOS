/** 图表（ECharts）主题色：从 CSS 变量读取，随 data-theme 自动切换 */
import { ref } from 'vue'

export interface ChartTheme {
  /** 主文本 / 图表默认文字 */
  text: string
  /** 次要文本：坐标轴刻度 */
  textDim: string
  /** 图例文字 */
  legend: string
  /** 坐标轴线 / 分割线 */
  line: string
  /** tooltip 背景 / 文字 / 边框 */
  tipBg: string
  tipText: string
  tipBorder: string
  /** loading 遮罩 */
  mask: string
  /** 饼图扇区间隔描边（与页面底色一致） */
  pieBorder: string
}

function read(name: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return v || fallback
}

function current(): ChartTheme {
  return {
    text: read('--chart-text', 'rgba(236,240,247,0.62)'),
    textDim: read('--chart-text-dim', 'rgba(236,240,247,0.40)'),
    legend: read('--chart-legend', 'rgba(236,240,247,0.55)'),
    line: read('--chart-line', 'rgba(255,255,255,0.08)'),
    tipBg: read('--chart-tip-bg', 'rgba(18,20,25,0.86)'),
    tipText: read('--chart-tip-text', 'rgba(255,255,255,0.92)'),
    tipBorder: read('--chart-tip-border', 'rgba(255,255,255,0.12)'),
    mask: read('--chart-mask', 'rgba(8,9,11,0.4)'),
    pieBorder: read('--chart-pie-border', 'rgba(8,9,11,0.9)'),
  }
}

const state = ref<ChartTheme>(current())

// 主题切换（documentElement 的 data-theme）时刷新，图表即可重绘
if (typeof document !== 'undefined') {
  const mo = new MutationObserver(() => {
    state.value = current()
  })
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
}

export function useChartTheme() {
  return state
}
