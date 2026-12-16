<script setup lang="ts">
/**
 * 扫码 / 编码输入框（带模糊查询）。
 *
 * 现场的问题：编码是 CAM-001、1210、12345 这种数字串，手输或扫码枪输错一位就成「找不到」，
 * 而 123 这种前缀在实际库存里往往同时对应 1234 和 12345 两个型号，直接取第一个就会发错货。
 *
 * 行为约定：
 * - 输入即查：精确命中（条码 / 老条码 / 编码 / 机身码 / 唯一后缀）→ 自动带出，不打断操作；
 * - 命中多个 → 下拉列出候选（编码 + 名称 + 规格 + 单位），键盘上下选、回车确认；
 * - 只有 1 个候选 → 输入满 3 位就自动补齐并带出，不用再敲回车；
 * - 扫完了没命中 → 把原文交给父组件提示（父组件决定去哪个页面登记条码）。
 */
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { barcodeService, type ScanCandidate, type ScanHit } from '@/services/barcodeService'

const props = withDefaults(
  defineProps<{
    placeholder?: string
    /** 自动聚焦（弹窗打开就等着扫码枪） */
    autofocus?: boolean
    disabled?: boolean
    /** 唯一候选自动补齐的最短输入长度，短码场景可调小 */
    autoFillFrom?: number
  }>(),
  { placeholder: '扫条码或输入编码，支持模糊查询，例：123', autofocus: false, disabled: false, autoFillFrom: 3 },
)

const emit = defineEmits<{ hit: [hit: ScanHit]; miss: [raw: string] }>()

const kw = ref('')
const cands = ref<ScanCandidate[]>([])
const open = ref(false)
const active = ref(0)
const busy = ref(false)
const inputEl = ref<HTMLInputElement | null>(null)
let timer: ReturnType<typeof setTimeout> | null = null
/** 递增序号：异步查询返回时丢弃过期结果，避免「输入 123 又改成 1234」被旧结果覆盖 */
let seq = 0

const showList = computed(() => open.value && cands.value.length > 0)
const emptyHint = computed(() => open.value && !cands.value.length && kw.value.trim().length > 0)

function clearTimer() {
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
}

/** 选中一条候选：统一回 resolve()，让箱码件数、机身码信息都按同一套规则带出来 */
async function apply(cand?: ScanCandidate) {
  const raw = (cand?.code ?? kw.value).trim()
  if (!raw || busy.value) return
  busy.value = true
  try {
    const hit = await barcodeService.resolve(raw)
    if (hit) {
      emit('hit', hit)
      kw.value = ''
      cands.value = []
      open.value = false
      active.value = 0
      await nextTick()
      inputEl.value?.focus()
    } else {
      emit('miss', raw)
      kw.value = ''
      cands.value = []
      open.value = false
    }
  } finally {
    busy.value = false
  }
}

async function query() {
  const key = kw.value.trim()
  if (!key) {
    cands.value = []
    open.value = false
    return
  }
  const my = ++seq
  const hit = await barcodeService.resolve(key)
  if (my !== seq) return
  if (hit) {
    // 精确命中（含唯一后缀）：直接带出，不弹选单
    await apply()
    return
  }
  const list = await barcodeService.suggest(key, 8)
  if (my !== seq) return
  if (list.length === 1 && (key.length >= props.autoFillFrom || list[0]!.code.toLowerCase() === key.toLowerCase())) {
    cands.value = list
    await apply(list[0])
    return
  }
  cands.value = list
  open.value = true
  active.value = 0
}

function onInput(e: Event) {
  kw.value = (e.target as HTMLInputElement).value
  clearTimer()
  timer = setTimeout(query, 180)
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'ArrowDown' && showList.value) {
    e.preventDefault()
    active.value = (active.value + 1) % cands.value.length
    return
  }
  if (e.key === 'ArrowUp' && showList.value) {
    e.preventDefault()
    active.value = (active.value - 1 + cands.value.length) % cands.value.length
    return
  }
  if (e.key === 'Escape') {
    open.value = false
    return
  }
  if (e.key === 'Enter') {
    e.preventDefault()
    clearTimer()
    if (showList.value) apply(cands.value[active.value])
    else apply()
  }
}

function onBlur() {
  // 延后关闭：点选候选项时先触发 blur，立刻关会点空
  setTimeout(() => (open.value = false), 150)
}

function kindLabel(c: ScanCandidate) {
  if (c.kind === 'barcode') return c.deviceCode ? '机身码' : c.qty > 1 ? `箱码×${c.qty}` : '条码'
  if (c.kind === 'legacy') return '旧条码'
  if (c.kind === 'serial') return 'SN'
  return '编码'
}

onBeforeUnmount(clearTimer)

defineExpose({ focus: () => inputEl.value?.focus() })
</script>

<template>
  <div class="relative w-full">
    <input
      ref="inputEl"
      :value="kw"
      type="search"
      :disabled="disabled"
      :autofocus="autofocus"
      :placeholder="placeholder"
      autocomplete="off"
      spellcheck="false"
      class="focus-ring h-10.5 w-full rounded-[14px] border border-glass-line bg-nv-2 px-3.5 text-[13.5px] text-ink-1 transition-colors placeholder:text-ink-4 hover:border-glass-line-2 disabled:opacity-40"
      @input="onInput"
      @keydown="onKeydown"
      @focus="kw.trim() && query()"
      @blur="onBlur"
    />

    <!-- 候选列表：编码在最前，名称/规格在后，一眼确认是不是那一款 -->
    <div
      v-if="showList"
      class="absolute left-0 right-0 top-[calc(100%+6px)] z-50 max-h-[260px] overflow-y-auto rounded-[14px] border border-glass-line bg-[var(--dropdown-bg)] p-1 shadow-2xl"
    >
      <button
        v-for="(c, i) in cands"
        :key="`${c.materialId}-${c.code}-${i}`"
        type="button"
        class="flex w-full items-start gap-2 rounded-[10px] px-2.5 py-2 text-left transition-colors"
        :class="i === active ? 'bg-nv-3' : 'hover:bg-nv-3/70'"
        @mouseenter="active = i"
        @mousedown.prevent="apply(c)"
      >
        <span class="mt-0.5 shrink-0 rounded-md bg-nv-3 px-1.5 py-0.5 font-mono text-[11.5px] text-ink-2">{{ c.code || '—' }}</span>
        <span class="min-w-0 flex-1">
          <span class="block truncate text-[13px] text-ink-1">{{ c.name }}</span>
          <span class="block truncate text-[11.5px] text-ink-4">
            {{ [c.spec, c.unit].filter(Boolean).join(' · ') || '—' }}
          </span>
        </span>
        <span class="mt-0.5 shrink-0 text-[11px] text-ink-4">{{ kindLabel(c) }}</span>
      </button>
    </div>

    <div v-else-if="emptyHint" class="absolute left-0 right-0 top-[calc(100%+6px)] z-50 rounded-[14px] border border-glass-line bg-[var(--dropdown-bg)] px-3 py-2.5 text-[12px] text-ink-3 shadow-xl">
      没有匹配「{{ kw.trim() }}」的编码或条码，换个关键字，或到物料档案登记条码
    </div>
  </div>
</template>