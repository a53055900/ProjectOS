<script setup lang="ts">
/** 项目售后：工单台账 + 创建 / 编辑 */
import { onMounted, ref } from 'vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import { Pencil, Plus, Trash2, Wrench } from '@lucide/vue'
import TicketHandoff from '@/components/TicketHandoff.vue'
import { ticketService } from '@/services/ticketService'
import { deviceService } from '@/services/deviceService'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { useFormValidation, required } from '@/composables/useFormValidation'
import { TICKET_STATUS, labelOf, type Option } from '@/constants'
import type { Device, Project, ServiceTicket, TicketStatus } from '@/models'
import { makeCode, money, TODAY } from '@/utils'

const props = defineProps<{ projectId: string; project: Project }>()
const { empName, empOptions } = useLookups()
const toast = useToast()

const tickets = ref<ServiceTicket[]>([])
const devices = ref<Device[]>([])
const deviceMap = ref<Record<string, string>>({})
const loading = ref(true)
const error = ref<string | null>(null)
const sheetOpen = ref(false)
const editing = ref<Partial<ServiceTicket> | null>(null)

const { errors: ticketErr, markTouched: ticketTouch, validate: validateTicket } = useFormValidation(
  (k) => (editing.value as Record<string, unknown>)?.[k],
  { customerName: [required('客户名称')] },
)

async function load() {
  loading.value = true
  error.value = null
  try {
  const [ts, ds] = await Promise.all([
    ticketService.byProject(props.projectId),
    deviceService.byProject(props.projectId),
  ])
  tickets.value = ts
  devices.value = ds
  deviceMap.value = Object.fromEntries(ds.map((d) => [d.id, d.name]))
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
  sheetOpen.value = true
  void (async () => {
    const n = (await ticketService.count()) + 1
    editing.value = {
      projectId: props.projectId,
      code: makeCode('TKT', n),
      status: 'open',
      cost: 0,
      reportedAt: TODAY(),
    }
  })()
}
function openEdit(t: ServiceTicket) {
  editing.value = { ...t }
  sheetOpen.value = true
}

async function save() {
  const v = editing.value
  if (!v) return
  validateTicket()
  if (!v.customerName?.trim()) {
    toast.warn('请填写客户名称')
    return
  }
  if (v.id) {
    const { id, ...rest } = v as ServiceTicket
    await ticketService.update(id, rest)
    toast.ok('工单已更新')
  } else {
    await ticketService.create({
      code: v.code ?? makeCode('TKT', (await ticketService.count()) + 1),
      projectId: props.projectId,
      customerName: v.customerName,
      problem: v.problem ?? '',
      deviceId: v.deviceId || undefined,
      handlerId: v.handlerId || undefined,
      cost: Number(v.cost ?? 0),
      status: v.status ?? 'open',
      reportedAt: v.reportedAt ?? TODAY(),
      attachmentIds: [],
    })
    toast.ok('工单已创建')
  }
  sheetOpen.value = false
  await load()
}

async function remove(t: ServiceTicket) {
  await ticketService.remove(t.id)
  toast.ok('工单已删除')
  await load()
}

const statusOpt = (s: TicketStatus) => TICKET_STATUS.find((o: Option<TicketStatus>) => o.value === s) ?? TICKET_STATUS[0]!
const deviceOptions = () => devices.value.map((d) => ({ value: d.id, label: d.name }))
</script>

<template>
  <GlassCard padding="lg">
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="t-display text-[15px] font-semibold text-ink-1">售后工单</h3>
          <p class="mt-0.5 text-[12.5px] text-ink-3">{{ tickets.length }} 张工单</p>
        </div>
        <GlassButton variant="primary" size="sm" @click="openCreate">
          <Plus class="h-4 w-4" :stroke-width="2.4" />新建工单
        </GlassButton>
      </div>
    </template>

    <GlassEmpty v-if="!loading && !tickets.length" text="暂无售后工单" hint="客户报修可在此登记" />

    <ul v-else class="space-y-2.5">
      <li
        v-for="t in tickets"
        :key="t.id"
        class="rounded-[18px] bg-nv-1 p-4 transition-colors hover:bg-nv-3"
      >
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="t-num text-[12px] font-medium text-ink-4">{{ t.code }}</span>
              <GlassBadge :label="labelOf(TICKET_STATUS, t.status)" :tone="statusOpt(t.status).tone" size="xs" />
              <span class="text-[13.5px] font-medium text-ink-1">{{ t.customerName }}</span>
            </div>
            <p class="mt-1.5 text-[12.5px] leading-relaxed text-ink-3">{{ t.problem }}</p>
            <div class="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-ink-4">
              <span v-if="t.deviceId" class="inline-flex items-center gap-1.5">
                <Wrench class="h-3.5 w-3.5" />{{ deviceMap[t.deviceId] ?? '设备' }}
              </span>
              <span>处理人 {{ empName(t.handlerId) }}</span>
              <span class="t-num text-ink-2">费用 {{ money(t.cost) }}</span>
              <span class="t-num">{{ t.reportedAt }}</span>
            </div>
          </div>

          <div class="flex shrink-0 items-center gap-1.5"><TicketHandoff :ticket="t" @saved="load" />
            <button
              type="button"
              class="grid h-8 w-8 place-items-center rounded-[11px] text-ink-3 transition-colors hover:bg-nv-5 hover:text-ink-1"
              v-if="t.status==='open'" @click="openEdit(t)"
            >
              <Pencil class="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              class="grid h-8 w-8 place-items-center rounded-[11px] text-ink-3 transition-colors hover:bg-risk/15 hover:text-risk"
              v-if="t.status==='open'" @click="remove(t)"
            >
              <Trash2 class="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </li>
    </ul>
  </GlassCard>

  <GlassSheet
    :open="sheetOpen"
    :title="editing?.id ? '编辑工单' : '新建工单'"
    :subtitle="project.name"
    size="auto"
    @close="sheetOpen = false"
  >
    <div v-if="editing" class="space-y-3">
      <GlassInput v-model="editing.code" placeholder="工单编号" />
      <GlassField label="客户名称" required :error="ticketErr.customerName">
        <GlassInput v-model="editing.customerName" placeholder="客户名称" @blur="ticketTouch('customerName')" />
      </GlassField>
      <GlassInput v-model="editing.problem" type="textarea" placeholder="问题描述" :rows="3" />
      <GlassInput v-model="editing.deviceId" type="text" :options="deviceOptions()" placeholder="关联设备（可选）" />
      <GlassInput v-model="editing.handlerId" type="text" :options="empOptions()" placeholder="处理人（可选）" />
      <div class="grid grid-cols-2 gap-3">
        <GlassInput v-model="editing.cost" type="number" placeholder="维修费用（元）" />
        <GlassInput v-model="editing.status" type="text" :options="TICKET_STATUS.slice(0,2)" placeholder="状态" />
      </div>
      <GlassInput v-model="editing.reportedAt" type="date" placeholder="报修时间" />
    </div>
    <template #footer>
      <GlassButton variant="ghost" @click="sheetOpen = false">取消</GlassButton>
      <GlassButton variant="primary" @click="save">保存</GlassButton>
    </template>
  </GlassSheet>
</template>
