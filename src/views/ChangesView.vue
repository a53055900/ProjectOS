<script setup lang="ts">
/** 项目变更：变更前 / 变更后 / 原因 / 金额与工期影响 */
import { computed, onMounted, ref } from 'vue'
import PointDelivery from '@/components/PointDelivery.vue'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassStat from '@/components/glass/GlassStat.vue'
import CrudTable from '@/components/crud/CrudTable.vue'
import ChangeForm from '@/components/forms/ChangeForm.vue'
import { useAppStore } from '@/stores/app'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { usePermission } from '@/composables/usePermission'
import { changeService } from '@/services/changeService'
import { CHANGE_STATUS, CHANGE_TYPE, labelOf } from '@/constants'
import { fmtDate, money, n2 } from '@/utils'
import type { ProjectChange } from '@/models'
import { Eye, Pencil, Search, Trash2 } from '@lucide/vue'
import DemoTag from '@/components/common/DemoTag.vue'
import { isDemoId } from '@/utils/demoData'
import { confirmAction } from '@/composables/useConfirm'

const app = useAppStore()
const { empName, projName, projOptions } = useLookups()
const toast = useToast()
const { canEdit } = usePermission()

const pid = computed<string>({
  get: () => app.settings.currentProjectId,
  set: (v) => void app.setCurrentProject(v),
})

const keyword = ref('')
const statusFilter = ref<string>('')
const changes = ref<ProjectChange[]>([])
const loading = ref(false)
const loadError = ref('')

const PROJ_OPTS = computed(() => [{ value: '', label: '全部项目' }, ...projOptions()])
const STATUS_OPTS = computed(() => [{ value: '', label: '全部状态' }, ...CHANGE_STATUS.map((s) => ({ value: s.value, label: s.label }))])

const filtered = computed(() => {
  const k = keyword.value.trim().toLowerCase()
  return changes.value.filter((c) => {
    const okP = pid.value === '' || c.projectId === pid.value
    const okS = statusFilter.value === '' || c.status === statusFilter.value
    const okK = !k || [c.title, c.before, c.after, c.reason].some((v) => (v ?? '').toLowerCase().includes(k))
    return okP && okS && okK
  })
})

const summary = computed(() => {
  const approved = filtered.value.filter((c) => c.status === 'approved')
  return {
    count: filtered.value.length,
    pending: filtered.value.filter((c) => c.status === 'pending').length,
    amount: approved.reduce((a, c) => a + c.amountImpact, 0),
    days: approved.reduce((a, c) => a + c.daysImpact, 0),
  }
})

const columns = [
  { key: 'title', label: '变更事项' },
  { key: 'project', label: '项目' },
  { key: 'type', label: '变更类型' },
  { key: 'status', label: '审批状态' },
  { key: 'amount', label: '金额影响', align: 'right' as const },
  { key: 'days', label: '工期影响', align: 'right' as const },
  { key: 'applicant', label: '申请人' },
  { key: 'date', label: '日期' },
  { key: 'op', label: '操作' },
]

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    changes.value = await changeService.list()
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : '请稍后重试'
  } finally {
    loading.value = false
  }
}
onMounted(load)

/* ----------------------------- 详情 ----------------------------- */
const detailOpen = ref(false)
const detail = ref<ProjectChange | null>(null)
function openDetail(c: ProjectChange) {
  detail.value = c
  detailOpen.value = true
}

/* ----------------------------- 新增 / 编辑 ----------------------------- */
const sheetOpen = ref(false)
const editing = ref<Partial<ProjectChange> | null>(null)
function openNew() {
  editing.value = { projectId: pid.value || '', status: 'pending', attachmentIds: [] }
  sheetOpen.value = true
}
function openEdit(c: ProjectChange) {
  editing.value = { ...c }
  sheetOpen.value = true
}
const changeForm = ref<InstanceType<typeof ChangeForm> | null>(null)

async function save() {
  const f = editing.value
  if (!f || !changeForm.value?.validate()) {
    toast.warn('请完善必填项')
    return
  }
  const { id, createdAt, updatedAt, ...rest } = f as ProjectChange
  if (id) {
    await changeService.update(id, rest)
    toast.ok('已保存', f.title)
  } else {
    await changeService.create(rest as Omit<ProjectChange, 'id' | 'createdAt' | 'updatedAt'>)
    toast.ok('已提交变更', f.title)
  }
  sheetOpen.value = false
  await load()
}
async function remove(c: ProjectChange) {
  if (!(await confirmAction({
    title: '删除变更',
    message: `变更「${c.title}」会被删除，关联的审批意见一并消失，不可撤销。`,
    tone: 'danger',
  }))) return
  await changeService.remove(c.id)
  toast.ok('已删除', c.title)
  await load()
}
</script>

<template>
  <div class="page-surface anim-in">
    <PageHeader title="项目变更" :subtitle="`${summary.count} 条变更记录 · ${summary.pending} 条待审批`">
      <template #actions>
        <PointDelivery step="change" @saved="load" />
        <GlassButton v-if="canEdit('change')" variant="primary" size="sm" @click="openNew">新增变更</GlassButton>
      </template>
    </PageHeader>

    <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <GlassStat label="变更总数" :value="summary.count" unit="条" tone="accent" hint="当前筛选结果" />
      <GlassStat label="待审批" :value="summary.pending" unit="条" tone="warn" hint="等待甲方确认" />
      <GlassStat
        label="金额影响"
        :value="money(summary.amount)"
        :tone="summary.amount >= 0 ? 'ok' : 'risk'"
        hint="已通过变更累计"
      />
      <GlassStat
        label="工期影响"
        :value="n2(summary.days)"
        unit="天"
        :tone="summary.days <= 0 ? 'ok' : 'risk'"
        hint="已通过变更累计"
      />
    </div>

    <GlassCard padding="sm" class="mb-3 mt-3">
      <div class="flex flex-wrap items-center gap-2.5">
        <div class="min-w-[200px] flex-1">
          <GlassInput v-model="keyword" size="sm" type="search" placeholder="搜索变更事项 / 原因 / 变更内容">
            <template #icon><Search class="h-4 w-4" /></template>
          </GlassInput>
        </div>
        <GlassSegmented v-model="statusFilter" :options="STATUS_OPTS" size="sm" />
        <GlassSegmented v-model="pid" :options="PROJ_OPTS" size="sm" />
      </div>
    </GlassCard>

    <CrudTable
      :error="loadError"
      @retry="load"
      :columns="columns"
      :rows="filtered"
      :loading="loading"
      :row-key="(r) => r.id"
      empty-text="暂无变更"
      @new="openNew"
      @row-click="(r: ProjectChange) => openDetail(r)"
    >
      <template #row="{ row }">
          <td class="px-4 py-3 font-medium text-ink-1">{{ row.title }}</td>
          <td class="px-4 py-3 text-ink-2">
            <div class="flex items-center gap-1.5">
              <span class="min-w-0 truncate" :title="projName(row.projectId)">{{ projName(row.projectId) }}</span>
              <DemoTag v-if="isDemoId(row.projectId)" compact />
            </div>
          </td>
          <td class="px-4 py-3">
            <GlassBadge :label="labelOf(CHANGE_TYPE, row.type)" tone="violet" size="xs" />
          </td>
          <td class="px-4 py-3">
            <GlassBadge :label="labelOf(CHANGE_STATUS, row.status)" :tone="CHANGE_STATUS.find((s) => s.value === row.status)?.tone" size="xs" dot />
          </td>
          <td class="t-num px-4 py-3 text-right" :class="row.amountImpact >= 0 ? 'text-ok' : 'text-risk'">
            {{ row.amountImpact >= 0 ? '+' : '' }}{{ money(row.amountImpact) }}
          </td>
          <td class="t-num px-4 py-3 text-right" :class="row.daysImpact <= 0 ? 'text-ink-2' : 'text-risk'">
            {{ row.daysImpact > 0 ? '+' : '' }}{{ row.daysImpact }} 天
          </td>
          <td class="px-4 py-3 text-ink-2">{{ empName(row.applicantId) }}</td>
          <td class="t-num px-4 py-3 text-ink-3">{{ fmtDate(row.date) }}</td>
          <td class="px-4 py-3">
            <div class="flex items-center gap-1.5">
              <button
                type="button"
                class="focus-ring grid h-9 w-9 place-items-center rounded-full text-ink-3 transition-colors hover:bg-accent/12 hover:text-accent"
                title="查看详情"
                @click.stop="openDetail(row)"
              >
                <Eye class="h-3.5 w-3.5" />
              </button>
              <button
                v-if="canEdit('change') && !row.bomItemId && row.status!=='approved'"
                type="button"
                class="focus-ring grid h-9 w-9 place-items-center rounded-full text-ink-3 transition-colors hover:bg-nv-5 hover:text-ink-1"
                title="编辑"
                @click.stop="openEdit(row)"
              >
                <Pencil class="h-3.5 w-3.5" />
              </button>
              <button
                v-if="canEdit('change') && !row.bomItemId && row.status!=='approved'"
                type="button"
                class="focus-ring grid h-9 w-9 place-items-center rounded-full text-ink-3 transition-colors hover:bg-risk/12 hover:text-risk"
                title="删除"
                @click.stop="remove(row)"
              >
                <Trash2 class="h-3.5 w-3.5" />
              </button>
            </div>
          </td>
        </template>
        <template #card="{ row }">
          <div class="glass rounded-[16px] p-3.5" @click="openDetail(row)">
            <div class="flex items-start justify-between gap-2">
              <span class="min-w-0 flex-1 truncate text-[14px] font-medium text-ink-1">{{ row.title }}</span>
              <GlassBadge :label="labelOf(CHANGE_STATUS, row.status)" :tone="CHANGE_STATUS.find((s) => s.value === row.status)?.tone" size="xs" />
            </div>
            <div class="mt-1 truncate text-[12px] text-ink-4">{{ projName(row.projectId) }} · {{ labelOf(CHANGE_TYPE, row.type) }}</div>
            <div class="mt-2 flex items-center justify-between text-[12px]">
              <span class="t-num" :class="row.amountImpact >= 0 ? 'text-ok' : 'text-risk'">
                {{ row.amountImpact >= 0 ? '+' : '' }}{{ money(row.amountImpact) }}
              </span>
              <span class="t-num text-ink-3">{{ row.daysImpact > 0 ? '+' : '' }}{{ row.daysImpact }} 天 · {{ fmtDate(row.date) }}</span>
            </div>
          </div>
        </template>
      </CrudTable>

    <!-- 详情 -->
    <GlassModal :open="detailOpen" :title="detail?.title ?? '变更详情'" :subtitle="detail ? projName(detail.projectId) : ''" @close="detailOpen = false">
      <div v-if="detail" class="space-y-3.5">
        <div class="flex flex-wrap items-center gap-2">
          <GlassBadge :label="labelOf(CHANGE_TYPE, detail?.type ?? '')" tone="violet" size="sm" />
          <GlassBadge :label="labelOf(CHANGE_STATUS, detail?.status ?? '')" :tone="CHANGE_STATUS.find((s) => s.value === detail?.status)?.tone" size="sm" dot />
          <span class="t-num text-[12px] text-ink-4">{{ fmtDate(detail?.date ?? '') }} · 申请人 {{ empName(detail?.applicantId ?? '') }}</span>
        </div>

        <div class="grid gap-3 sm:grid-cols-2">
          <div class="rounded-[16px] bg-nv-1 p-4">
            <div class="mb-1.5 text-[12px] text-ink-4">变更前</div>
            <p class="text-[13px] leading-relaxed text-ink-2">{{ detail.before || '—' }}</p>
          </div>
          <div class="rounded-[16px] bg-accent/[0.07] p-4">
            <div class="mb-1.5 text-[12px] text-accent">变更后</div>
            <p class="text-[13px] leading-relaxed text-ink-1">{{ detail.after || '—' }}</p>
          </div>
        </div>

        <div class="rounded-[16px] bg-nv-1 p-4">
          <div class="mb-1.5 text-[12px] text-ink-4">变更原因</div>
          <p class="text-[13px] leading-relaxed text-ink-2">{{ detail.reason || '—' }}</p>
        </div>

        <div class="grid grid-cols-2 gap-3">
          <div class="rounded-[16px] bg-nv-1 p-4">
            <div class="text-[12px] text-ink-4">金额影响</div>
            <div class="t-num mt-1 text-[18px] font-semibold" :class="detail.amountImpact >= 0 ? 'text-ok' : 'text-risk'">
              {{ detail.amountImpact >= 0 ? '+' : '' }}{{ money(detail.amountImpact) }}
            </div>
          </div>
          <div class="rounded-[16px] bg-nv-1 p-4">
            <div class="text-[12px] text-ink-4">工期影响</div>
            <div class="t-num mt-1 text-[18px] font-semibold" :class="detail.daysImpact <= 0 ? 'text-ink-1' : 'text-risk'">
              {{ detail.daysImpact > 0 ? '+' : '' }}{{ detail.daysImpact }} 天
            </div>
          </div>
        </div>

        <div v-if="detail.approver" class="flex items-center gap-2 text-[12px] text-ink-3">
          <span class="text-ink-4">审批人</span>
          <span>{{ detail.approver }}</span>
        </div>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="detailOpen = false">关闭</GlassButton>
        <GlassButton v-if="detail && !detail.bomItemId && detail.status!=='approved' && canEdit('change')" variant="secondary" @click="detail && openEdit(detail); detailOpen = false">
          编辑<Pencil class="h-3.5 w-3.5" />
        </GlassButton>
      </template>
    </GlassModal>

    <!-- 新增 / 编辑 -->
    <GlassSheet :open="sheetOpen" :title="editing?.id ? '编辑变更' : '新增变更'" subtitle="记录变更前后的差异与影响" @close="sheetOpen = false">
      <ChangeForm ref="changeForm" v-model="editing" :project-id="pid" />
      <template #footer>
        <GlassButton variant="ghost" @click="sheetOpen = false">取消</GlassButton>
        <GlassButton variant="primary" @click="save">保存</GlassButton>
      </template>
    </GlassSheet>
  </div>
</template>
