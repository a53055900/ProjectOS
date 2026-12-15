<script setup lang="ts">
/** 项目设备台账 */
import { onMounted, ref } from 'vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassSkeleton from '@/components/glass/GlassSkeleton.vue'
import DeviceForm from '@/components/forms/DeviceForm.vue'
import { deviceService } from '@/services/deviceService'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { DEVICE_STATUS, labelOf, type Option } from '@/constants'
import type { Device, DeviceStatus, Project } from '@/models'
import { Cpu, Pencil, Plus, Trash2 } from '@lucide/vue'

const props = defineProps<{ projectId: string; project: Project }>()
const { empName } = useLookups()
const toast = useToast()

const devices = ref<Device[]>([])
const loading = ref(true)
const error = ref<string | null>(null)
const sheetOpen = ref(false)
const editing = ref<Partial<Device> | null>(null)

async function load() {
  loading.value = true
  error.value = null
  try {
  devices.value = await deviceService.byProject(props.projectId)
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    error.value = msg
    toast.error('加载失败：' + msg)
  } finally {
    loading.value = false
  }
}
onMounted(load)

function openCreate() {
  editing.value = { projectId: props.projectId }
  sheetOpen.value = true
}
function openEdit(d: Device) {
  editing.value = { ...d }
  sheetOpen.value = true
}

const devForm = ref<InstanceType<typeof DeviceForm> | null>(null)

async function save() {
  const v = editing.value
  if (!v || !devForm.value?.validate()) {
    toast.warn('请完善必填项')
    return
  }
  if (v.id) {
    const { id, ...rest } = v as Device
    await deviceService.update(id, rest as Partial<Device>)
    toast.ok('设备已更新')
  } else {
    await deviceService.create({
      code: v.code ?? `DEV-${Date.now().toString().slice(-6)}`,
      name: v.name,
      brand: v.brand ?? '',
      model: v.model ?? '',
      category: v.category ?? '前端设备',
      price: v.price ?? 0,
      status: v.status ?? 'stock',
      ...v,
    } as Omit<Device, 'id' | 'createdAt' | 'updatedAt'>)
    toast.ok('设备已添加')
  }
  sheetOpen.value = false
  await load()
}

async function remove(d: Device) {
  await deviceService.remove(d.id)
  toast.info('设备已删除')
  await load()
}

const statusOpt = (s: DeviceStatus) => DEVICE_STATUS.find((o: Option<DeviceStatus>) => o.value === s) ?? DEVICE_STATUS[0]!
</script>

<template>
  <GlassCard padding="lg">
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="t-display text-[15px] font-semibold text-ink-1">项目设备</h3>
          <p class="mt-0.5 text-[12.5px] text-ink-3">
            {{ devices.length }} 台 · 设备总值 ¥{{ devices.reduce((a, d) => a + d.price, 0).toLocaleString() }}
          </p>
        </div>
        <GlassButton variant="primary" size="sm" @click="openCreate">
          <Plus class="h-4 w-4" :stroke-width="2.4" />新增设备
        </GlassButton>
      </div>
    </template>

    <GlassSkeleton v-if="loading" :lines="5" />
    <GlassEmpty v-else-if="!devices.length" text="暂无设备" />

    <div v-else class="scroll-thin overflow-x-auto">
      <table class="w-full min-w-[760px] border-collapse text-[13px]">
        <thead>
          <tr class="bg-nv-1">
            <th class="px-3 py-2.5 text-left text-[11.5px] font-medium text-ink-3">设备</th>
            <th class="px-3 py-2.5 text-left text-[11.5px] font-medium text-ink-3">品牌 / 型号</th>
            <th class="px-3 py-2.5 text-left text-[11.5px] font-medium text-ink-3">IP</th>
            <th class="px-3 py-2.5 text-left text-[11.5px] font-medium text-ink-3">安装位置</th>
            <th class="px-3 py-2.5 text-left text-[11.5px] font-medium text-ink-3">状态</th>
            <th class="px-3 py-2.5 text-right text-[11.5px] font-medium text-ink-3">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="d in devices" :key="d.id" class="hairline-t transition-colors hover:bg-nv-1">
            <td class="px-3 py-2.5">
              <div class="flex items-center gap-2">
                <span class="grid h-7 w-7 shrink-0 place-items-center rounded-[10px] bg-accent/14 text-accent">
                  <Cpu class="h-3.5 w-3.5" />
                </span>
                <div class="min-w-0">
                  <p class="truncate text-[12.5px] text-ink-1">{{ d.name }}</p>
                  <p class="t-num truncate text-[11px] text-ink-4">{{ d.code }}</p>
                </div>
              </div>
            </td>
            <td class="px-3 py-2.5 text-ink-2">{{ d.brand }} {{ d.model }}</td>
            <td class="t-num px-3 py-2.5 text-ink-2">{{ d.ip || '—' }}</td>
            <td class="px-3 py-2.5 text-ink-2">{{ d.location || '—' }}<span class="block text-[11px] text-ink-4">{{ empName(d.installerId) !== '—' ? '安装：' + empName(d.installerId) : '' }}</span></td>
            <td class="px-3 py-2.5"><GlassBadge :label="labelOf(DEVICE_STATUS, d.status)" :tone="statusOpt(d.status).tone" size="xs" /></td>
            <td class="px-3 py-2.5">
              <div class="flex justify-end gap-1">
                <button type="button" class="grid h-7 w-7 place-items-center rounded-[10px] text-ink-3 transition-colors hover:bg-nv-5 hover:text-ink-1" @click="openEdit(d)">
                  <Pencil class="h-3.5 w-3.5" />
                </button>
                <button type="button" class="grid h-7 w-7 place-items-center rounded-[10px] text-ink-3 transition-colors hover:bg-risk/15 hover:text-risk" @click="remove(d)">
                  <Trash2 class="h-3.5 w-3.5" />
                </button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </GlassCard>

  <GlassSheet :open="sheetOpen" :title="editing?.id ? '编辑设备' : '新增设备'" :subtitle="project.name" size="auto" @close="sheetOpen = false">
    <DeviceForm ref="devForm" v-model="editing" :project-id="projectId" />
    <template #footer>
      <GlassButton variant="ghost" @click="sheetOpen = false">取消</GlassButton>
      <GlassButton variant="primary" @click="save">保存</GlassButton>
    </template>
  </GlassSheet>
</template>
