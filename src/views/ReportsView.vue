<script setup lang="ts">
/** 员工日报：全局视图，支持按项目筛选，填写 / 查看 / 删除日报 */
import { computed, onMounted, ref, watch } from 'vue'
import PageHeader from '@/components/common/PageHeader.vue'
import CrudTable from '@/components/crud/CrudTable.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassStat from '@/components/glass/GlassStat.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import DemoTag from '@/components/common/DemoTag.vue'
import { isDemoId } from '@/utils/demoData'
import GlassAvatar from '@/components/glass/GlassAvatar.vue'
import ReportForm from '@/components/forms/ReportForm.vue'
import { useAppStore } from '@/stores/app'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { usePermission } from '@/composables/usePermission'
import { useNewIntent } from '@/composables/useNewIntent'
import { getStoredServerSession } from '@/data/serverSession'
import { reportService } from '@/services/reportService'
import { workQtyService } from '@/services/workQtyService'
import { fmtDate, sum, TODAY } from '@/utils'
import type { DailyReport, WorkQuantity } from '@/models'
import { Building2, ClipboardList, MapPin, Trash2 } from '@lucide/vue'

const app = useAppStore()
const { canEdit } = usePermission()
const { empName, empOf, projName, projOptions } = useLookups()
const toast = useToast()
const serverSession = getStoredServerSession()
const isWorker = serverSession?.role === 'worker'
const workerEmployeeId = serverSession?.employeeId ?? ''
const canManageReports = computed(() => canEdit('report'))

const pid = computed<string>(() => app.settings.currentProjectId)
const reports = ref<DailyReport[]>([])
const loading = ref(true)
const loadError = ref('')
const sheetOpen = ref(false)
const editing = ref<Partial<DailyReport> | null>(null)
const viewing = ref<DailyReport | null>(null)
const workQtyRows = ref<Partial<WorkQuantity>[]>([])

const PROJECT_FILTER = computed(() => [{ value: '', label: '全部项目' }, ...projOptions()])

const missingCount = ref(0)
const monthCount = computed(() => {
  const m = TODAY().slice(0, 7)
  return reports.value.filter((r) => (r.date ?? '').slice(0, 7) === m).length
})
const totalHours = computed(() => sum(reports.value.map((r) => r.hours ?? 0)))

const columns = [
  { key: 'date', label: '日期', width: '104px' },
  { key: 'project', label: '项目', width: '210px' },
  { key: 'employee', label: '填报人', width: '112px' },
  { key: 'location', label: '地点', width: '128px' },
  { key: 'content', label: '工作内容' },
  { key: 'hours', label: '工时', align: 'right' as const, width: '72px' },
  { key: 'problems', label: '问题', width: '110px' },
  { key: 'op', label: '操作', align: 'right' as const, width: '56px' },
]

/* 切换项目要重新取数：日报是按项目从服务端拉的，不像其它列表可以本地过滤。
   这里用 token 丢弃过期响应，避免快速连点时旧项目的数据盖回来。 */
let loadSeq = 0
async function load() {
  const seq = ++loadSeq
  loading.value = true
  loadError.value = ''
  try {
    const missing = (await reportService.missingToday()).length
    const list = pid.value ? await reportService.byProject(pid.value) : await reportService.list()
    if (seq !== loadSeq) return
    missingCount.value = missing
    reports.value = list
  } catch (e) {
    if (seq === loadSeq) loadError.value = e instanceof Error ? e.message : '请稍后重试'
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}
onMounted(load)
watch(pid, () => void load())

/* 从工作台 / 快捷新增跳转过来时直接打开填写表单（/reports?new=1） */
useNewIntent({ '1': openCreate })

function openCreate() {
  editing.value = { projectId: pid.value, ...(isWorker ? { employeeId: workerEmployeeId } : {}) }
  workQtyRows.value = []
  sheetOpen.value = true
}
async function openEdit(r: DailyReport) {
  if (isWorker && r.employeeId !== workerEmployeeId) {
    viewing.value = r
    return
  }
  editing.value = { ...r }
  workQtyRows.value = await workQtyService.byReport(r.id)
  sheetOpen.value = true
}

const reportForm = ref<InstanceType<typeof ReportForm> | null>(null)

async function save() {
  const v = editing.value
  if (!v || !reportForm.value?.validate()) {
    toast.warn('请完善必填项')
    return
  }
  if (v.id) {
    if (isWorker && v.employeeId !== workerEmployeeId) { toast.warn('只能编辑自己的日报'); return }
    const { id, ...rest } = v as unknown as DailyReport
    await reportService.update(id, rest)
    await workQtyService.replaceForReport(id, workQtyRows.value)
    toast.ok('日报已更新')
  } else {
    const created = await reportService.create({
      projectId: v.projectId ?? pid.value,
      employeeId: isWorker ? workerEmployeeId : (v.employeeId ?? ''),
      date: v.date ?? TODAY(),
      location: v.location ?? '',
      content: v.content,
      taskIds: v.taskIds ?? [],
      startTime: v.startTime ?? '08:00',
      endTime: v.endTime ?? '18:00',
      hours: v.hours ?? 0,
      problems: v.problems,
      planTomorrow: v.planTomorrow,
      photoIds: [],
    } as Omit<DailyReport, 'id' | 'createdAt' | 'updatedAt'>)
    await workQtyService.replaceForReport(created.id, workQtyRows.value)
    toast.ok('日报已提交')
  }
  sheetOpen.value = false
  editing.value = null
  workQtyRows.value = []
  await load()
}

async function remove(r: DailyReport) {
  if (isWorker && r.employeeId !== workerEmployeeId) { toast.warn('只能删除自己的日报'); return }
  await reportService.remove(r.id)
  toast.info('日报已删除')
  await load()
}
</script>

<template>
  <div class="page-surface anim-in">
    <PageHeader title="员工日报" :subtitle="`共 ${reports.length} 条记录`">
      <template #actions>
        <GlassButton v-if="canManageReports" variant="primary" size="sm" @click="openCreate">填写日报</GlassButton>
      </template>
    </PageHeader>

    <!-- 手机：三联紧凑数据条，避免第三张卡孤零零占半行、说明文字被截断 -->
    <GlassCard padding="sm" class="mb-3 sm:hidden">
      <div class="grid grid-cols-3 divide-x divide-glass-line">
        <div class="px-1 text-center">
          <p class="text-[12px] leading-tight tracking-tight text-ink-3 max-[300px]:text-[12px]">今日未提交</p>
          <p class="t-num mt-0.5 text-[20px] font-semibold text-risk">{{ missingCount }}<span class="ml-0.5 text-[12px] font-normal text-ink-3">人</span></p>
        </div>
        <div class="px-1 text-center">
          <p class="text-[12px] leading-tight tracking-tight text-ink-3 max-[300px]:text-[12px]">本月日报</p>
          <p class="t-num mt-0.5 text-[20px] font-semibold text-accent">{{ monthCount }}<span class="ml-0.5 text-[12px] font-normal text-ink-3">条</span></p>
        </div>
        <div class="px-1 text-center">
          <p class="text-[12px] leading-tight tracking-tight text-ink-3 max-[300px]:text-[12px]">累计工时</p>
          <p class="t-num mt-0.5 text-[20px] font-semibold text-ink-1">{{ totalHours }}<span class="ml-0.5 text-[12px] font-normal text-ink-3">h</span></p>
        </div>
      </div>
    </GlassCard>

    <section class="mb-3 hidden grid-cols-3 gap-3 sm:grid">
      <GlassStat label="今日未提交" :value="missingCount" unit="人" hint="应提交日报但缺席" tone="risk" />
      <GlassStat label="本月日报" :value="monthCount" unit="条" hint="当前月份提交量" tone="accent" />
      <GlassStat label="累计工时" :value="totalHours" unit="h" hint="全部日报合计" tone="violet" />
    </section>

    <GlassCard padding="sm" class="mb-3">
      <div class="flex flex-wrap items-center gap-2.5">
        <div class="min-w-[180px] flex-1">
          <GlassInput
            :model-value="pid"
            :options="PROJECT_FILTER"
            size="sm"
            placeholder="全部项目"
            @update:model-value="(v?: string | number) => app.setCurrentProject(String(v ?? ''))"
          >
            <template #icon><Building2 class="h-4 w-4" /></template>
          </GlassInput>
        </div>
      </div>
    </GlassCard>

    <CrudTable
      :error="loadError"
      @retry="load"
      :columns="columns"
      :rows="reports"
      :loading="loading"
      :row-key="(r: DailyReport) => r.id"
      empty-text="暂无日报"
      @new="openCreate"
      @row-click="openEdit"
    >
      <template #row="{ row }: { row: DailyReport }">
        <td class="t-num px-4 py-3 text-ink-2">{{ row.date }}</td>
        <td class="px-4 py-3 text-ink-2">
          <div class="flex items-center gap-1.5">
            <span class="min-w-0 truncate" :title="projName(row.projectId)">{{ projName(row.projectId) }}</span>
            <DemoTag v-if="isDemoId(row.projectId)" compact />
          </div>
        </td>
        <td class="px-4 py-3">
          <div class="flex items-center gap-1.5">
            <GlassAvatar :name="empName(row.employeeId)" :hue="empOf(row.employeeId)?.avatarHue ?? 210" :size="20" :ring="false" />
            <span class="truncate whitespace-nowrap text-ink-2">{{ empName(row.employeeId) }}</span>
          </div>
        </td>
        <td class="px-4 py-3 text-ink-3">
          <span class="inline-flex items-center gap-1"><MapPin class="h-3 w-3" />{{ row.location || '—' }}</span>
        </td>
        <td class="px-4 py-3 text-ink-2">
          <p class="line-clamp-1">{{ row.content }}</p>
        </td>
        <td class="t-num px-4 py-3 text-right font-medium text-ink-1">{{ row.hours }}h</td>
        <td class="px-4 py-3">
          <span v-if="row.problems" class="line-clamp-1 text-[12px] text-warn">{{ row.problems }}</span>
          <span v-else class="text-ink-4">—</span>
        </td>
        <td class="px-4 py-3">
          <button
            v-if="canManageReports && (!isWorker || row.employeeId === workerEmployeeId)"
            type="button"
            class="focus-ring grid h-9 w-9 place-items-center rounded-full text-ink-3 transition-colors hover:bg-risk/12 hover:text-risk"
            title="删除日报"
            @click.stop="remove(row)"
          >
            <Trash2 class="h-3.5 w-3.5" />
          </button>
        </td>
      </template>
      <template #card="{ row }: { row: DailyReport }">
        <div class="glass rounded-[18px] p-3.5" @click="openEdit(row)">
          <div class="flex items-center gap-2">
            <GlassAvatar :name="empName(row.employeeId)" :hue="empOf(row.employeeId)?.avatarHue ?? 210" :size="28" :ring="false" />
            <div class="min-w-0 flex-1">
              <p class="truncate text-[13.5px] font-medium text-ink-1">{{ empName(row.employeeId) }}</p>
              <p class="t-num text-[12px] text-ink-4">{{ row.date }}</p>
            </div>
            <span class="t-num shrink-0 rounded-full bg-nv-2 px-2 py-0.5 text-[12px] font-medium text-ink-2">{{ row.hours }}h</span>
          </div>
          <p class="mt-1.5 truncate text-[12px] text-ink-3">{{ projName(row.projectId) }}</p>
          <p class="mt-1.5 line-clamp-2 text-[12.5px] leading-relaxed text-ink-2">{{ row.content }}</p>
          <p v-if="row.problems" class="mt-1.5 line-clamp-1 text-[12px] text-warn">问题：{{ row.problems }}</p>
        </div>
      </template>
    </CrudTable>

    <GlassSheet
      :open="sheetOpen"
      :title="editing?.id ? '编辑日报' : '填写日报'"
      :subtitle="projName(pid)"
      size="auto"
      @close="sheetOpen = false"
    >
      <ReportForm ref="reportForm" v-model="editing" v-model:work-qty="workQtyRows" :project-id="pid" :worker-mode="isWorker" :employee-id="workerEmployeeId" />
      <template #footer>
        <GlassButton variant="ghost" @click="sheetOpen = false">取消</GlassButton>
        <GlassButton variant="primary" @click="save">保存</GlassButton>
      </template>
    </GlassSheet>

    <GlassModal :open="!!viewing" title="日报详情" :subtitle="viewing ? projName(viewing.projectId) : ''" @close="viewing = null">
      <div v-if="viewing" class="space-y-4">
        <div class="flex items-center gap-2.5">
          <GlassAvatar :name="empName(viewing.employeeId)" :hue="empOf(viewing.employeeId)?.avatarHue ?? 210" :size="36" />
          <div>
            <p class="text-[14px] font-medium text-ink-1">{{ empName(viewing.employeeId) }}</p>
            <p class="t-num text-[12px] text-ink-3">{{ fmtDate(viewing.date) }} · {{ viewing.hours }}h</p>
          </div>
        </div>
        <div class="rounded-[14px] bg-nv-1 p-3.5">
          <p class="mb-1 text-[12px] text-ink-3">工作内容</p>
          <p class="text-[13px] leading-relaxed text-ink-1">{{ viewing.content }}</p>
        </div>
        <div v-if="viewing.problems" class="rounded-[14px] bg-warn/10 p-3.5">
          <p class="mb-1 text-[12px] text-warn">存在问题</p>
          <p class="text-[13px] leading-relaxed text-ink-1">{{ viewing.problems }}</p>
        </div>
        <div v-if="viewing.planTomorrow" class="rounded-[14px] bg-nv-1 p-3.5">
          <p class="mb-1 text-[12px] text-ink-3">明日计划</p>
          <p class="text-[13px] leading-relaxed text-ink-1">{{ viewing.planTomorrow }}</p>
        </div>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="viewing = null">关闭</GlassButton>
        <GlassButton
          v-if="viewing && (!isWorker || viewing.employeeId === workerEmployeeId)"
          variant="secondary"
          @click="viewing && (openEdit(viewing), (viewing = null))"
        >
          <ClipboardList class="h-3.5 w-3.5" />编辑
        </GlassButton>
      </template>
    </GlassModal>
  </div>
</template>
