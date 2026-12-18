<script setup lang="ts">
/** 数据卡片：大数字 + 小标题 + 趋势/提示，工作台核心视觉元素
 *  动效：点击卡片 → 容器从卡片原位平滑放大铺满屏幕（FLIP），关闭时反向缩回。
 */
import { onUnmounted, ref, type Component } from 'vue'
import GlassCard from './GlassCard.vue'

const props = withDefaults(
  defineProps<{
    label: string
    value: string | number
    unit?: string
    hint?: string
    trend?: number
    tone?: 'accent' | 'ok' | 'warn' | 'risk' | 'violet' | 'teal' | 'idle'
    /** 迷你趋势数据 */
    spark?: number[]
    dense?: boolean
    /** 是否允许点击放大（默认允许） */
    expandable?: boolean
    /** 静默态：0 值或次要指标用，数字收小、去色、不抢注意力 */
    quiet?: boolean
    /** 图标：给了就渲染成渐变图标块（工作台 KPI 卡用） */
    icon?: Component
  }>(),
  { tone: 'accent', expandable: true },
)

const TONE = {
  accent: '#0A84FF',
  ok: '#30D158',
  warn: '#FF9F0A',
  risk: '#FF453A',
  violet: '#BF5AF2',
  teal: '#40C8E0',
  idle: '#8E8E93',
} as const

function sparkPath(points: number[], h = 28) {
  if (!points.length) return ''
  const max = Math.max(...points, 1)
  const min = Math.min(...points, 0)
  const span = max - min || 1
  return points
    .map((p, i) => {
      const x = (i / Math.max(1, points.length - 1)) * 100
      const y = h - 2 - ((p - min) / span) * (h - 4)
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')
}

/* ---------------- 点击放大（共享元素式 FLIP） ---------------- */
const host = ref<HTMLElement | null>(null)
const zooming = ref(false)
const visible = ref(false)
const layerStyle = ref<Record<string, string>>({})

function openZoom() {
  if (!props.expandable) return
  const el = host.value?.querySelector<HTMLElement>('[data-stat-card]')?.getBoundingClientRect()
  if (!el) return
  const narrow = window.innerWidth < 640
  const w = Math.min(narrow ? window.innerWidth - 20 : 880, window.innerWidth - 20)
  const h = Math.min(narrow ? window.innerHeight - 120 : 470, window.innerHeight - 100)
  const target = { left: (window.innerWidth - w) / 2, top: (window.innerHeight - h) / 2, width: w, height: h }
  layerStyle.value = {
    left: `${target.left}px`,
    top: `${target.top}px`,
    width: `${target.width}px`,
    height: `${target.height}px`,
    transform: `translate(${el.left - target.left}px, ${el.top - target.top}px) scale(${(el.width / target.width).toFixed(4)}, ${(el.height / target.height).toFixed(4)})`,
    borderRadius: '26px',
    opacity: '1',
  }
  zooming.value = true
  visible.value = true
  document.body.style.overflow = 'hidden'
  document.addEventListener('keydown', onKey)
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      layerStyle.value = { ...layerStyle.value, transform: 'translate(0,0) scale(1,1)' }
    }),
  )
}

function closeZoom() {
  const el = host.value?.querySelector<HTMLElement>('[data-stat-card]')?.getBoundingClientRect()
  if (el && layerStyle.value.width) {
    const left = parseFloat(String(layerStyle.value.left))
    const top = parseFloat(String(layerStyle.value.top))
    const w = parseFloat(String(layerStyle.value.width))
    const h = parseFloat(String(layerStyle.value.height))
    layerStyle.value = {
      ...layerStyle.value,
      transform: `translate(${el.left - left}px, ${el.top - top}px) scale(${(el.width / w).toFixed(4)}, ${(el.height / h).toFixed(4)})`,
      opacity: '0',
    }
  }
  zooming.value = false
  document.body.style.overflow = ''
  document.removeEventListener('keydown', onKey)
  window.setTimeout(() => (visible.value = false), 380)
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') closeZoom()
}
onUnmounted(() => {
  document.removeEventListener('keydown', onKey)
  if (visible.value) document.body.style.overflow = ''
})
</script>

<template>
  <div ref="host" class="relative">
    <div data-stat-card class="h-full" style="container-type: inline-size">
      <GlassCard
        :padding="dense ? 'sm' : 'md'"
        hover
        class="group h-full"
        :class="expandable ? 'cursor-pointer' : ''"
        @click="openZoom"
      >
        <div class="flex items-start gap-3">
          <span
            v-if="icon"
            class="grid h-10 w-10 shrink-0 place-items-center rounded-[14px] text-white"
            :style="{
              backgroundColor: TONE[tone],
              backgroundImage:
                'linear-gradient(150deg, rgba(255,255,255,0.18), rgba(255,255,255,0) 42%, rgba(0,0,0,0.2))',
              boxShadow: `0 12px 24px -14px ${TONE[tone]}, inset 0 1px 0 rgba(255,255,255,0.35)`,
            }"
          >
            <component :is="icon" class="h-5 w-5" :stroke-width="2" />
          </span>
          <span class="min-w-0 flex-1 pt-0.5 text-[12px] font-medium text-ink-3">{{ label }}</span>
          <span
            v-if="trend !== undefined"
            class="t-num shrink-0 rounded-full px-1.5 py-0.5 text-[12px] font-medium"
            :style="{
              color: trend >= 0 ? 'var(--badge-ok-fg)' : 'var(--badge-risk-fg)',
              background: trend >= 0 ? 'var(--badge-ok-bg)' : 'var(--badge-risk-bg)',
            }"
          >
            {{ trend >= 0 ? '+' : '' }}{{ trend }}%
          </span>
        </div>

        <div class="mt-2.5 flex items-end gap-1.5">
          <span
            class="t-num t-display font-semibold whitespace-nowrap tabular-nums"
            :class="[
              quiet ? 'text-ink-3' : 'text-ink-1',
              quiet ? 'text-[clamp(15px,14cqw,24px)] leading-none' : (dense ? 'text-[clamp(15px,16cqw,26px)]' : 'text-[clamp(17px,17cqw,34px)] leading-none'),
            ]"
          >
            {{ value }}
          </span>
          <span v-if="unit" class="pb-1 text-[12px] text-ink-3">{{ unit }}</span>
        </div>

        <div class="mt-2 flex items-end justify-between gap-3">
          <p class="stat-hint truncate text-[12px] text-ink-4">{{ hint ?? '—' }}</p>
          <svg v-if="spark && spark.length" class="h-7 w-20 shrink-0 overflow-visible" viewBox="0 0 100 28" preserveAspectRatio="none">
            <path
              :d="sparkPath(spark)"
              fill="none"
              :stroke="TONE[tone]"
              stroke-width="1.6"
              stroke-linecap="round"
              stroke-linejoin="round"
              :style="{ filter: `drop-shadow(0 0 4px ${TONE[tone]}80)` }"
            />
          </svg>
        </div>

        <div
          class="pointer-events-none absolute inset-x-0 -bottom-16 h-28 blur-2xl transition-opacity duration-300"
          :class="quiet ? 'opacity-0' : 'opacity-70 group-hover:opacity-100'"
          :style="{ background: `radial-gradient(closest-side, ${TONE[tone]}2E, transparent)` }"
        />
      </GlassCard>
    </div>

    <!-- 放大后的详细视图 -->
    <Teleport to="body">
      <div v-if="visible">
        <div class="fixed inset-0 z-[150] bg-black/45 backdrop-blur-[2px]" @click="closeZoom" />
        <div class="card-zoom-layer glass glass-strong" :style="layerStyle">
          <div class="flex h-full flex-col p-6 sm:p-8">
            <div class="flex items-start justify-between gap-4">
              <div>
                <p class="text-[13px] font-medium text-ink-3">{{ label }}</p>
                <div class="mt-3 flex items-end gap-2">
                  <span class="t-num t-display text-[52px] font-semibold leading-none text-ink-1 sm:text-[64px]">{{ value }}</span>
                  <span v-if="unit" class="pb-2 text-[15px] text-ink-3">{{ unit }}</span>
                </div>
                <p v-if="trend !== undefined" class="mt-2 text-[12px]" :class="trend >= 0 ? 'text-ok' : 'text-risk'">
                  环比 {{ trend >= 0 ? '+' : '' }}{{ trend }}%
                </p>
              </div>
              <button
                type="button"
                class="focus-ring grid h-9 w-9 shrink-0 place-items-center rounded-full bg-nv-4 text-ink-2 transition-transform duration-200 hover:scale-105 hover:text-ink-1"
                aria-label="返回"
                @click="closeZoom"
              >
                <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>

            <p class="mt-4 text-[13px] leading-relaxed text-ink-2">{{ hint ?? '这个指标暂时没有更多说明。' }}</p>

            <div v-if="spark && spark.length" class="mt-6 rounded-2xl border border-glass-line bg-nv-1 p-4">
              <p class="mb-2 text-[12px] text-ink-4">近 {{ spark.length }} 期走势</p>
              <svg class="h-[180px] w-full overflow-visible" viewBox="0 0 100 60" preserveAspectRatio="none">
                <path
                  :d="sparkPath(spark, 58)"
                  fill="none"
                  :stroke="TONE[tone]"
                  stroke-width="1.4"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  :style="{ filter: `drop-shadow(0 0 6px ${TONE[tone]}90)` }"
                />
              </svg>
            </div>

            <div class="mt-5 grid flex-1 grid-cols-1 gap-3 content-start sm:grid-cols-2">
              <div class="rounded-2xl border border-glass-line bg-nv-1 p-4">
                <p class="text-[12px] text-ink-4">统计口径</p>
                <p class="mt-1 text-[12px] leading-relaxed text-ink-2">
                  按当前工作区实时汇总，已排除已删除与（若已隐藏）演示数据。
                </p>
              </div>
              <div class="rounded-2xl border border-glass-line bg-nv-1 p-4">
                <p class="text-[12px] text-ink-4">数据来源</p>
                <p class="mt-1 text-[12px] leading-relaxed text-ink-2">
                  服务器数据库 {{ new Date().toLocaleDateString('zh-CN') }} 实时查询，刷新页面即更新。
                </p>
              </div>
            </div>

            <p class="mt-4 text-[12px] text-ink-4">点击空白处或按 Esc 返回</p>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>