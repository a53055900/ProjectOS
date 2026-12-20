<script setup lang="ts">
/**
 * 结算台账：收入 / 采购 / 分包 / 维保 四类结算，记「送审 — 审定 — 结算」三段，
 * 送审与审定分开记，未审定部分单独跟踪（核减一目了然）。
 */
import { computed, onMounted, ref } from 'vue'
import PointDelivery from '@/components/PointDelivery.vue'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassSkeleton from '@/components/glass/GlassSkeleton.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import GlassStat from '@/components/glass/GlassStat.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import { settlementService, type SettlementSummary } from '@/services/settlementService'
import { projectService } from '@/services/projectService'
import { useToast } from '@/composables/useToast'
import { usePermission } from '@/composables/usePermission'
import { money, fmtDate, n2 } from '@/utils'
import { Printer } from '@lucide/vue'
import {
  SETTLEMENT_STATUS,
  SETTLEMENT_TYPES,
  type Settlement,
  type SettlementStatus,
  type SettlementType,
} from '@/models'
import { confirmAction } from '@/composables/useConfirm'

const { ok, err } = useToast()
const { canEdit } = usePermission()

const list = ref<Settlement[]>([])
const projects = ref<{ id: string; name: string }[]>([])
const summary = ref<SettlementSummary | null>(null)
const loading = ref(true)
const loadError = ref('')
const typeFilter = ref<'all' | SettlementType>('all')

const projName = computed(() => Object.fromEntries(projects.value.map((p) => [p.id, p.name])))
const filters = computed(() => [
  { value: 'all', label: '全部', badge: list.value.length },
  ...SETTLEMENT_TYPES.map((t) => ({
    value: t,
    label: t.replace('结算', ''),
    badge: list.value.filter((r) => r.type === t).length,
  })),
])

const shown = computed(() =>
  typeFilter.value === 'all' ? list.value : list.value.filter((r) => r.type === typeFilter.value),
)

const STATUS_TONE: Record<SettlementStatus, 'warn' | 'accent' | 'ok'> = {
  送审: 'warn',
  已审定: 'accent',
  已结算: 'ok',
}

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    const [rows, projects2] = await Promise.all([settlementService.byProject(''), projectService.list()])
    list.value = rows
    projects.value = projects2.map((p) => ({ id: p.id, name: p.name }))
    summary.value = await settlementService.summary('')
  } catch (e) {
    /* 接口异常（如后端缺表返回 404）只让本页降级，不要把整站拖进错误边界 */
    loadError.value = e instanceof Error ? e.message : String(e)
  } finally {
    loading.value = false
  }
}
onMounted(load)

/* ---------------- 结算书（打印） ---------------- */
const docOpen = ref(false)
/** 有结算记录的项目排在前面，空项目不列，避免选到无数据的单据 */
const docProjects = computed(() =>
  projects.value
    .map((p) => ({ ...p, count: list.value.filter((r) => r.projectId === p.id).length }))
    .filter((p) => p.count > 0)
    .sort((a, b) => b.count - a.count),
)

function openDoc(projectId: string) {
  const url = `${location.origin}${location.pathname}#/print/settlement/${projectId}`
  window.open(url, '_blank', 'noopener')
  docOpen.value = false
}

/* ---------------- 新增 / 编辑 ---------------- */
const formOpen = ref(false)
const saving = ref(false)
const editing = ref<Settlement | null>(null)
const form = ref({
  projectId: '',
  type: '收入结算' as SettlementType,
  counterparty: '',
  period: '',
  submittedAmount: '' as string | number,
  approvedAmount: '' as string | number,
  status: '送审' as SettlementStatus,
  date: new Date().toISOString().slice(0, 10),
  remark: '',
})
const formErr = ref('')

const projectOptions = computed(() => projects.value.map((p) => ({ value: p.id, label: p.name })))
const typeOptions = SETTLEMENT_TYPES.map((t) => ({ value: t, label: t }))
const statusOptions = SETTLEMENT_STATUS.map((s) => ({ value: s, label: s }))

function openCreate() {
  editing.value = null
  form.value = {
    projectId: projects.value[0]?.id ?? '',
    type: '收入结算',
    counterparty: '',
    period: '',
    submittedAmount: '',
    approvedAmount: '',
    status: '送审',
    date: new Date().toISOString().slice(0, 10),
    remark: '',
  }
  formErr.value = ''
  formOpen.value = true
}

function openEdit(row: Settlement) {
  editing.value = row
  form.value = {
    projectId: row.projectId,
    type: row.type,
    counterparty: row.counterparty,
    period: row.period,
    submittedAmount: row.submittedAmount,
    approvedAmount: row.approvedAmount,
    status: row.status,
    date: row.date,
    remark: row.remark ?? '',
  }
  formErr.value = ''
  formOpen.value = true
}

async function save() {
  if (saving.value) return
  const f = form.value
  if (!f.projectId) return (formErr.value = '请选择归属项目')
  if (!f.counterparty.trim()) return (formErr.value = '请填写结算对象')
  const submitted = Number(f.submittedAmount)
  const approved = Number(f.approvedAmount || 0)
  if (!(submitted > 0)) return (formErr.value = '送审金额需大于 0')
  if (approved > submitted) return (formErr.value = '审定金额不能大于送审金额')
  if (f.status !== '送审' && !(approved > 0)) return (formErr.value = '已审定/已结算的记录必须填写审定金额')

  saving.value = true
  try {
    const payload = {
      projectId: f.projectId,
      type: f.type,
      counterparty: f.counterparty.trim(),
      period: f.period.trim() || fmtDate(f.date).slice(0, 7) + ' 期',
      submittedAmount: n2(submitted),
      approvedAmount: n2(approved),
      status: f.status,
      date: f.date,
      remark: f.remark.trim(),
    }
    if (editing.value) {
      await settlementService.update(editing.value.id, payload)
      ok('结算记录已更新')
    } else {
      await settlementService.create(payload)
      ok('结算记录已登记')
    }
    formOpen.value = false
    await load()
  } catch (e) {
    err('保存失败：' + (e instanceof Error ? e.message : String(e)))
  } finally {
    saving.value = false
  }
}

async function remove(row: Settlement) {
  if (!(await confirmAction({
    title: '删除结算记录',
    message: `「${row.counterparty} ${row.period}」这条结算记录会被删除，相关应收应付会重新计算。`,
    tone: 'danger',
  }))) return
  await settlementService.remove(row.id)
  ok('已删除')
  await load()
}
</script>

<template>
  <div class="mx-auto max-w-6xl px-4 py-5">
    <PageHeader title="结算台账" subtitle="按业务方向分列，维保单独核对。审定金额不代表实际收付款。">
      <template #actions>
        <PointDelivery step="settlement" @saved="load" />
        <GlassButton variant="secondary" size="sm" @click="docOpen = true">
          <Printer class="h-3.5 w-3.5" />结算书
        </GlassButton>
        <GlassButton v-if="canEdit('settlement')" variant="primary" size="sm" @click="openCreate">新增结算</GlassButton>
      </template>
    </PageHeader>

    <GlassCard v-if="loadError" padding="md" class="text-center">
      <p class="text-[13px] font-medium text-ink-1">结算数据没能加载出来</p>
      <p class="mt-1 break-words text-[12px] text-ink-3">{{ loadError }}</p>
      <GlassButton size="sm" variant="secondary" class="mt-3" @click="load">重试</GlassButton>
    </GlassCard>
    <GlassSkeleton v-else-if="loading" class="h-28" />
    <template v-else>
      <div class="mb-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <GlassStat label="审定收入" :value="money(summary?.byType.find(t=>t.type==='收入结算')?.approved ?? 0)" hint="仅收入结算" dense />
        <GlassStat label="审定支出" :value="money(summary?.byType.reduce((n,t)=>n+(['采购结算','分包结算'].includes(t.type) ? t.approved : 0),0) ?? 0)" tone="accent" hint="采购和分包，不含维保" dense />
        <GlassStat label="各类核减" :value="money(summary?.reduced ?? 0)" tone="warn" hint="送审 − 审定" dense />
        <GlassStat label="各类待审" :value="money(summary?.pending ?? 0)" tone="risk" hint="仍在送审，钱还没定" dense />
      </div>

      <GlassCard padding="md" class="mb-4">
        <div class="grid gap-2 sm:grid-cols-4">
          <div v-for="t in summary?.byType ?? []" :key="t.type" class="rounded-[14px] bg-nv-2/60 px-3 py-2">
            <div class="text-[12px] text-ink-4">{{ t.type }} · {{ t.count }} 笔</div>
            <div class="t-num mt-0.5 text-[15px] font-semibold text-ink-1">{{ money(t.submitted) }}</div>
            <div class="t-num text-[12px] text-ink-4">审定 {{ money(t.approved) }}</div>
          </div>
        </div>
      </GlassCard>

      <GlassSegmented v-model="typeFilter" :options="filters" class="mb-3" />

      <GlassEmpty v-if="!shown.length" text="还没有结算记录，点右上角「新增结算」登记" />

      <div v-else class="space-y-2">
        <GlassCard v-for="r in shown" :key="r.id" padding="md" hover>
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <GlassBadge :label="r.type" size="xs" :tone="r.type === '收入结算' ? 'accent' : 'idle'" />
                <GlassBadge :label="r.status" size="xs" :tone="STATUS_TONE[r.status]" />
                <span class="text-[13px] font-medium text-ink-1">{{ r.counterparty }}</span>
                <span class="text-[12px] text-ink-4">{{ r.period }}</span>
              </div>
              <p class="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-ink-3">
                <span>送审 <b class="t-num text-ink-1">{{ money(r.submittedAmount) }}</b></span>
                <span v-if="r.status !== '送审'">
                  审定 <b class="t-num text-ink-1">{{ money(r.approvedAmount) }}</b>
                  <span v-if="r.submittedAmount > r.approvedAmount" class="text-warn">
                    （核减 {{ money(r.submittedAmount - r.approvedAmount) }}）
                  </span>
                </span>
                <span class="text-ink-4">{{ r.date }} · {{ projName[r.projectId] ?? r.projectId }}</span>
              </p>
              <p v-if="r.remark" class="mt-1 text-[12px] text-ink-3">{{ r.remark }}</p>
            </div>
            <div v-if="canEdit('settlement') && !r.acceptanceId" class="flex items-center gap-1">
              <GlassButton size="xs" variant="ghost" @click="openEdit(r)">编辑</GlassButton>
              <GlassButton size="xs" variant="ghost" @click="remove(r)">删除</GlassButton>
            </div>
          </div>
        </GlassCard>
      </div>
    </template>

    <GlassModal
      :open="formOpen"
      :title="editing ? '编辑结算' : '新增结算'"
      subtitle="送审与审定分开记，审定金额不能大于送审金额"
      width="560px"
      @close="formOpen = false"
    >
      <div class="grid gap-3 sm:grid-cols-2">
        <GlassField label="归属项目" required>
          <GlassInput v-model="form.projectId" :options="projectOptions" />
        </GlassField>
        <GlassField label="结算类型" required>
          <GlassInput v-model="form.type" :options="typeOptions" />
        </GlassField>
        <GlassField label="结算对象" required hint="甲方 / 供应商 / 分包班组 / 维保客户">
          <GlassInput v-model="form.counterparty" placeholder="如 绥棱林业局（甲方）" />
        </GlassField>
        <GlassField label="期次" hint="留空按发生月份自动补">
          <GlassInput v-model="form.period" placeholder="如 2026-11 期" />
        </GlassField>
        <GlassField label="送审金额（元）" required>
          <GlassInput v-model="form.submittedAmount" type="number" placeholder="0.00" />
        </GlassField>
        <GlassField label="审定金额（元）" hint="未审定可留空或填 0">
          <GlassInput v-model="form.approvedAmount" type="number" placeholder="0.00" />
        </GlassField>
        <GlassField label="状态" required>
          <GlassInput v-model="form.status" :options="statusOptions" />
        </GlassField>
        <GlassField label="发生日期" required>
          <GlassInput v-model="form.date" type="date" />
        </GlassField>
        <GlassField label="备注" :span="2">
          <GlassInput v-model="form.remark" type="textarea" :rows="2" placeholder="选填，如扣款原因" />
        </GlassField>
      </div>
      <p v-if="formErr" class="mt-2 text-[12px] text-risk">{{ formErr }}</p>
      <template #footer>
        <GlassButton variant="ghost" @click="formOpen = false">取消</GlassButton>
        <GlassButton variant="primary" :loading="saving" @click="save">保存</GlassButton>
      </template>
    </GlassModal>

    <GlassModal :open="docOpen" title="选择项目生成结算书" subtitle="白底 A4 单据，可直接打印或另存为 PDF" @close="docOpen = false">
      <div v-if="!docProjects.length" class="py-6 text-center text-[13px] text-ink-3">还没有结算记录，先录入再生成</div>
      <div v-else class="max-h-[46vh] space-y-1.5 overflow-y-auto pr-1">
        <button
          v-for="p in docProjects"
          :key="p.id"
          type="button"
          class="flex w-full items-center gap-3 rounded-[14px] px-3 py-2.5 text-left transition-colors hover:bg-nv-3"
          @click="openDoc(p.id)"
        >
          <span class="min-w-0 flex-1">
            <span class="block truncate text-[13px] text-ink-1">{{ p.name }}</span>
            <span class="block text-[12px] text-ink-3">{{ p.count }} 条结算记录</span>
          </span>
          <Printer class="h-4 w-4 shrink-0 text-ink-4" />
        </button>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="docOpen = false">取消</GlassButton>
      </template>
    </GlassModal>
  </div>
</template>