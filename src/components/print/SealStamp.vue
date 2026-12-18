<script setup lang="ts">
/**
 * 电子签章（公章）贴纸
 *
 * 用法：放进「单位（盖章）」那一格里，父级给 position:relative；
 * 章会盖在签字位上，轻微旋转 + 略透明，接近真实盖章压住文字的感觉。
 * 打印时必须保留色彩：浏览器默认会为了省墨丢掉半透明图/背景，这里强制 exact。
 */
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    /** 透明底签章 data URL；为空时不渲染任何东西 */
    // eslint-disable-next-line vue/require-default-prop
    src?: string
    /** 章的外径（mm），A4 上常用 38~42mm */
    size?: number
    /** 旋转角度，真实盖章很少是正的 */
    rotate?: number
    /** 不透明度 */
    opacity?: number
    /** 相对父容器中心的垂直微调（mm，正数向下） */
    offsetY?: number
  }>(),
  { size: 38, rotate: -7, opacity: 0.95, offsetY: 0 },
)

const boxStyle = computed(() => ({
  width: `${props.size}mm`,
  height: `${props.size}mm`,
  left: `calc(50% - ${props.size / 2}mm)`,
  top: `calc(50% - ${props.size / 2}mm)`,
  transform: `rotate(${props.rotate}deg) translateY(${props.offsetY}mm)`,
  opacity: props.opacity,
}))
</script>

<template>
  <span v-if="src" class="seal-stamp" aria-hidden="true" :style="boxStyle">
    <img :src="src" alt="" />
  </span>
</template>

<style scoped>
.seal-stamp {
  position: absolute;
  pointer-events: none;
  z-index: 3;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.seal-stamp img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  /* 章体边缘略微加深，扫描偏淡的章也能看清 */
  filter: contrast(1.06) saturate(1.05);
}
</style>