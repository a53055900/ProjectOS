<script setup lang="ts">
/** 项目切换器：玻璃下拉，工作台与多处复用 */
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useAppStore } from '@/stores/app'
import { Check, ChevronDown, FolderKanban } from '@lucide/vue'
import { moneyShort } from '@/utils'

const app = useAppStore()
const open = ref(false)
const root = ref<HTMLElement | null>(null)

const current = computed(() => app.currentProject)
/** 列表里不放已归档项目：归档就该退出日常操作视野，需要时去项目管理 › 已归档取消归档 */
const choices = computed(() => app.projects.filter((p) => p.status !== 'archived'))

function onDocClick(e: MouseEvent) {
  if (root.value && !root.value.contains(e.target as Node)) open.value = false
}
onMounted(() => document.addEventListener('click', onDocClick))
onUnmounted(() => document.removeEventListener('click', onDocClick))

function pick(id: string) {
  void app.setCurrentProject(id)
  open.value = false
}
</script>

<template>
  <div ref="root" class="relative" @keydown.esc="open=false">
    <button
      type="button"
      class="focus-ring glass flex max-w-[min(78vw,420px)] items-center gap-2.5 rounded-full py-2 pl-3 pr-3.5 transition-colors hover:border-glass-line-2"
      :aria-expanded="open" @click="open = !open"
    >
      <span class="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent/18 text-accent">
        <FolderKanban class="h-3.5 w-3.5" />
      </span>
      <span class="min-w-0 flex-1 text-left">
        <span class="block truncate text-[13.5px] font-medium text-ink-1">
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

    <Transition name="v-rise">
      <div
        v-if="open"
        class="glass glass-strong absolute left-0 top-[calc(100%+8px)] z-50 w-[min(92vw,440px)] overflow-hidden rounded-[20px] p-1.5"
      >
        <p class="px-2.5 py-1.5 text-[12px] font-medium tracking-wider text-ink-4">切换当前项目</p>
        <div class="scroll-thin max-h-[46vh] overflow-y-auto">
          <button
            v-for="p in choices"
            :key="p.id"
            type="button"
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
  </div>
</template>
