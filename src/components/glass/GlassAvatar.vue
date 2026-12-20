<script setup lang="ts">
/** 人员头像：优先显示上传的图片；没有图片时回退到「首字母 + 色相渐变」，不依赖网络 */
import { computed, ref, watch } from 'vue'
import { resolveUrl } from '@/database/blob'
import { initials } from '@/utils'

const props = withDefaults(
  defineProps<{
    name: string
    hue?: number
    size?: number
    ring?: boolean
    /** 直接给外链地址 */
    src?: string
    /** 头像文件 id（database/blob.ts 存下来的 blob id） */
    fileId?: string
  }>(),
  { hue: 210, size: 36, ring: true },
)

/* 小头像（<24px）放两个字会挤，只取首字，字号才能守住 12px 下限 */
const text = computed(() => (props.size < 24 ? initials(props.name).slice(0, 1) : initials(props.name)))

/* ---------- 图片地址解析（blob id → objectURL，内部带缓存） ---------- */
const resolved = ref('')
const failed = ref(false)
let token = 0

watch(
  () => [props.src, props.fileId] as const,
  async ([src, fileId]) => {
    failed.value = false
    if (src) {
      resolved.value = src
      return
    }
    if (!fileId) {
      resolved.value = ''
      return
    }
    const mine = ++token
    const url = await resolveUrl(fileId)
    if (mine === token) resolved.value = url ?? ''
  },
  { immediate: true },
)

const url = computed(() => props.src || resolved.value)
const showImage = computed(() => Boolean(url.value) && !failed.value)
</script>

<template>
  <span
    class="relative inline-grid shrink-0 place-items-center overflow-hidden rounded-full font-medium text-white/95"
    :class="ring ? 'ring-1 ring-white/15' : ''"
    :style="{
      width: size + 'px',
      height: size + 'px',
      fontSize: Math.max(12, Math.round(size * 0.42)) + 'px',
      background: `linear-gradient(145deg, hsl(${hue} 72% 58%), hsl(${(hue + 42) % 360} 68% 42%))`,
      boxShadow: `0 4px 12px -4px hsl(${hue} 70% 30% / 0.8)`,
    }"
    :title="name"
  >
    <img
      v-if="showImage"
      :src="url"
      :alt="name"
      class="absolute inset-0 h-full w-full object-cover"
      draggable="false"
      @error="failed = true"
    />
    <template v-else>{{ text }}</template>
  </span>
</template>