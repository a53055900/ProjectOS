<script setup lang="ts">
/**
 * 移动端可折叠筛选组：手机上默认收起，点「筛选」展开；桌面始终平铺。
 * 让窄屏下的工具条只保留「搜索 + 主筛选」，次要条件收进抽屉，避免挤成一片。
 */
import { ref } from 'vue'
import { ChevronDown, SlidersHorizontal } from '@lucide/vue'

withDefaults(defineProps<{ label?: string; count?: number }>(), { label: '筛选' })

const open = ref(false)
</script>

<template>
  <div class="w-full sm:w-auto">
    <button
      type="button"
      class="focus-ring flex h-9 w-full items-center justify-center gap-1.5 rounded-[13px] bg-nv-2 text-[13px] font-medium text-ink-2 sm:hidden"
      :class="count ? 'text-ink-1' : ''"
      @click="open = !open"
    >
      <SlidersHorizontal class="h-4 w-4" />
      {{ label }}
      <span v-if="count" class="rounded-full bg-accent/15 px-1.5 text-[11px] font-semibold text-accent">{{ count }}</span>
      <ChevronDown class="ml-auto mr-3 h-4 w-4 transition-transform" :class="open ? 'rotate-180' : ''" />
    </button>

    <div
      class="w-full"
      :class="
        open
          ? 'mt-2 grid grid-cols-2 items-center gap-2 sm:mt-0 sm:flex sm:flex-wrap sm:gap-2.5'
          : 'hidden sm:mt-0 sm:flex sm:flex-wrap sm:items-center sm:gap-2.5'
      "
    >
      <slot />
    </div>
  </div>
</template>