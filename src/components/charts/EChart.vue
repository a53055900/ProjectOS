<script setup lang="ts">
/** ECharts 封装：统一玻璃风格（配色随深浅主题）、自动 resize、按需销毁 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as echarts from 'echarts/core'
import type { ECharts } from 'echarts/core'
import { LineChart, BarChart, PieChart } from 'echarts/charts'
import { GridComponent, TooltipComponent, LegendComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import type { EChartsOption } from 'echarts'
import { useChartTheme } from '@/composables/useChartTheme'

// 仅按需注册用到的图表与组件，避免把整个 echarts 打进包（约 900KB → ~300KB）
echarts.use([
  LineChart,
  BarChart,
  PieChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  CanvasRenderer,
])

/**
 * option 放宽为 `EChartsOption | ChartOptionLike`：
 * ECharts 的字面量联合类型（如 `type: 'category'`）在业务侧书写时极易被推断为 string，
 * 这里作为图表库的边界统一放宽，组件内部再收敛为 EChartsOption。
 */
export type ChartOptionLike = Record<string, unknown>

const props = withDefaults(
  defineProps<{
    option: EChartsOption | ChartOptionLike
    height?: number | string
    loading?: boolean
  }>(),
  { height: 240 },
)

const option = computed<EChartsOption>(() => props.option as EChartsOption)

const el = ref<HTMLDivElement | null>(null)
let chart: ECharts | null = null
let ro: ResizeObserver | null = null

const chartTheme = useChartTheme()

/** 与 Liquid Glass 一致的默认图表外观（配色随主题） */
function withDefaultsDeep(opt: EChartsOption): EChartsOption {
  const t = chartTheme.value
  return {
    animationDuration: 700,
    animationEasing: 'cubicOut',
    textStyle: { fontFamily: '-apple-system, "SF Pro Text", "PingFang SC", sans-serif', color: t.text },
    grid: { left: 12, right: 16, top: 28, bottom: 8, containLabel: true },
    tooltip: {
      backgroundColor: t.tipBg,
      borderColor: t.tipBorder,
      borderWidth: 0.5,
      padding: [10, 12],
      textStyle: { color: t.tipText, fontSize: 12 },
      extraCssText: 'backdrop-filter: blur(20px); border-radius: 14px; box-shadow: 0 18px 44px -18px rgba(0,0,0,.8);',
    },
    ...opt,
  } as EChartsOption
}

function render() {
  if (!chart) return
  chart.setOption(withDefaultsDeep(option.value), true)
}

onMounted(() => {
  if (!el.value) return
  chart = echarts.init(el.value, undefined, { renderer: 'canvas' })
  render()
  ro = new ResizeObserver(() => chart?.resize())
  ro.observe(el.value)
})

watch(option, render, { deep: true })
// 主题切换时重绘，避免残留旧主题配色
watch(chartTheme, render, { deep: true })
watch(
  () => props.loading,
  (v) =>
    v
      ? chart?.showLoading('default', { textColor: chartTheme.value.text, maskColor: chartTheme.value.mask })
      : chart?.hideLoading(),
)

onBeforeUnmount(() => {
  ro?.disconnect()
  chart?.dispose()
  chart = null
})

defineExpose({ chartTheme })
</script>

<template>
  <div ref="el" class="w-full" :style="{ height: typeof height === 'number' ? height + 'px' : height }" />
</template>
