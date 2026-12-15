<script setup lang="ts">
/** 人员管理：员工档案 + 工时排行 + 项目参与 + 多维筛选 + Excel 导出 */
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassStat from '@/components/glass/GlassStat.vue'
import CrudTable from '@/components/crud/CrudTable.vue'
import GlassAvatar from '@/components/glass/GlassAvatar.vue'
import GlassField from '@/components/glass/GlassField.vue'
import { useAppStore } from '@/stores/app'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { useReportFilter } from '@/composables/useReportFilter'
import { usePermission } from '@/composables/usePermission'
import { employeeService } from '@/services/employeeService'
import { EMPLOYEE_STATUS, labelOf } from '@/constants'
import { money, n2 } from '@/utils'
import type { Employee, EmployeeStatus } from '@/models'
import { Download, Phone, RotateCcw, Search, Trash2, Users2 } from '@lucide/vue'

const router = useRouter()
const app = useAppStore()
const { projName, projOptions } = useLookups()
const toast = useToast()
const { canEdit } = usePermission()

const pid = computed<string>({
  get: () => app.settings.currentProjectId,
  set: (v) => void app.setCurrentProject(v),
})

const employees = ref<Employee[]>([])
const ranking = ref<{ id: string; name: string; hours: number; cost: number; avatarHue: number }[]>([])
const loading = ref(false)

/* ----------------------------- 多维筛选 + 导出 ----------------------------- */
const STATUS_DICT = Object.fromEntries(EMPLOYEE_STATUS.map((s) => [s.value, s.label]))

const report = useReportFilter<Employee>({
  title: '员工花名册',
  source: () => employees.value,
  keyword: (row, kw) =>
    [row.name, row.code, row.department, row.position, row.phone, row.skill].some((v) =>
      (v ?? '').toLowerCase().includes(kw),
    ),
  predicates: [
    { key: 'status', field: 'status', label: '在职状态', dict: STATUS_DICT },
    { key: 'department', field: 'department', label: '部门', type: 'text' },
    { key: 'position', field: 'position', label: '职位', type: 'text' },
    { key: 'skill', field: 'skill', label: '技术方向', type: 'text' },
    { key: 'hireDate', field: 'hireDate', type: 'dateRange', label: '入职日期' },
  ],
})
const filtered = report.filtered

const PROJ_OPTS = computed(() => [{ value: '', label: '全部项目' }, ...projOptions()])
const STATUS_OPTS = computed(() => [{ value: '', label: '全部状态' }, ...EMPLOYEE_STATUS.map((s) => ({ value: s.value, label: s.label }))])

const summary = computed(() => ({
  total: employees.value.length,
  active: employees.value.filter((e) => e.status === 'active').length,
  leave: employees.value.filter((e) => e.status === 'leave').length,
  hours: ranking.value.reduce((a, r) => a + r.hours, 0),
  cost: ranking.value.reduce((a, r) => a + r.cost, 0),
}))

const columns = [
  { key: 'name', label: '姓名' },
  { key: 'code', label: '工号' },
  { key: 'department', label: '部门' },
  { key: 'position', label: '职位' },
  { key: 'phone', label: '电话' },
  { key: 'skill', label: '技术方向' },
  { key: 'projects', label: '参与项目', align: 'right' as const },
  { key: 'status', label: '状态' },
  { key: 'op', label: '操作' },
]

async function load() {
  loading.value = true
  const [list, rank] = await Promise.all([employeeService.list(), employeeService.workRanking(999)])
  employees.value = list
  ranking.value = rank
  loading.value = false
}
onMounted(load)

const hourMap = computed(() => new Map(ranking.value.map((r) => [r.id, r.hours])))

/* ----------------------------- 新增 / 编辑 ----------------------------- */
const open = ref(false)
const form = ref<Partial<Employee>>({})
function patch<K extends keyof Employee>(k: K, v: unknown) {
  form.value = { ...form.value, [k]: v }
}
function openNew() {
  form.value = {
    status: 'active',
    hireDate: new Date().toISOString().slice(0, 10),
    hourRate: 60,
    projectIds: pid.value ? [pid.value] : [],
    avatarHue: Math.floor(Math.random() * 360),
  }
  open.value = true
}
function openEdit(e: Employee) {
  form.value = { ...e }
  open.value = true
}
async function save() {
  const f = form.value
  if (!f.name) {
    toast.warn('请填写员工姓名')
    return
  }
  const data = {
    name: f.name,
    code: f.code ?? '',
    department: f.department ?? '',
    position: f.position ?? '',
    phone: f.phone ?? '',
    skill: f.skill ?? '',
    hireDate: f.hireDate ?? new Date().toISOString().slice(0, 10),
    status: (f.status ?? 'active') as EmployeeStatus,
    hourRate: Number(f.hourRate ?? 0),
    projectIds: f.projectIds ?? [],
    avatarHue: Number(f.avatarHue ?? 210),
    remark: f.remark,
  }
  if (f.id) {
    await employeeService.update(f.id, data)
    toast.ok('已保存', f.name)
  } else {
    await employeeService.create(data)
    toast.ok('已新增员工', f.name)
  }
  open.value = false
  await load()
}
async function remove(e: Employee) {
  if (!confirm(`确认删除员工「${e.name}」？此操作不可撤销`)) return
  await employeeService.remove(e.id)
  toast.ok('已删除', e.name)
  await load()
}

/* ----------------------------- 导出 ----------------------------- */
function doExport() {
  if (!filtered.value.length) {
    toast.warn('当前筛选条件下没有数据可导出')
    return
  }
  const filename = report.exportToExcel(
    (e) => ({
      姓名: e.name,
      工号: e.code || '',
      部门: e.department || '',
      职位: e.position || '',
      电话: e.phone || '',
      技术方向: e.skill || '',
      入职日期: e.hireDate || '',
      在职状态: STATUS_DICT[e.status] ?? e.status,
      小时工资: e.hourRate,
      累计工时: hourMap.value.get(e.id) ?? 0,
      参与项目数: e.projectIds.length,
      备注: e.remark || '',
    }),
    {
      summary: [
        {
          项目: `${report.filteredCount.value} / ${report.totalCount.value} 名员工`,
          在职: filtered.value.filter((e) => e.status === 'active').length,
          休假: filtered.value.filter((e) => e.status === 'leave').length,
          离职: filtered.value.filter((e) => e.status === 'off').length,
          累计工时: filtered.value.reduce(
            (a, e) => a + (hourMap.value.get(e.id) ?? 0),
            0,
          ),
        },
      ],
      remark: `导出人 ${app.settings.operatorName || '系统'} · 当前项目 ${pid.value ? projName(pid.value) : '全部'}`,
    },
  )
  toast.ok('已导出', filename)
}
</script>

<template>
  <div class="anim-in mx-auto w-full max-w-[1680px] px-3 pb-6 sm:px-1">
    <PageHeader
      title="人员管理"
      :subtitle="`${summary.total} 名员工 · ${summary.active} 人在职 · 累计 ${n2(summary.hours)} 工时 · 当前筛选 ${filtered.length} 人`"
    />

    <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <GlassStat label="员工总数" :value="summary.total" unit="人" tone="accent" hint="含离职 / 休假" />
      <GlassStat label="在职" :value="summary.active" unit="人" tone="ok" hint="当前可派工" />
      <GlassStat label="累计工时" :value="n2(summary.hours)" unit="h" tone="violet" hint="全部日报合计" />
      <GlassStat label="人工成本" :value="money(summary.cost)" tone="teal" hint="按小时工资核算" />
    </div>

    <!-- 多维筛选工具条 -->
    <GlassCard padding="sm" class="mb-3 mt-3">
      <div class="flex flex-wrap items-center gap-2.5">
        <div class="min-w-[200px] flex-1">
          <GlassInput
            v-model="report.filterState.keyword"
            size="sm"
            type="search"
            placeholder="搜索姓名 / 工号 / 岗位 / 电话 / 技术方向"
          >
            <template #icon><Search class="h-4 w-4" /></template>
          </GlassInput>
        </div>
        <GlassSegmented v-model="report.filterState.status" :options="STATUS_OPTS" size="sm" />
        <GlassInput
          v-model="report.filterState.department"
          size="sm"
          placeholder="部门"
          class="max-w-[120px]"
        />
        <GlassInput
          v-model="report.filterState.position"
          size="sm"
          placeholder="职位"
          class="max-w-[120px]"
        />
        <GlassInput
          v-model="report.filterState.skill"
          size="sm"
          placeholder="技术方向"
          class="max-w-[120px]"
        />
        <GlassInput
          v-model="pid"
          size="sm"
          :options="PROJ_OPTS"
          class="max-w-[160px]"
        />
      </div>
      <!-- 日期范围 + 重置 -->
      <div class="mt-2.5 flex flex-wrap items-center gap-2.5">
        <span class="text-[11.5px] text-ink-3">入职日期</span>
        <GlassInput
          :model-value="report.getDateRange('hireDate')[0]"
          type="date"
          size="sm"
          class="max-w-[150px]"
          @update:model-value="(v) => report.setDateRange('hireDate', [String(v ?? ''), report.getDateRange('hireDate')[1]])"
        />
        <span class="text-[11.5px] text-ink-4">至</span>
        <GlassInput
          :model-value="report.getDateRange('hireDate')[1]"
          type="date"
          size="sm"
          class="max-w-[150px]"
          @update:model-value="(v) => report.setDateRange('hireDate', [report.getDateRange('hireDate')[0], String(v ?? '')])"
        />
        <GlassButton size="xs" variant="ghost" @click="report.reset">
          <RotateCcw class="h-3.5 w-3.5" />重置筛选
        </GlassButton>
        <span class="ml-auto text-[11.5px] text-ink-3">
          共 {{ filtered.length }} / {{ employees.length }} 条
        </span>
      </div>
    </GlassCard>

    <CrudTable
      :columns="columns"
      :rows="filtered"
      :loading="loading"
      :row-key="(r) => r.id"
      :new-label="canEdit('employee') ? '新增员工' : undefined"
      @new="openNew"
      @row-click="(r: Employee) => router.push(`/employees/${r.id}`)"
    >
        <template v-if="canEdit('employee')" #actions>
          <GlassButton size="sm" variant="secondary" @click="doExport">
            <Download class="h-3.5 w-3.5" />导出 Excel
          </GlassButton>
        </template>
        <template #row="{ row }">
          <td class="px-4 py-3">
            <div class="flex items-center gap-2.5">
              <GlassAvatar :name="row.name" :hue="row.avatarHue" :size="32" />
              <div class="min-w-0">
                <div class="truncate font-medium text-ink-1">{{ row.name }}</div>
                <div class="t-num text-[11px] text-ink-4">{{ n2(hourMap.get(row.id) ?? 0) }} 工时</div>
              </div>
            </div>
          </td>
          <td class="t-num px-4 py-3 text-ink-3">{{ row.code || '—' }}</td>
          <td class="px-4 py-3 text-ink-2">{{ row.department || '—' }}</td>
          <td class="px-4 py-3 text-ink-2">{{ row.position || '—' }}</td>
          <td class="t-num px-4 py-3 text-ink-3">{{ row.phone || '—' }}</td>
          <td class="px-4 py-3 text-ink-3">{{ row.skill || '—' }}</td>
          <td class="t-num px-4 py-3 text-right text-ink-2">{{ row.projectIds.length }}</td>
          <td class="px-4 py-3">
            <GlassBadge :label="labelOf(EMPLOYEE_STATUS, row.status)" :tone="EMPLOYEE_STATUS.find((s) => s.value === row.status)?.tone" size="xs" dot />
          </td>
          <td class="px-4 py-3">
            <div v-if="canEdit('employee')" class="flex items-center gap-1.5">
              <GlassButton size="xs" variant="ghost" @click.stop="openEdit(row)">编辑</GlassButton>
              <button
                type="button"
                class="focus-ring grid h-7 w-7 place-items-center rounded-full text-ink-3 transition-colors hover:bg-risk/12 hover:text-risk"
                title="删除"
                @click.stop="remove(row)"
              >
                <Trash2 class="h-3.5 w-3.5" />
              </button>
            </div>
          </td>
        </template>
        <template #card="{ row }">
          <div class="glass rounded-[18px] p-3.5" @click="router.push(`/employees/${row.id}`)">
            <div class="flex items-center gap-3">
              <GlassAvatar :name="row.name" :hue="row.avatarHue" :size="38" />
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-2">
                  <span class="truncate text-[14px] font-medium text-ink-1">{{ row.name }}</span>
                  <GlassBadge :label="labelOf(EMPLOYEE_STATUS, row.status)" :tone="EMPLOYEE_STATUS.find((s) => s.value === row.status)?.tone" size="xs" />
                </div>
                <div class="mt-0.5 truncate text-[12px] text-ink-3">{{ row.department }} · {{ row.position }}</div>
              </div>
              <div class="text-right">
                <div class="t-num text-[13px] font-medium text-ink-1">{{ n2(hourMap.get(row.id) ?? 0) }}h</div>
                <div class="text-[11px] text-ink-4">累计工时</div>
              </div>
            </div>
            <div class="mt-2 flex items-center gap-3 text-[11.5px] text-ink-4">
              <span class="inline-flex items-center gap-1"><Phone class="h-3 w-3" />{{ row.phone || '—' }}</span>
              <span class="inline-flex items-center gap-1"><Users2 class="h-3 w-3" />{{ row.projectIds.length }} 个项目</span>
            </div>
          </div>
        </template>
    </CrudTable>

    <GlassSheet :open="open" :title="form.id ? '编辑员工' : '新增员工'" subtitle="维护员工档案与参与项目" @close="open = false">
      <div class="grid gap-3.5 sm:grid-cols-2">
        <GlassField label="姓名" required>
          <GlassInput :model-value="form.name" placeholder="张三" @update:model-value="(v) => patch('name', v)" />
        </GlassField>
        <GlassField label="工号">
          <GlassInput :model-value="form.code" placeholder="EMP-001" @update:model-value="(v) => patch('code', v)" />
        </GlassField>
        <GlassField label="部门">
          <GlassInput :model-value="form.department" placeholder="工程部" @update:model-value="(v) => patch('department', v)" />
        </GlassField>
        <GlassField label="职位">
          <GlassInput :model-value="form.position" placeholder="施工技术员" @update:model-value="(v) => patch('position', v)" />
        </GlassField>
        <GlassField label="电话">
          <GlassInput type="tel" :model-value="form.phone" @update:model-value="(v) => patch('phone', v)" />
        </GlassField>
        <GlassField label="技术方向">
          <GlassInput :model-value="form.skill" placeholder="监控 / 网络 / 弱电" @update:model-value="(v) => patch('skill', v)" />
        </GlassField>
        <GlassField label="入职时间">
          <GlassInput type="date" :model-value="form.hireDate" @update:model-value="(v) => patch('hireDate', v)" />
        </GlassField>
        <GlassField label="状态">
          <GlassInput :model-value="form.status" :options="EMPLOYEE_STATUS.map((s) => ({ value: s.value, label: s.label }))" @update:model-value="(v) => patch('status', v)" />
        </GlassField>
        <GlassField label="小时工资（元）">
          <GlassInput type="number" :model-value="form.hourRate" @update:model-value="(v) => patch('hourRate', v)" />
        </GlassField>
        <GlassField label="头像色相">
          <GlassInput type="number" :model-value="form.avatarHue" @update:model-value="(v) => patch('avatarHue', v)" />
        </GlassField>
        <GlassField label="参与项目" :span="2">
          <GlassInput
            type="textarea"
            :rows="2"
            :model-value="(form.projectIds ?? []).join(', ')"
            placeholder="留空表示暂不参与项目"
            @update:model-value="(v) => patch('projectIds', String(v).split(',').map((s) => s.trim()).filter(Boolean))"
          />
        </GlassField>
        <GlassField label="备注" :span="2">
          <GlassInput type="textarea" :rows="2" :model-value="form.remark" @update:model-value="(v) => patch('remark', v)" />
        </GlassField>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="open = false">取消</GlassButton>
        <GlassButton variant="primary" @click="save">保存</GlassButton>
      </template>
    </GlassSheet>
  </div>
</template>