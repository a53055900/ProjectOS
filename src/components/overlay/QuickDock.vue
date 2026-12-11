<script setup lang="ts">
/**
 * 一线快捷入口（右下角悬浮）
 * 成本补录 / 现场拍照 / 快速日报 / 账号权限 —— 四个高频动作不必再翻菜单找。
 * 手机端收成小胶囊，避免遮挡内容。
 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { Wallet, Camera, FileText, Users } from '@lucide/vue'
import CostEntryDrawer from './CostEntryDrawer.vue'
import FieldPhotoDrawer from './FieldPhotoDrawer.vue'
import QuickReportDrawer from './QuickReportDrawer.vue'
import AccessAdminDrawer from './AccessAdminDrawer.vue'
import { usePermission } from '@/composables/usePermission'
import { connectionState } from '@/data/connection'
import { pendingCount } from '@/data/fieldQueue'

const { canView } = usePermission()

const open = ref<'cost' | 'photo' | 'report' | 'access' | null>(null)
const expanded = ref(false)
const pending = ref(0)

const online = computed(() => connectionState.value === 'online')
const dotTone = computed(() => (connectionState.value === 'online' ? 'bg-ok' : connectionState.value === 'degraded' ? 'bg-warn' : 'bg-risk'))

const actions = computed(() =>
  [
    { key: 'cost', label: '成本补录', icon: Wallet, show: canView('cost') },
    { key: 'photo', label: '现场拍照', icon: Camera, show: canView('photo') },
    { key: 'report', label: '快速日报', icon: FileText, show: canView('report') },
    { key: 'access', label: '账号权限', icon: Users, show: true },
  ].filter((a) => a.show),
)

async function refreshPending() {
  try { pending.value = await pendingCount() } catch { pending.value = 0 }
}

let timer: number | undefined
onMounted(() => {
  void refreshPending()
  timer = window.setInterval(refreshPending, 60_000)
})
onUnmounted(() => { if (timer) window.clearInterval(timer) })
watch(() => open.value, (v) => { if (v === null) void refreshPending() })

function toggle() { expanded.value = !expanded.value }
function pick(key: 'cost' | 'photo' | 'report' | 'access') {
  open.value = key
  expanded.value = false
}
</script>

<template>
  <div class="fixed bottom-5 right-3 z-[95] hidden flex-col items-end gap-2 lg:flex">
    <TransitionGroup name="v-fade">
      <button
        v-for="a in expanded ? actions : []"
        :key="a.key"
        type="button"
        class="glass flex items-center gap-2 rounded-full px-3 py-2 text-[12.5px] text-ink-1 shadow-lg"
        @click="pick(a.key as 'cost' | 'photo' | 'report' | 'access')"
      >
        <component :is="a.icon" class="h-4 w-4" />
        {{ a.label }}
        <span v-if="a.key === 'photo' && pending" class="rounded-full bg-risk px-1.5 text-[10px] text-white">{{ pending }}</span>
      </button>
    </TransitionGroup>

    <button
      type="button"
      class="relative flex h-11 w-11 items-center justify-center rounded-full bg-[linear-gradient(180deg,rgba(10,132,255,.95),rgba(0,102,204,.92))] text-white shadow-[0_12px_26px_-10px_rgba(10,132,255,.8)] transition-transform active:scale-95"
      :title="online ? '一线快捷入口' : '当前离线：拍照、日报、成本会先存本机'"
      @click="toggle"
    >
      <span v-if="!expanded" class="text-[18px] leading-none">＋</span>
      <span v-else class="text-[16px] leading-none">✕</span>
      <span class="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-white/70" :class="dotTone" />
      <span v-if="pending" class="absolute -left-1 -top-1 rounded-full bg-risk px-1.5 text-[10px] font-semibold text-white">{{ pending }}</span>
    </button>
  </div>

  <CostEntryDrawer :open="open === 'cost'" @close="open = null" />
  <FieldPhotoDrawer :open="open === 'photo'" @close="open = null" />
  <QuickReportDrawer :open="open === 'report'" @close="open = null" />
  <AccessAdminDrawer :open="open === 'access'" @close="open = null" />
</template>