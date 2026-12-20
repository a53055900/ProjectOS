<script setup lang="ts">
/**
 * 项目切换器：玻璃下拉，工作台与多处复用
 *
 * 【为什么用 Teleport + fixed】
 * 这个控件通常放在 Hero 玻璃卡片里，而 `.glass` 带 `isolation: isolate` 会建新的层叠上下文，
 * 加上 iOS Safari 对 backdrop-filter 图层的处理差异，absolute 下拉在真机上会被后面的卡片盖住、
 * 表现为「点了没反应」。所以面板改挂到 body、用 fixed 定位在按钮正下方，彻底不受祖先层叠/裁剪影响。
 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useAppStore } from '@/stores/app'
import { Check, ChevronDown, FolderKanban } from '@lucide/vue'
import { moneyShort } from '@/utils'
import { useToast } from '@/composables/useToast'

const app = useAppStore()
const toast = useToast()
const open = ref(false)
const btn = ref<HTMLElement | null>(null)
const panel = ref<HTMLElement | null>(null)
/** 面板在视口中的位置（打开那一刻按按钮位置算） */
const pos = ref({ x: 12, y: 120, w: 320 })

const current = computed(() => app.currentProject)
/** 列表里不放已归档项目：归档就该退出日常操作视野，需要时去项目管理 › 已归档取消归档 */
const choices = computed(() => app.projects.filter((p) => p.status !== 'archived'))

function computePos() {
  const r = btn.value?.getBoundingClientRect()
  if (!r) return
  /* 左边缘跟按钮对齐，右侧留 12px；宽度不够时先保左对齐再收窄，避免面板突出卡片外 */
  const minW = Math.min(268, window.innerWidth - 24)
  const x = Math.min(Math.max(12, r.left), window.innerWidth - minW - 12)
  const w = Math.min(420, window.innerWidth - x - 12)
  const y = Math.min(r.bottom + 8, window.innerHeight - 160)
  pos.value = { x, y, w }
}

function toggle() {
  if (open.value) {
    open.value = false
    return
  }
  computePos()
  open.value = true
  startWatch()
}

function onDocClick(e: MouseEvent) {
  const t = e.target as Node | null
  if (!t) return
  if (btn.value?.contains(t) || panel.value?.contains(t)) return
  open.value = false
}
/** 按钮一动位置就不对了，直接收起，避免面板飘在别处（页面滚动容器不一定是 window，所以盯按钮本身） */
let rafId = 0
let anchor = { x: 0, y: 0 }
function watchAnchor() {
  const r = btn.value?.getBoundingClientRect()
  if (!r) return
  if (Math.abs(r.top - anchor.y) > 1 || Math.abs(r.left - anchor.x) > 1) {
    open.value = false
    return
  }
  rafId = requestAnimationFrame(watchAnchor)
}
function stopWatch() {
  if (rafId) cancelAnimationFrame(rafId)
  rafId = 0
}
function startWatch() {
  const r = btn.value?.getBoundingClientRect()
  if (r) anchor = { x: r.left, y: r.top }
  stopWatch()
  rafId = requestAnimationFrame(watchAnchor)
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') open.value = false
}

onMounted(() => {
  document.addEventListener('click', onDocClick)
  window.addEventListener('resize', stopWatch)
  window.addEventListener('keydown', onKey)
})
onUnmounted(() => {
  document.removeEventListener('click', onDocClick)
  window.removeEventListener('resize', stopWatch)
  window.removeEventListener('keydown', onKey)
  stopWatch()
})

/**
 * 切换项目：先等真的切完再报成功。
 * 历史 bug：这里 `void setCurrentProject(id)` 后无条件 toast 成功。
 * 一旦上面的响应式链路出问题，用户看到「已切换到 xxx」但页面不动 —— 比没提示更糟。
 * 现在按写入结果判定，切换失败明确告知并保留面板（方便重试）。
 */
async function pick(id: string) {
  const target = choices.value.find((p) => p.id === id)
  try {
    await app.setCurrentProject(id)
    if (app.settings.currentProjectId !== id) throw new Error('selection not applied')
    if (target) toast.ok(`已切换到「${target.name}」`)
    open.value = false
    stopWatch()
  } catch (e) {
    console.warn('[ProjectSwitcher] 切换项目失败', e)
    toast.err('切换项目失败，请重试')
  }
}

watch(open, (v) => {
  if (!v) stopWatch()
})
</script>

<template>
  <div class="relative">
    <button
      ref="btn"
      type="button"
      class="focus-ring glass flex max-w-[min(78vw,420px)] items-center gap-2.5 rounded-full py-2 pl-3 pr-3.5 transition-colors hover:border-glass-line-2"
      :aria-expanded="open"
      aria-haspopup="listbox"
      @click.stop="toggle"
    >
      <span class="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent/18 text-accent">
        <FolderKanban class="h-3.5 w-3.5" />
      </span>
      <span class="min-w-0 flex-1 text-left">
        <span class="block truncate text-[13px] font-medium text-ink-1">
          {{ current?.name ?? '暂无项目' }}
        </span>
      </span>
      <span v-if="current" class="t-num hidden shrink-0 text-[12px] text-ink-3 sm:block">
        ¥{{ moneyShort(current.contractAmount) }}
      </span>
      <ChevronDown
        class="h-4 w-4 shrink-0 text-ink-3 transition-transform duration-300"
        :class="open ? 'rotate-180' : ''"
      />
    </button>

    <Teleport to="body">
      <Transition name="v-rise">
        <div
          v-if="open"
          ref="panel"
          class="fixed z-[140] overflow-hidden rounded-[20px] border border-glass-line bg-glass-3 p-1.5 shadow-float"
          :style="{ left: pos.x + 'px', top: pos.y + 'px', width: pos.w + 'px' }"
          role="listbox"
          aria-label="切换当前项目"
          @click.stop
        >
          <p class="px-2.5 py-1.5 text-[12px] font-medium tracking-wider text-ink-4">切换当前项目</p>
          <p v-if="!choices.length" class="px-3 pb-2.5 pt-1 text-[12.5px] leading-relaxed text-ink-3">
            这个账号下没有可以切换的项目。
          </p>
          <div class="scroll-thin max-h-[min(52vh,420px)] overflow-y-auto">
            <button
              v-for="p in choices"
              :key="p.id"
              type="button"
              role="option"
              :aria-selected="p.id === app.settings.currentProjectId"
              class="flex w-full items-start gap-2.5 rounded-[14px] px-2.5 py-2 text-left transition-colors"
              :class="p.id === app.settings.currentProjectId ? 'bg-nv-5' : 'hover:bg-nv-3'"
              @click="pick(p.id)"
            >
              <span class="min-w-0 flex-1">
                <span class="block break-words text-[13px] leading-snug text-ink-1">{{ p.name }}</span>
                <span class="block break-words text-[12px] leading-snug text-ink-3">{{ p.customer }}</span>
              </span>
              <Check v-if="p.id === app.settings.currentProjectId" class="h-4 w-4 shrink-0 text-accent" />
            </button>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>