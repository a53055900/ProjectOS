<script setup lang="ts">
/**
 * 玻璃下拉菜单（单选 / 多选）
 *
 * 为什么要 Teleport + fixed：卡片容器 `GlassCard` 带 overflow-hidden，
 * 原生 <select> 与卡内绝对定位弹层都会被裁掉——这正是「下拉菜单文字显示不全」的原因。
 * 面板统一挂到 body，按触发器位置定位，并对文本做不换行 + 省略 + title 兜底。
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { ChevronDown, Check, Search } from '@lucide/vue'

interface Opt { value: string; label: string; hint?: string; dot?: string }

const props = withDefaults(
  defineProps<{
    label: string
    options: Opt[]
    /** 单选传 string，多选传 string[] */
    modelValue: string | string[]
    multiple?: boolean
    width?: number
    searchable?: boolean
    icon?: unknown
  }>(),
  { multiple: false, width: 300, searchable: false },
)

const emit = defineEmits<{ 'update:modelValue': [string | string[]] }>()

const open = ref(false)
const triggerEl = ref<HTMLElement | null>(null)
const panelEl = ref<HTMLElement | null>(null)
const pos = ref({ top: 0, left: 0, width: 300, maxH: 320 })
const keyword = ref('')

const selected = computed<string[]>(() =>
  Array.isArray(props.modelValue) ? props.modelValue : props.modelValue ? [props.modelValue] : [],
)

const summary = computed(() => {
  if (!selected.value.length) return '全部'
  if (!props.multiple) {
    return props.options.find((o) => o.value === selected.value[0])?.label ?? '全部'
  }
  if (selected.value.length === 1) {
    return props.options.find((o) => o.value === selected.value[0])?.label ?? '已选 1 项'
  }
  return `已选 ${selected.value.length} 项`
})

const filtered = computed(() => {
  const k = keyword.value.trim().toLowerCase()
  if (!k) return props.options
  return props.options.filter((o) => o.label.toLowerCase().includes(k) || (o.hint ?? '').toLowerCase().includes(k))
})

function place() {
  const el = triggerEl.value
  if (!el) return
  const r = el.getBoundingClientRect()
  const vw = window.innerWidth
  const vh = window.innerHeight
  const w = Math.min(Math.max(props.width, 260), Math.max(260, vw - 24))
  let left = r.left
  if (left + w > vw - 12) left = Math.max(12, vw - 12 - w)
  const below = vh - r.bottom - 16
  const above = r.top - 16
  const want = Math.min(360, 120 + props.options.length * 36)
  const maxH = Math.max(180, Math.min(want, below > 220 || below >= above ? below : above))
  const top = below >= Math.min(maxH, 220) || below >= above ? r.bottom + 8 : Math.max(12, r.top - 8 - maxH)
  pos.value = { top, left, width: w, maxH }
}

function toggle() {
  open.value = !open.value
  if (open.value) {
    keyword.value = ''
    nextTick(place)
  }
}

function close() { open.value = false }

function isOn(v: string) { return selected.value.includes(v) }

function pick(v: string) {
  if (props.multiple) {
    const next = isOn(v) ? selected.value.filter((x) => x !== v) : [...selected.value, v]
    emit('update:modelValue', next)
    nextTick(place)
    return
  }
  emit('update:modelValue', v)
  close()
}

function toggleAll() {
  const all = filtered.value.map((o) => o.value)
  const every = all.every((v) => isOn(v))
  const base = selected.value.filter((v) => !all.includes(v))
  emit('update:modelValue', every ? base : [...base, ...all])
  nextTick(place)
}

function onDocDown(e: PointerEvent) {
  if (!open.value) return
  const t = e.target as Node
  if (triggerEl.value?.contains(t) || panelEl.value?.contains(t)) return
  close()
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && open.value) close()
}

function onMove() { if (open.value) place() }

/* V4：四个全局监听只在展开时挂载，收起即解绑。
   一个页面常有几十个下拉，常驻挂载会让 window/document 监听器随路由累积。 */
let bound = false
function bindGlobal() {
  if (bound) return
  document.addEventListener('pointerdown', onDocDown, true)
  document.addEventListener('keydown', onKey)
  window.addEventListener('scroll', onMove, true)
  window.addEventListener('resize', onMove)
  bound = true
}
function unbindGlobal() {
  if (!bound) return
  document.removeEventListener('pointerdown', onDocDown, true)
  document.removeEventListener('keydown', onKey)
  window.removeEventListener('scroll', onMove, true)
  window.removeEventListener('resize', onMove)
  bound = false
}
watch(open, (v) => (v ? bindGlobal() : unbindGlobal()))
onBeforeUnmount(unbindGlobal)

watch(() => props.options.length, () => { if (open.value) nextTick(place) })
</script>

<template>
  <div ref="triggerEl" class="relative">
    <button
      type="button"
      class="focus-ring flex h-9 max-w-[min(86vw,300px)] items-center gap-1.5 rounded-full border px-3 text-[12.5px] transition-colors max-sm:h-8 max-sm:gap-1 max-sm:px-2.5 max-sm:text-[12px]"
      :class="selected.length
        ? 'border-accent/35 bg-accent/10 text-ink-1'
        : 'border-glass-line bg-nv-2/70 text-ink-2 hover:border-glass-line-2 hover:text-ink-1'"
      :aria-expanded="open"
      @click="toggle"
    >
      <component :is="icon" v-if="icon" class="h-3.5 w-3.5 shrink-0 opacity-70" :stroke-width="2.1" />
      <span class="shrink-0 text-ink-3">{{ label }}</span>
      <span class="truncate font-medium">{{ summary }}</span>
      <ChevronDown class="h-3.5 w-3.5 shrink-0 opacity-60 transition-transform" :class="open && 'rotate-180'" />
    </button>

    <Teleport to="body">
      <Transition name="dd">
        <div
          v-if="open"
          ref="panelEl"
          class="glass glass-strong dd-panel fixed z-[300] overflow-hidden rounded-[18px] p-1.5"
          :style="{ top: `${pos.top}px`, left: `${pos.left}px`, width: `${pos.width}px` }"
          role="listbox"
        >
          <div v-if="searchable" class="mb-1 flex items-center gap-1.5 rounded-[12px] bg-nv-2/70 px-2.5">
            <Search class="h-3.5 w-3.5 shrink-0 text-ink-4" />
            <input
              v-model="keyword"
              class="h-8 w-full bg-transparent text-[12.5px] text-ink-1 placeholder:text-ink-4 focus:outline-none"
              placeholder="搜索"
            />
          </div>

          <div class="overflow-y-auto overscroll-contain" :style="{ maxHeight: `${pos.maxH - 12}px` }">
            <button
              v-for="o in filtered"
              :key="o.value"
              type="button"
              class="flex w-full items-center gap-2 rounded-[12px] px-2 py-2 text-left text-[12.5px] transition-colors hover:bg-nv-3/70"
              :class="isOn(o.value) ? 'text-ink-1 font-medium' : 'text-ink-2'"
              :title="o.label"
              @click="pick(o.value)"
            >
              <span
                class="grid h-4 w-4 shrink-0 place-items-center rounded-[5px] border transition-colors"
                :class="isOn(o.value) ? 'border-accent bg-accent text-white' : 'border-glass-line-2 bg-nv-1/60'"
              >
                <Check v-if="isOn(o.value)" class="h-3 w-3" :stroke-width="3" />
              </span>
              <span class="min-w-0 flex-1 truncate">{{ o.label }}</span>
              <span v-if="o.hint" class="shrink-0 text-[12px] text-ink-4">{{ o.hint }}</span>
            </button>
            <p v-if="!filtered.length" class="px-2 py-3 text-center text-[12px] text-ink-4">没有匹配项</p>
          </div>

          <div v-if="multiple && filtered.length > 1" class="mt-1 flex items-center justify-between border-t border-glass-line/70 px-2 pt-1.5">
            <button type="button" class="text-[12px] text-accent hover:opacity-70" @click="toggleAll">
              {{ filtered.every((o) => isOn(o.value)) ? '清空' : '全选' }}
            </button>
            <button type="button" class="text-[12px] text-ink-4 hover:text-ink-2" @click="close">完成</button>
          </div>

          <slot name="extra" />
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
.dd-panel {
  background-color: rgba(255, 255, 255, 0.82);
  transform-origin: top left;
  box-shadow: 0 24px 60px -24px rgba(10, 20, 40, 0.45), 0 2px 8px -2px rgba(10, 20, 40, 0.18);
}
.dd-enter-active,
.dd-leave-active {
  transition: opacity 150ms ease, transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
}
.dd-enter-from,
.dd-leave-to {
  opacity: 0;
  transform: translateY(-4px) scale(0.98);
}
:root[data-theme='dark'] .dd-panel {
  background-color: rgba(30, 32, 40, 0.9);
}
</style>