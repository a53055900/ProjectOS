<script setup lang="ts">
/** 快捷新增：项目施工场景下的 8 个高频动作 */
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { usePermission } from '@/composables/usePermission'
import type { PermModule } from '@/constants/permissions'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import {
  Camera,
  ClipboardList,
  Cpu,
  ListChecks,
  PackagePlus,
  TriangleAlert,
  Truck,
  Wrench,
  type LucideIcon,
} from '@lucide/vue'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const router = useRouter()
const { canEdit } = usePermission()

const ACTIONS: { label: string; icon: LucideIcon; to: string; color: string; perm: PermModule }[] = [
  { label: '新增任务', icon: ListChecks, to: '/tasks?new=1', color: '#0A84FF', perm: 'task' },
  { label: '填写日报', icon: ClipboardList, to: '/reports?new=1', color: '#30D158', perm: 'report' },
  { label: '材料入库', icon: PackagePlus, to: '/materials?new=in', color: '#40C8E0', perm: 'material' },
  { label: '材料出库', icon: Truck, to: '/materials?new=out', color: '#FF9F0A', perm: 'material' },
  { label: '新增设备', icon: Cpu, to: '/devices?new=1', color: '#BF5AF2', perm: 'device' },
  { label: '借用工具', icon: Wrench, to: '/tools?new=borrow', color: '#5E5CE6', perm: 'tool' },
  { label: '提交问题', icon: TriangleAlert, to: '/issues?new=1', color: '#FF453A', perm: 'issue' },
  { label: '上传照片', icon: Camera, to: '/photos?new=1', color: '#FF375F', perm: 'photo' },
]

/** 只保留当前角色有权新增的动作 */
const actions = computed(() => ACTIONS.filter((a) => canEdit(a.perm)))

function go(to: string) {
  void router.push(to)
  emit('close')
}
</script>

<template>
  <GlassSheet :open="props.open" title="快捷新增" subtitle="选择要执行的现场操作" size="auto" @close="emit('close')">
    <div class="grid grid-cols-4 gap-3 pt-1 sm:grid-cols-4">
      <button
        v-for="a in actions"
        :key="a.label"
        type="button"
        class="focus-ring group flex flex-col items-center gap-2 rounded-[18px] p-2 transition-transform active:scale-95"
        @click="go(a.to)"
      >
        <span
          class="grid h-[52px] w-[52px] place-items-center rounded-[18px] transition-transform duration-200 group-hover:scale-105"
          :style="{ background: a.color + '1F', boxShadow: `0 8px 20px -10px ${a.color}90` }"
        >
          <component :is="a.icon" class="h-5.5 w-5.5" :style="{ color: a.color }" :stroke-width="1.9" />
        </span>
        <span class="text-[11.5px] font-medium text-ink-2 group-hover:text-ink-1">{{ a.label }}</span>
      </button>
    </div>
  </GlassSheet>
</template>
