<script setup lang="ts">
/** 售后总览（全局版）：跨项目工单 + 统计 + 新增 / 删除 */
import { computed, onMounted, ref, watch } from 'vue'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassStat from '@/components/glass/GlassStat.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import { useAppStore } from '@/stores/app'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import {usePermission} from '@/composables/usePermission'
import TicketHandoff from '@/components/TicketHandoff.vue'
import { ticketService } from '@/services/ticketService'
import { db } from '@/database'
import { TICKET_STATUS, labelOf, colorOf } from '@/constants'
import { money, fmtDate } from '@/utils'
import { makeCode } from '@/utils'
import type { ServiceTicket, TicketStatus } from '@/models'
import { Plus, Trash2, Wrench } from '@lucide/vue'
import { confirmAction } from '@/composables/useConfirm'

const app = useAppStore()
const {canEdit}=usePermission()
const { projOptions, empOptions, empName } = useLookups()
const { ok, err } = useToast()

const list = ref<ServiceTicket[]>([])
const stats = ref<{ total: number; byStatus: Record<string, number>; cost: number }>({ total: 0, byStatus: {}, cost: 0 })
const loading = ref(true)
const sel = ref<string>(app.settings.currentProjectId)
const newOpen = ref(false)

const projOpts = computed(() => [{ value: '', label: '全部项目' }, ...projOptions()])
const pid = computed(() => sel.value)

watch(sel, (v) => void app.setCurrentProject(v))

async function load() {
  loading.value = true
  const all = await db.tickets.toArray()
  list.value = pid.value ? all.filter((t) => t.projectId === pid.value) : all
  const byStatus: Record<string,number> = {}
  for (const t of list.value) byStatus[t.status] = (byStatus[t.status] ?? 0) + 1
  stats.value = {total: list.value.length, byStatus, cost: list.value.reduce((s,t) => s + (t.cost || 0), 0)}
  loading.value = false
}

onMounted(load)
watch(sel, () => void load())

/* ----- 新增 ----- */
const nProj = ref<string>(pid.value || app.projects[0]?.id || '')
const nCustomer = ref<string>('')
const nProblem = ref<string>('')
const nHandler = ref<string>('')
const nStatus = ref<TicketStatus>('open')
const nCost = ref<number>(0)

async function submitNew() {
  if (!nProj.value) return err('请选择项目')
  if (!nCustomer.value.trim()) return err('请填写客户名称')
  if (!nProblem.value.trim()) return err('请填写问题描述')
  const code = makeCode('TKT', (await ticketService.count()) + 1)
  await ticketService.create({
    code,
    projectId: nProj.value,
    customerName: nCustomer.value.trim(),
    problem: nProblem.value.trim(),
    handlerId: nHandler.value || undefined,
    cost: nCost.value,
    status: nStatus.value,
    reportedAt: new Date().toISOString().slice(0, 10),
    attachmentIds: [],
  })
  ok(`已创建工单 ${code}`)
  newOpen.value = false
  nCustomer.value = ''
  nProblem.value = ''
  nHandler.value = ''
  nCost.value = 0
  await load()
}
async function remove(t: ServiceTicket) {
  if (!(await confirmAction({
    title: '删除待处理工单',
    message: '删除后工单不再出现在待处理列表，历史处理记录保留。',
    tone: 'danger',
  }))) return
  await ticketService.remove(t.id)
  ok('已删除')
  await load()
}
</script>

<template>
  <div class="page-surface anim-in">
    <PageHeader title="售后总览" subtitle="跨项目售后工单">
      <template #actions>
        <GlassButton v-if="canEdit('aftersale')" variant="primary" size="sm" @click="nProj=pid||app.projects[0]?.id||'';newOpen = true">
          <Plus class="h-4 w-4" :stroke-width="2.4" />新增工单
        </GlassButton>
      </template>
    </PageHeader>

    <section class="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
      <GlassStat label="工单总数" :value="stats.total" unit="单" tone="accent" />
      <GlassStat label="待处理" :value="stats.byStatus['open'] ?? 0" unit="单" tone="risk" />
      <GlassStat label="处理中" :value="stats.byStatus['processing'] ?? 0" unit="单" tone="warn" />
      <GlassStat label="维修总费用" :value="money(stats.cost, true)" tone="violet" />
    </section>

    <GlassCard padding="sm" class="mb-3">
      <GlassInput v-model="sel" size="sm" :options="projOpts">
        <template #icon><Wrench class="h-4 w-4" /></template>
      </GlassInput>
    </GlassCard>

    <GlassEmpty v-if="!list.length && !loading" text="暂无售后工单" hint="点击右上角新增工单" />

    <div v-else class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      <GlassCard v-for="t in list" :key="t.id" padding="md" hover press>
        <div class="flex items-start justify-between gap-2">
          <span class="t-num text-[13px] font-semibold text-ink-1">{{ t.code }}</span>
          <GlassBadge :label="labelOf(TICKET_STATUS, t.status)" :color="colorOf(TICKET_STATUS, t.status)" />
        </div>

        <h3 class="mt-2 text-[14px] font-medium text-ink-1">{{ t.customerName }}</h3>
        <p class="mt-1 line-clamp-2 text-[12px] leading-relaxed text-ink-3">{{ t.problem }}</p>

        <dl class="mt-3 space-y-1.5 text-[12px]">
          <div class="flex justify-between gap-3"><dt class="text-ink-3">处理人</dt><dd class="text-ink-1">{{ empName(t.handlerId) }}</dd></div>
          <div class="flex justify-between gap-3"><dt class="text-ink-3">报修日期</dt><dd class="t-num text-ink-1">{{ fmtDate(t.reportedAt) }}</dd></div>
          <div class="flex justify-between gap-3">
            <dt class="text-ink-3">维修费用</dt>
            <dd class="t-num font-medium" :class="t.cost > 0 ? 'text-warn' : 'text-ink-2'">{{ money(t.cost) }}</dd>
          </div>
        </dl>

        <div class="mt-3 flex items-center justify-between"><TicketHandoff :ticket="t" @saved="load" />
        <button v-if="canEdit('aftersale')&&t.status==='open'" type="button" class="mt-3 flex items-center gap-1 text-[12px] text-ink-4 transition-colors hover:text-risk" @click="remove(t)">
          <Trash2 class="h-3.5 w-3.5" />删除
        </button></div>
      </GlassCard>
    </div>

    <GlassSheet :open="newOpen" title="新增售后工单" subtitle="记录客户问题与处理" @close="newOpen = false">
      <div class="space-y-3">
        <GlassInput v-model="nProj" label="项目" :options="projOptions()" />
        <GlassInput v-model="nCustomer" label="客户名称" placeholder="如：绥棱林业局" />
        <GlassInput v-model="nProblem" label="问题描述" type="textarea" :rows="2" />
        <GlassInput v-model="nHandler" label="处理人" :options="[{ value: '', label: '未指派' }, ...empOptions()]" />
        <div class="grid grid-cols-2 gap-2.5">
          <GlassInput v-model="nStatus" label="状态" :options="TICKET_STATUS.slice(0,2)" />
          <GlassInput v-model="nCost" label="维修费用" type="number" placeholder="0" />
        </div>
      </div>
      <template #footer>
        <div class="flex gap-2.5">
          <GlassButton variant="ghost" block @click="newOpen = false">取消</GlassButton>
          <GlassButton variant="primary" block @click="submitNew">保存</GlassButton>
        </div>
      </template>
    </GlassSheet>
  </div>
</template>
