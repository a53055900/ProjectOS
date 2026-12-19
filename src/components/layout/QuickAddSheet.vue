<script setup lang="ts">
/** 快捷新增：项目施工场景下的高频动作（手机端主入口） */
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { usePermission } from '@/composables/usePermission'
import { getStoredServerSession } from '@/data/serverSession'
import type { PermModule } from '@/constants/permissions'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import CostEntryDrawer from '@/components/overlay/CostEntryDrawer.vue'
import FieldPhotoDrawer from '@/components/overlay/FieldPhotoDrawer.vue'
import {
  Camera,
  ClipboardList,
  ListChecks,
  PackagePlus,
  Truck,
  Wallet,
  type LucideIcon,
} from '@lucide/vue'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const router = useRouter()
const { canEdit, canView } = usePermission()
const isWorker = getStoredServerSession()?.role === 'worker'

type DrawerKey = 'cost' | 'photo'
type Action = {
  label: string
  icon: LucideIcon
  color: string
  /** 跳页面 or 直接开覆盖层 */
  to?: string
  drawer?: DrawerKey
  perm?: PermModule
  needView?: PermModule
  adminOnly?: boolean
}

/**
 * 只留「现场真的要随手做」的 6 个动作。
 * 判断标准：侧栏里已经有入口的（签到、工具借用、问题、设备）不再重复出现在这里，
 * 否则 12 个按钮等于 12 个都重要，用户每次都要重读一遍全部标签。
 */
const ACTIONS: Action[] = [
  { label: '新增任务', icon: ListChecks, to: '/tasks?new=1', color: '#0A84FF', perm: 'task' },
  { label: '填写日报', icon: ClipboardList, to: '/reports?new=1', color: '#30D158', perm: 'report' },
  { label: '现场拍照', icon: Camera, drawer: 'photo', color: '#FF9F0A', needView: 'photo' },
  { label: '材料入库', icon: PackagePlus, to: '/inventory?new=in', color: '#40C8E0', perm: 'material' },
  // 「出库」这个词在仓管嘴里既可能指调拨也可能指领用，而两者成本规则相反，
  // 所以这里写清楚是「领用」；只挪仓库的调拨留在库存中心里，避免误点记错成本。
  { label: '材料领用', icon: Truck, to: '/inventory?new=out', color: '#FF6B35', perm: 'material' },
  { label: '成本补录', icon: Wallet, drawer: 'cost', color: '#FFD60A', needView: 'cost' },
]

/** 只保留当前角色有权执行的动作 */
const actions = computed(() =>
  ACTIONS.filter((a) => {
    if (a.adminOnly && isWorker) return false
    if (a.perm && !canEdit(a.perm)) return false
    if (a.perm && isWorker && a.perm === 'task') return false
    if (a.needView && !canView(a.needView)) return false
    return true
  }),
)

/* 覆盖层式动作：手机上没有对应页面，这里直接开 */
const drawer = ref<DrawerKey | null>(null)

function run(a: Action) {
  if (a.drawer) {
    emit('close')
    // 等抽屉收起再开覆盖层，避免两层动画打架
    window.setTimeout(() => (drawer.value = a.drawer!), 180)
    return
  }
  if (a.to) {
    void router.push(a.to)
    emit('close')
  }
}
</script>

<template>
  <GlassSheet :open="props.open" title="快捷新增" subtitle="现场最常用的 6 个动作" size="auto" @close="emit('close')">
    <div class="grid grid-cols-3 gap-3 pt-1">
      <button
        v-for="a in actions"
        :key="a.label"
        type="button"
        class="focus-ring group m-drop flex flex-col items-center gap-2 rounded-[16px] p-2 transition-transform active:scale-95"
        :style="{ animationDelay: `${actions.indexOf(a) * 26}ms` }"
        @click="run(a)"
      >
        <span
          class="grid h-[52px] w-[52px] place-items-center rounded-[16px] transition-transform duration-200 group-hover:scale-105"
          :style="{ background: a.color + '1F', boxShadow: `0 8px 20px -10px ${a.color}90` }"
        >
          <component :is="a.icon" class="h-5.5 w-5.5" :style="{ color: a.color }" :stroke-width="1.9" />
        </span>
        <span class="text-[12px] font-medium text-ink-2 group-hover:text-ink-1">{{ a.label }}</span>
      </button>
    </div>
  </GlassSheet>

  <CostEntryDrawer :open="drawer === 'cost'" @close="drawer = null" />
  <FieldPhotoDrawer :open="drawer === 'photo'" @close="drawer = null" />
</template>