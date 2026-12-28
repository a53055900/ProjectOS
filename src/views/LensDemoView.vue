<script setup lang="ts">
/**
 * 磨砂透镜底部导航 · 独立演示
 * 4:3 舞台，导航横向占宽约八成；用来单独看材质、动作与落点。
 */
import { computed, ref } from 'vue'
import FrostedLensNav, { type LensNavItem } from '@/components/layout/FrostedLensNav.vue'

/** 原片五入口：首页 / 发现 / 消息 / 收藏 / 我的 */
const items: LensNavItem[] = [
  {
    label: '首页',
    paths: [
      'M3.2 10.6 12 3.4l8.8 7.2V20a1.2 1.2 0 0 1-1.2 1.2h-4.4v-5.6H8.8v5.6H4.4A1.2 1.2 0 0 1 3.2 20z',
    ],
  },
  {
    label: '发现',
    paths: [
      'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0',
      'M16.1 7.9l-2.3 6-6 2.3 2.3-6z',
    ],
  },
  {
    label: '消息',
    paths: [
      'M20.5 11.6a8.1 8.1 0 0 1-.9 3.7 8.2 8.2 0 0 1-7.3 4.5 8.1 8.1 0 0 1-3.7-.9L3.5 20.5l1.8-5.4a8.1 8.1 0 0 1-.9-3.7 8.2 8.2 0 0 1 4.5-7.3 8.1 8.1 0 0 1 3.7-.9h.5a8.2 8.2 0 0 1 7.4 7.4z',
    ],
  },
  {
    label: '收藏',
    paths: ['M18.6 20.6 12 16.2l-6.6 4.4V5.2A2.2 2.2 0 0 1 7.6 3h8.8a2.2 2.2 0 0 1 2.2 2.2z'],
  },
  {
    label: '我的',
    paths: [
      'M19.6 20.8v-1.9a4.2 4.2 0 0 0-4.2-4.2H8.6a4.2 4.2 0 0 0-4.2 4.2v1.9',
      'M12 10.6a3.7 3.7 0 1 0 0-7.4 3.7 3.7 0 0 0 0 7.4z',
    ],
  },
]

const active = ref(0)
const sound = ref(false)
const quality = ref<'auto' | 'high' | 'low'>('auto')
const note = ref('')

const activeLabel = computed(() => items[active.value]?.label ?? '')

function onSelect(i: number) {
  note.value = `确认跳到「${items[i]?.label ?? ''}」`
}
function onRepress(i: number) {
  note.value = `再按一次「${items[i]?.label ?? ''}」：原地回弹，不跳转`
}
</script>

<template>
  <div class="min-h-full w-full bg-gradient-to-b from-slate-100 to-slate-200 py-6 dark:from-slate-900 dark:to-slate-950">
    <div class="mx-auto w-full max-w-[1040px] px-4">
      <header class="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 class="text-[20px] font-semibold tracking-tight text-slate-900 dark:text-slate-100">磨砂透镜底部导航</h1>
          <p class="mt-1 text-[13px] text-slate-500 dark:text-slate-400">
            Canvas 2D · 4∶3 舞台 · 导航占宽八成 · 点按 / 横拖 / 键盘 / 触屏
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2 text-[12px]">
          <button
            type="button"
            class="rounded-full border border-slate-300 bg-white/80 px-3 py-1.5 font-medium text-slate-700 shadow-sm dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200"
            :class="sound ? 'ring-1 ring-blue-500' : ''"
            @click="sound = !sound"
          >
            声音：{{ sound ? '开' : '关' }}
          </button>
          <div class="flex overflow-hidden rounded-full border border-slate-300 bg-white/80 text-slate-700 shadow-sm dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200">
            <button
              v-for="q in (['auto', 'high', 'low'] as const)"
              :key="q"
              type="button"
              class="px-3 py-1.5 font-medium"
              :class="quality === q ? 'bg-blue-500 text-white' : ''"
              @click="quality = q"
            >
              {{ q === 'auto' ? '自动' : q === 'high' ? '高画质' : '省电' }}
            </button>
          </div>
        </div>
      </header>

      <!-- 4∶3 舞台：模拟真实页面内容压在磨砂底座下面，才看得出"磨砂" -->
      <div
        class="lens-stage relative mx-auto w-full overflow-hidden rounded-[28px] border border-white/60 bg-white shadow-[0_30px_80px_-40px_rgba(15,23,42,0.5)] dark:border-slate-700 dark:bg-slate-900"
        style="aspect-ratio: 4 / 3"
      >
        <!-- 导航后面铺一段真实内容：磨砂底座要靠它才有东西可"磨" -->
        <div class="pointer-events-none absolute inset-x-0 bottom-0 h-[26%] overflow-hidden px-[5%]">
          <div class="space-y-[6px] pt-1">
            <div
              v-for="(row, i) in [
                { name: '哈尔滨松北道闸工程', meta: '施工中 · 合同 12.8 万', v: '¥86,400', c: '#7fb3d5' },
                { name: '绥化厂区监控改造', meta: '待验收 · 32 个点位', v: '¥41,200', c: '#a3c9a8' },
                { name: '青冈县充电站', meta: '已完工 · 结算中', v: '¥19,600', c: '#f7b267' },
              ]"
              :key="i"
              class="flex items-center gap-3 rounded-xl border border-slate-200/70 bg-white/70 px-3 py-2 dark:border-slate-700/60 dark:bg-slate-800/60"
            >
              <span class="h-7 w-7 shrink-0 rounded-lg" :style="{ background: `linear-gradient(140deg, ${row.c}, ${row.c}66)` }" />
              <span class="min-w-0 flex-1">
                <span class="block truncate text-[12px] font-medium text-slate-700 dark:text-slate-200">{{ row.name }}</span>
                <span class="block truncate text-[11px] text-slate-400">{{ row.meta }}</span>
              </span>
              <span class="shrink-0 text-[12px] font-semibold tabular-nums text-slate-600 dark:text-slate-300">{{ row.v }}</span>
            </div>
          </div>
        </div>

        <div class="relative flex h-full flex-col">
          <div class="flex items-center justify-between px-[5%] pt-[4%]">
            <div>
              <p class="text-[11px] font-medium uppercase tracking-[0.14em] text-slate-400">天讯未来 · 示例页</p>
              <p class="mt-1 text-[clamp(15px,2.4vw,22px)] font-semibold text-slate-900 dark:text-slate-100">
                当前入口：{{ activeLabel }}
              </p>
            </div>
            <div class="h-8 w-8 rounded-full bg-gradient-to-br from-amber-200 to-amber-400" />
          </div>

          <div class="mt-[3%] grid flex-1 grid-cols-2 gap-[3%] px-[5%] content-start">
            <div
              v-for="n in 4"
              :key="n"
              class="rounded-2xl border border-slate-200/80 bg-white/70 p-[4%] shadow-sm dark:border-slate-700/70 dark:bg-slate-800/60"
            >
              <div class="h-2 w-1/2 rounded-full bg-slate-200 dark:bg-slate-700" />
              <div class="mt-2 h-2 w-3/4 rounded-full bg-slate-100 dark:bg-slate-700/60" />
              <div class="mt-[10%] text-[clamp(14px,2.2vw,20px)] font-semibold text-slate-800 dark:text-slate-100">
                ¥{{ (n * 1268).toLocaleString('zh-CN') }}
              </div>
            </div>
          </div>

          <!-- 导航区：横向八成宽，居中贴底 -->
          <div class="w-full px-[5%] pb-[3.5%]">
            <div class="mx-auto" style="width: 88.9%">
              <FrostedLensNav
                v-model="active"
                :items="items"
                :sound="sound"
                :quality="quality"
                @select="onSelect"
                @repress="onRepress"
              />
            </div>
          </div>
        </div>
      </div>

      <p class="mt-4 min-h-[20px] text-center text-[13px] text-slate-600 dark:text-slate-300">{{ note || '在导航上左右拖动试试：透镜会预览途经的入口，松手才确认。' }}</p>
      <p class="mt-1 text-center text-[12px] text-slate-400 dark:text-slate-500">
        键盘：← → 切换 · Home / End 首尾 · Enter 确认 · Tab 聚焦后再用方向键
      </p>
    </div>
  </div>
</template>
