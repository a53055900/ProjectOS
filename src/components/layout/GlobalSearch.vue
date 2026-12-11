<script setup lang="ts">
/** 全局搜索：支持项目 / 任务 / 设备 IP / 材料 / 工具 / 联系人 / 问题 / 资料 / 人员 */
import { computed, nextTick, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { globalSearch, type SearchResult } from '@/services/searchService'
import { debounce } from '@/utils'
import { CornerDownLeft, Search, X } from '@lucide/vue'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const router = useRouter()
const q = ref('')
const results = ref<SearchResult[]>([])
const loading = ref(false)
const active = ref(0)
const inputEl = ref<HTMLInputElement | null>(null)

const KIND_LABEL: Record<string, string> = {
  project: '项目',
  task: '任务',
  device: '设备',
  material: '材料',
  tool: '工具',
  contact: '联系人',
  issue: '问题',
  doc: '资料',
  employee: '人员',
}

const KIND_COLOR: Record<string, string> = {
  project: '#0A84FF',
  task: '#5E5CE6',
  device: '#40C8E0',
  material: '#30D158',
  tool: '#FF9F0A',
  contact: '#BF5AF2',
  issue: '#FF453A',
  doc: '#8E8E93',
  employee: '#FF375F',
}

const grouped = computed(() => {
  const map = new Map<string, SearchResult[]>()
  results.value.forEach((r) => {
    const arr = map.get(r.kind) ?? []
    arr.push(r)
    map.set(r.kind, arr)
  })
  return [...map.entries()]
})

const runSearch = debounce(async () => {
  if (!q.value.trim()) {
    results.value = []
    return
  }
  loading.value = true
  results.value = await globalSearch(q.value)
  active.value = 0
  loading.value = false
}, 200)

watch(
  () => props.open,
  async (v) => {
    if (v) {
      q.value = ''
      results.value = []
      await nextTick()
      inputEl.value?.focus()
    }
    document.body.style.overflow = v ? 'hidden' : ''
  },
)

function go(r: SearchResult) {
  void router.push(r.route)
  emit('close')
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'ArrowDown') {
    active.value = Math.min(active.value + 1, results.value.length - 1)
    e.preventDefault()
  } else if (e.key === 'ArrowUp') {
    active.value = Math.max(active.value - 1, 0)
    e.preventDefault()
  } else if (e.key === 'Enter') {
    const hit = results.value[active.value]
    if (hit) go(hit)
  } else if (e.key === 'Escape') {
    emit('close')
  }
}
</script>

<template>
  <Teleport to="body">
    <Transition name="v-fade">
      <div
        v-if="open"
        class="fixed inset-0 z-[150] flex items-start justify-center px-4 pt-[10vh]"
        @keydown="onKey"
      >
        <div class="absolute inset-0 bg-black/60 backdrop-blur-[4px]" @click="emit('close')" />
        <div class="glass glass-strong anim-pop relative w-full max-w-[620px] overflow-hidden rounded-[26px]">
          <div class="hairline-b flex items-center gap-3 px-4 py-3.5">
            <Search class="h-4.5 w-4.5 shrink-0 text-ink-3" />
            <input
              ref="inputEl"
              v-model="q"
              type="text"
              placeholder="搜索项目、设备 IP、材料、任务、联系人…"
              class="flex-1 bg-transparent text-[15px] text-ink-1 placeholder:text-ink-4 focus:outline-none"
              @input="runSearch"
              @keydown="onKey"
            />
            <button
              type="button"
              class="grid h-7 w-7 place-items-center rounded-full text-ink-3 transition-colors hover:bg-nv-5 hover:text-ink-1"
              @click="emit('close')"
            >
              <X class="h-4 w-4" />
            </button>
          </div>

          <div class="scroll-thin max-h-[52vh] overflow-y-auto p-2">
            <p v-if="loading" class="px-3 py-8 text-center text-[13px] text-ink-4">搜索中…</p>
            <p v-else-if="q && !results.length" class="px-3 py-8 text-center text-[13px] text-ink-4">
              未找到与「{{ q }}」相关的内容
            </p>
            <p v-else-if="!q" class="px-3 py-8 text-center text-[13px] text-ink-4">
              试试搜索 IP 地址 192.168.10.101，或项目名称、设备型号、联系人
            </p>

            <div v-for="[kind, list] in grouped" :key="kind" class="mb-1">
              <p class="px-3 py-1.5 text-[10.5px] font-medium tracking-wider text-ink-4">
                {{ KIND_LABEL[kind] }}
              </p>
              <button
                v-for="r in list"
                :key="r.id"
                type="button"
                class="flex w-full items-center gap-3 rounded-[14px] px-3 py-2.5 text-left transition-colors"
                :class="results[active]?.id === r.id ? 'bg-nv-5' : 'hover:bg-nv-3'"
                @click="go(r)"
                @mouseenter="active = results.findIndex((x) => x.id === r.id)"
              >
                <span
                  class="h-7 w-7 shrink-0 rounded-[10px] text-[10.5px] font-medium leading-7"
                  :style="{
                    background: KIND_COLOR[kind] + '24',
                    color: KIND_COLOR[kind],
                    textAlign: 'center',
                  }"
                >
                  {{ KIND_LABEL[kind]![0] }}
                </span>
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-[13.5px] text-ink-1">{{ r.title }}</span>
                  <span class="block truncate text-[11.5px] text-ink-3">{{ r.subtitle }}</span>
                </span>
                <span v-if="r.meta" class="t-num hidden shrink-0 text-[11px] text-ink-4 sm:block">{{ r.meta }}</span>
                <CornerDownLeft class="h-3.5 w-3.5 shrink-0 text-ink-4" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
