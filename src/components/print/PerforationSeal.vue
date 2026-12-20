<script setup lang="ts">
/**
 * 骑缝章（多页单据）
 *
 * 原理：把一枚章沿横向切成若干条，每一页的右边缘贴一条，装订/叠放后侧面能拼回完整一章。
 * 因为浏览器分页不可控，这里由调用方传入「这份单据实际有几页」，
 * 组件按页高（297mm）在右侧边缘逐页摆一条，条数 = 页数（最多 6 条，再多条太细看不清）。
 *
 * 只在打印（或另存 PDF）时有意义，但屏幕上同步可见，方便打印前确认位置。
 */
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    /** 透明底签章 data URL */
    // eslint-disable-next-line vue/require-default-prop
    src?: string
    /** 这份单据一共几页；1 页不画骑缝 */
    pages?: number
    /** 这批单据里，本单第一页用的是第几条（批量打印时保证每张不同条） */
    startIndex?: number
    /** 章的外径（mm） */
    size?: number
    /** 单条最小可读宽度（mm）：低于这个值时在控制台提示，不影响出图 */
    slice?: number
    /** 章在页面上的垂直位置（mm，从每页顶部算） */
    offsetY?: number
  }>(),
  { pages: 1, startIndex: 0, size: 40, slice: 13, offsetY: 96 },
)

/** A4 页面高度，与 .doc-sheet / @page 保持一致 */
const PAGE_MM = 297

/*
 * r207 修复：原来把条数封顶在 6，并用 min(slice, size/bands) 显示宽度。
 * 结果 2 页时每条本应 20mm，却只显示 13mm —— 位移按 20mm 走，中间 7mm 被裁掉，
 * 叠起来根本拼不回一枚完整的章。
 * 正确做法：条数 = 页数，每条宽度 = 章径 / 页数，显示宽度必须等于整条宽度。
 */
const MAX_BANDS = 12
const bands = computed(() => Math.min(Math.max(props.pages, 1), MAX_BANDS))
const sliceW = computed(() => props.size / bands.value)
/* 条太细时给一次提示（只提示，不改变出图，保证拼接永远连续） */
if (typeof console !== 'undefined') {
  const w = props.size / Math.min(Math.max(props.pages, 1), 12)
  if (props.pages > 1 && w < 4) console.warn(`[骑缝章] ${props.pages} 页时单条仅 ${w.toFixed(1)}mm，打印后可能看不清`)
}
const visible = computed(() => Boolean(props.src) && props.pages > 1)

const slices = computed(() => {
  if (!visible.value) return []
  const out: { top: number; left: number }[] = []
  for (let i = 0; i < props.pages; i++) {
    const band = (props.startIndex + i) % bands.value
    out.push({ top: i * PAGE_MM + props.offsetY, left: -(band * sliceW.value) })
  }
  return out
})
</script>

<template>
  <div v-if="visible" class="perforation" aria-hidden="true">
    <div
      v-for="(s, i) in slices"
      :key="i"
      class="pf-slice"
      :style="{ top: `${s.top}mm`, width: `${sliceW}mm`, height: `${props.size}mm` }"
    >
      <img :src="src" alt="" :style="{ width: `${props.size}mm`, marginLeft: `${s.left}mm` }" />
    </div>
  </div>
</template>

<style scoped>
/* 铺满整张纸，切片各自绝对定位；父级（.doc-sheet / .sheet-wrap）需 position:relative */
.perforation {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  z-index: 4;
}
.pf-slice {
  position: absolute;
  right: 0;
  overflow: hidden;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.pf-slice img {
  display: block;
  height: 100%;
  /* 全局 img{max-width:100%} 会把章压成条宽，位移后就只剩空白 */
  max-width: none;
  object-fit: contain;
  object-position: left center;
  filter: contrast(1.06) saturate(1.05);
}
</style>