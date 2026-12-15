<script setup lang="ts">
/** 人员头像：本地生成渐变，不依赖任何网络图片 */
import { computed } from 'vue'
import { initials } from '@/utils'

const props = withDefaults(
  defineProps<{ name: string; hue?: number; size?: number; ring?: boolean }>(),
  { hue: 210, size: 36, ring: true },
)

const text = computed(() => initials(props.name))
</script>

<template>
  <span
    class="inline-grid shrink-0 place-items-center rounded-full font-medium text-white/95"
    :class="ring ? 'ring-1 ring-white/15' : ''"
    :style="{
      width: size + 'px',
      height: size + 'px',
      fontSize: Math.round(size * 0.38) + 'px',
      background: `linear-gradient(145deg, hsl(${hue} 72% 58%), hsl(${(hue + 42) % 360} 68% 42%))`,
      boxShadow: `0 4px 12px -4px hsl(${hue} 70% 30% / 0.8)`,
    }"
    :title="name"
  >
    {{ text }}
  </span>
</template>
