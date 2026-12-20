<script setup lang="ts">
/**
 * 数字滚动：值变化时从旧值滚到新值（anime.js 插值，outExpo）。
 *
 * 设计取舍：
 * - 只在「首次出现」与「数值真的变了」时动，切换项目同理；不改动就不重播，避免每帧刷新都跳。
 * - 用户开了「减少动效」时一帧到位（utils/motion 里统一判定），不做半截动画。
 * - tabular-nums 由调用方给，滚动过程中不能因字宽变化抖动。
 */
import { onUnmounted, ref, watch } from 'vue'
import { tweenNumber } from '@/utils/motion'

const props = withDefaults(
  defineProps<{
    value: number
    /** 数值 → 展示文本，默认直接转字符串 */
    format?: (n: number) => string
    /** 毫秒 */
    duration?: number
    /** 起始值：首屏从 0 滚上来，切项目时可传旧值由内部处理 */
    from?: number
  }>(),
  { duration: 640, from: 0 },
)

const fmt = (n: number) => (props.format ? props.format(n) : String(Math.round(n)))
const display = ref(fmt(props.from))
let stop: (() => void) | null = null
let current = props.from
let first = true

watch(
  () => props.value,
  (to) => {
    stop?.()
    stop = null
    const from = first ? props.from : current
    first = false
    if (from === to) {
      current = to
      display.value = fmt(to)
      return
    }
    stop = tweenNumber(to, {
      from,
      duration: props.duration,
      onUpdate: (n) => {
        current = n
        display.value = fmt(n)
      },
    })
  },
  { immediate: true },
)

onUnmounted(() => stop?.())
</script>

<template>
  <span class="t-num">{{ display }}</span>
</template>