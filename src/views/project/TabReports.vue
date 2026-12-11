<script setup lang="ts">
/** 项目日报：列表 + 工时统计 + 填报 */
import { computed, onMounted, ref } from 'vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassSkeleton from '@/components/glass/GlassSkeleton.vue'
import GlassAvatar from '@/components/glass/GlassAvatar.vue'
import ReportItem from '@/components/common/ReportItem.vue'
import ReportForm from '@/components/forms/ReportForm.vue'
import { reportService } from '@/services/reportService'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { buildProjectArchive, exportMonthlyReport, exportProjectArchive, type ArchiveItem } from '@/metrics/monthly'
import { money, TODAY } from '@/utils'
import type { DailyReport, Project } from '@/models'
import { Archive, FileSpreadsheet, Plus, Printer, Sparkles } from '@lucide/vue'
import { getStoredServerSession } from '@/data/serverSession'

const props = defineProps<{ projectId: string; project: Project }>()
const { empName, empOf } = useLookups()
const toast = useToast()
const session = getStoredServerSession()
const isWorker = session?.role === 'worker'
const employeeId = session?.employeeId ?? ''

const reports = ref<DailyReport[]>([])
const hours = ref(0)
const cost = ref(0)
const byEmp = ref<Map<string, { hours: number; cost: number; count: number }>>(new Map())
const loading = ref(true)
const error = ref<string | null>(null)
const sheetOpen = ref(false)
const editing = ref<Partial<DailyReport> | null>(null)

async function load() {
  loading.value = true
  error.value = null
  try {
  const [rs, ph] = await Promise.all([reportService.byProject(props.projectId), reportService.projectHours(props.projectId)])
  reports.value = rs
  hours.value = ph.hours
  cost.value = ph.cost
  byEmp.value = ph.byEmp
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    error.value = msg
    toast.error('加载失败：' + msg)
  } finally {
    loading.value = false
  }
}
onMounted(load)

const ranking = computed(() =>
  [...byEmp.value.entries()]
    .map(([id, v]) => ({ id, ...v }))
    .sort((a, b) => b.hours - a.hours)
    .slice(0, 6),
)
const maxHours = computed(() => Math.max(1, ...ranking.value.map((r) => r.hours)))

/* ---------------- 一键月报 / 数字档案（P1-19 / P1-20） ---------------- */
const month = ref(TODAY().slice(0, 7))
const exporting = ref(false)
const archive = ref<{ items: ArchiveItem[]; ready: number; total: number } | null>(null)
const archiveOpen = ref(false)
const summaryOpen = ref(false)
const summary = ref<string>('')
import { buildMonthlyReport, toMarkdown as toMarkdownSummary } from '@/metrics/monthlySummary'
import { exportToPrint } from '@/utils/exporters'

async function loadArchive() {
  archive.value = await buildProjectArchive(props.projectId)
}
onMounted(loadArchive)

async function doMonthly() {
  exporting.value = true
  try {
    const f = await exportMonthlyReport(props.projectId, month.value)
    toast.ok(`月报已生成：${f}`)
  } catch (e) {
    toast.error('生成失败：' + (e instanceof Error ? e.message : String(e)))
  } finally {
    exporting.value = false
  }
}

/** AI 自动月报摘要：纯文本 + Markdown 两种 */
async function showSummary() {
  exporting.value = true
  try {
    const r = await buildMonthlyReport(props.projectId, month.value)
    if (!r) return toast.warn('暂无项目数据')
    summary.value = r.summary + '\n\n---\n\n' + toMarkdownSummary(r)
    summaryOpen.value = true
  } finally {
    exporting.value = false
  }
}
function copySummary() {
  navigator.clipboard.writeText(summary.value)
  toast.ok('已复制到剪贴板')
}
function printSummary() {
  exportToPrint(`${props.project.name} ${month.value} 月报`)
}
function downloadSummary() {
  const r = `${props.project.name} ${month.value} 月报\n\n` + summary.value
  const blob = new Blob([r], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${props.project.name}_${month.value}_月报.md`
  a.click()
  URL.revokeObjectURL(url)
  toast.ok('Markdown 已下载')
}

async function doArchive() {
  exporting.value = true
  try {
    const f = await exportProjectArchive(props.projectId)
    toast.ok(`数字档案已导出：${f}`)
  } catch (e) {
    toast.error('导出失败：' + (e instanceof Error ? e.message : String(e)))
  } finally {
    exporting.value = false
  }
}

function openCreate() {
  editing.value = { projectId: props.projectId, ...(isWorker ? { employeeId } : {}) }
  sheetOpen.value = true
}
function openEdit(r: DailyReport) {
  if (isWorker && r.employeeId !== employeeId) {
    toast.info('其他员工的日报仅可查看')
    return
  }
  editing.value = { ...r }
  sheetOpen.value = true
}

const reportForm = ref<InstanceType<typeof ReportForm> | null>(null)

async function save() {
  const v = editing.value
  if (!reportForm.value?.validate()) {
    toast.warn('请完善必填项')
    return
  }
  const payload = { ...v, projectId: props.projectId } as Omit<DailyReport, 'id' | 'createdAt' | 'updatedAt'>
  if (isWorker && v?.id && v.employeeId !== employeeId) {
    toast.warn('只能编辑自己的日报')
    return
  }
  if (v?.id) {
    const { id, ...rest } = v as DailyReport
    await reportService.update(id, rest as Partial<DailyReport>)
    toast.ok('日报已更新')
  } else {
    await reportService.create({ ...payload, employeeId: isWorker ? employeeId : payload.employeeId })
    toast.ok('日报已提交')
  }
  sheetOpen.value = false
  await load()
}
</script>

<template>
  <!-- 一键月报 + 数字档案（P1-19 / P1-20）：数据全部从业务数据算出来，不人工维护 -->
  <GlassCard padding="md" class="mb-3">
    <div class="flex flex-wrap items-center gap-3">
      <div class="flex items-center gap-2">
        <FileSpreadsheet class="h-4 w-4 text-accent" :stroke-width="2.2" />
        <span class="text-[13px] font-medium text-ink-1">一键月报</span>
        <span class="text-[11.5px] text-ink-3">本月度项目综合报表</span>
      </div>
      <GlassInput :model-value="month" placeholder="YYYY-MM" class="!w-32" @update:model-value="month = String($event)" />
      <GlassButton size="sm" variant="secondary" :loading="exporting" @click="doMonthly">导出 Excel</GlassButton>
      <GlassButton size="sm" variant="primary" :loading="exporting" @click="showSummary"><Sparkles class="h-3.5 w-3.5" :stroke-width="2.2" />AI 摘要</GlassButton>

      <span class="mx-1 h-4 w-px bg-nv-3" />

      <div class="flex items-center gap-2">
        <Archive class="h-4 w-4 text-accent" :stroke-width="2.2" />
        <span class="text-[13px] font-medium text-ink-1">数字档案</span>
        <span class="text-[11.5px] text-ink-3" v-if="archive">齐备 {{ archive.ready }}/{{ archive.total }} 项</span>
      </div>
      <GlassButton size="sm" variant="ghost" @click="archiveOpen = true">查看清单</GlassButton>
      <GlassButton size="sm" variant="secondary" :loading="exporting" @click="doArchive">导出档案</GlassButton>
    </div>
  </GlassCard>

  <div class="grid gap-3 lg:grid-cols-[1fr_320px]">
    <GlassCard padding="lg">
      <template #header>
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 class="t-display text-[15px] font-semibold text-ink-1">员工日报</h3>
            <p class="mt-0.5 text-[12.5px] text-ink-3">{{ reports.length }} 条记录</p>
          </div>
          <GlassButton variant="primary" size="sm" @click="openCreate">
            <Plus class="h-4 w-4" :stroke-width="2.4" />填写日报
          </GlassButton>
        </div>
      </template>

      <GlassSkeleton v-if="loading" :lines="6" />
      <GlassEmpty v-else-if="!reports.length" text="暂无日报" hint="现场人员每天收工后提交" />
      <div v-else class="space-y-2.5">
        <ReportItem v-for="r in reports" :key="r.id" :report="r" @click="openEdit" />
      </div>
    </GlassCard>

    <div class="space-y-3">
      <GlassCard title="工时统计" padding="lg">
        <div class="grid grid-cols-2 gap-3">
          <div>
            <p class="text-[11.5px] text-ink-3">累计工时</p>
            <p class="t-num mt-1 text-[22px] font-semibold text-ink-1">{{ Math.round(hours) }}<span class="text-[13px] text-ink-3"> h</span></p>
          </div>
          <div>
            <p class="text-[11.5px] text-ink-3">人工成本</p>
            <p class="t-num mt-1 text-[22px] font-semibold text-ok">{{ money(cost, true) }}</p>
          </div>
        </div>
      </GlassCard>

      <GlassCard title="人员工时排行" padding="lg">
        <div v-if="!ranking.length" class="py-4 text-center text-[12px] text-ink-4">暂无数据</div>
        <ul v-else class="space-y-2.5">
          <li v-for="r in ranking" :key="r.id" class="flex items-center gap-2.5">
            <GlassAvatar :name="empName(r.id)" :hue="empOf(r.id)?.avatarHue ?? 210" :size="26" :ring="false" />
            <div class="min-w-0 flex-1">
              <div class="flex items-center justify-between">
                <span class="truncate text-[12.5px] text-ink-1">{{ empName(r.id) }}</span>
                <span class="t-num text-[12px] text-ink-2">{{ r.hours }}h</span>
              </div>
              <div class="mt-1 h-1 overflow-hidden rounded-full bg-nv-4">
                <div
                  class="h-full rounded-full bg-[linear-gradient(90deg,#30D15880,#30D158)]"
                  :style="{ width: (r.hours / maxHours) * 100 + '%' }"
                />
              </div>
            </div>
          </li>
        </ul>
      </GlassCard>
    </div>
  </div>

  <GlassSheet :open="sheetOpen" :title="editing?.id ? '编辑日报' : '填写日报'" :subtitle="project.name" size="auto" @close="sheetOpen = false">
    <ReportForm ref="reportForm" v-model="editing" :project-id="projectId" :worker-mode="isWorker" :employee-id="employeeId" />
    <template #footer>
      <GlassButton variant="ghost" @click="sheetOpen = false">取消</GlassButton>
      <GlassButton variant="primary" @click="save">提交</GlassButton>
    </template>
  </GlassSheet>

  <!-- 数字档案清单 -->
  <GlassSheet :open="archiveOpen" title="项目数字档案" subtitle="19 项资料齐备情况" size="half" @close="archiveOpen = false">
    <div class="space-y-2">
      <div class="flex items-center gap-3 rounded-xl bg-nv-4/40 px-3 py-2">
        <span class="t-num text-[18px] font-semibold text-ok">{{ archive?.ready ?? 0 }}</span>
        <span class="text-[12px] text-ink-3">/ {{ archive?.total ?? 0 }} 项齐备</span>
        <div class="ml-auto h-1.5 w-32 overflow-hidden rounded-full bg-nv-4">
          <div
            class="h-full bg-[linear-gradient(90deg,#30D15880,#30D158)]"
            :style="{ width: ((archive?.ready ?? 0) / Math.max(1, archive?.total ?? 1)) * 100 + '%' }"
          />
        </div>
      </div>
      <ul class="divide-y divide-nv-3">
        <li v-for="(it, idx) in archive?.items ?? []" :key="idx" class="flex items-center gap-3 py-2.5">
          <span
            class="h-6 w-6 shrink-0 rounded-full text-center text-[11px] leading-6"
            :class="it.missing ? 'bg-warn/15 text-warn' : 'bg-ok/15 text-ok'"
          >{{ it.missing ? '!' : '✓' }}</span>
          <div class="min-w-0 flex-1">
            <p class="truncate text-[13px] text-ink-1">{{ it.section }}</p>
            <p class="truncate text-[11.5px] text-ink-3">{{ it.source }}</p>
          </div>
          <span class="text-[11.5px] text-ink-3">{{ it.count }} 条</span>
        </li>
      </ul>
    </div>
    <template #footer>
      <GlassButton variant="ghost" @click="archiveOpen = false">关闭</GlassButton>
      <GlassButton variant="primary" :loading="exporting" @click="doArchive">导出 Excel</GlassButton>
    </template>
  </GlassSheet>

  <!-- AI 月报摘要（P3-3） -->
  <GlassSheet :open="summaryOpen" title="AI 月报摘要" :subtitle="`${project.name} · ${month}`" size="auto" @close="summaryOpen = false">
    <pre class="max-h-[60vh] overflow-auto whitespace-pre-wrap rounded-2xl border border-hairline bg-nv-1 p-4 text-[12.5px] leading-relaxed text-ink-1">{{ summary }}</pre>
    <template #footer>
      <GlassButton variant="ghost" @click="downloadSummary">下载 Markdown</GlassButton>
      <GlassButton variant="ghost" @click="printSummary"><Printer class="h-3.5 w-3.5" :stroke-width="2.2" />打印 / PDF</GlassButton>
      <GlassButton variant="primary" @click="copySummary">复制全文</GlassButton>
    </template>
  </GlassSheet>
</template>
