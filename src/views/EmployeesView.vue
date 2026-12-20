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
import MobileFilterGroup from '@/components/glass/MobileFilterGroup.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassStat from '@/components/glass/GlassStat.vue'
import CrudTable from '@/components/crud/CrudTable.vue'
import GlassAvatar from '@/components/glass/GlassAvatar.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassSwitch from '@/components/glass/GlassSwitch.vue'
import { useAppStore } from '@/stores/app'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { useReportFilter } from '@/composables/useReportFilter'
import { usePermission } from '@/composables/usePermission'
import { employeeService } from '@/services/employeeService'
import { certAlert } from '@/utils/cert'
import { EMPLOYEE_STATUS, labelOf } from '@/constants'
import { BIZ_ACTIONS, BIZ_ACTION_LABEL, MODULE_LABEL, type BizAction, type PermModule } from '@/constants/permissions'
import { money, n2 } from '@/utils'
import type { Employee, EmployeeStatus } from '@/models'
import { Download, Phone, RotateCcw, Search, Trash2, Users2 } from '@lucide/vue'
import { friendlyRemoteError } from '@/utils/remoteError'
import { getStoredServerSession, listEmployeeAccounts, provisionEmployeeAccount, setEmployeeAccountEnabled, setEmployeeAccountPermissions, type EmployeeAccount } from '@/data/serverSession'
import { confirmAction } from '@/composables/useConfirm'

const router = useRouter()
const app = useAppStore()
const { projName, projOptions, refreshEmployees } = useLookups()
const toast = useToast()
const { canEdit } = usePermission()
const isServerAdmin = getStoredServerSession()?.role === 'admin'
const accountByEmployee = ref(new Map<string, EmployeeAccount>())
const activationInfo = ref<{ username: string; activationCode: string } | null>(null)
const accountSaving = ref('')
const permissionSheetOpen = ref(false)
const permissionTarget = ref<Employee | null>(null)
const permissionSaving = ref(false)
/** 这次改权限的理由（可选）：写进审计日志，日后追“为什么给他开放这个” */
const permissionReason = ref('')
const permissionDraft = ref<Record<string, { view: boolean; edit: boolean; actions?: BizAction[] }>>({})
/** 七动作细项：仅在「编辑」打开后展开，避免抽屉一屏全是开关 */
const permissionActionsOpen = ref<Set<PermModule>>(new Set())
const permissionModules = (Object.keys(MODULE_LABEL) as PermModule[]).filter((module) => module !== 'settings')
const defaultWorkerView: PermModule[] = permissionModules.filter(m=>m!=='settlement')
const defaultWorkerEdit = new Set(['task', 'report', 'photo'])

function openPermissions(employee: Employee) {
  const account = accountByEmployee.value.get(employee.id)
  const view = new Set(account?.permissions?.view ?? defaultWorkerView)
  const edit = new Set(account?.permissions?.edit ?? [...defaultWorkerEdit])
  permissionTarget.value = employee
  const actions = account?.permissions?.actions ?? {}
  permissionDraft.value = Object.fromEntries(
    permissionModules.map((module) => {
      const configured = actions[module]
      return [
        module,
        {
          view: view.has(module),
          edit: edit.has(module) && view.has(module),
          // 没配过动作 = 不收窄（等价全部动作）
          actions: configured && configured.length ? (configured as BizAction[]) : undefined,
        },
      ]
    }),
  )
  permissionActionsOpen.value = new Set()
  permissionReason.value = ''
  permissionSheetOpen.value = true
}

/** 勾掉/勾上某个动作；勾满就回到「不收窄」，免得配置里留一堆全选噪音 */
function toggleAction(module: PermModule, action: BizAction) {
  const current = permissionDraft.value[module] ?? { view: false, edit: false }
  const base = current.actions ?? [...BIZ_ACTIONS]
  const next = base.includes(action) ? base.filter((a) => a !== action) : [...base, action]
  const normalized = next.length === BIZ_ACTIONS.length ? undefined : next
  permissionDraft.value = { ...permissionDraft.value, [module]: { ...current, actions: normalized } }
}

function actionsOf(module: PermModule): BizAction[] {
  return permissionDraft.value[module]?.actions ?? [...BIZ_ACTIONS]
}

function toggleActionsOpen(module: PermModule) {
  const next = new Set(permissionActionsOpen.value)
  if (next.has(module)) next.delete(module)
  else next.add(module)
  permissionActionsOpen.value = next
}

function setPermissionView(module: PermModule, value: boolean) {
  const current = permissionDraft.value[module] ?? { view: false, edit: false }
  permissionDraft.value = { ...permissionDraft.value, [module]: { view: value, edit: value ? current.edit : false } }
}

async function savePermissions() {
  const employee = permissionTarget.value
  if (!employee) return
  permissionSaving.value = true
  try {
    const view = permissionModules.filter((module) => permissionDraft.value[module]?.view)
    const edit = permissionModules.filter((module) => permissionDraft.value[module]?.view && permissionDraft.value[module]?.edit)
    const actions: Record<string, BizAction[]> = {}
    for (const module of edit) {
      const configured = permissionDraft.value[module]?.actions
      if (configured && configured.length) actions[module] = configured
    }
    await setEmployeeAccountPermissions(employee.id, view, edit, Object.keys(actions).length ? actions : undefined, permissionReason.value.trim() || undefined)
    const accounts = await listEmployeeAccounts()
    accountByEmployee.value = new Map(accounts.map((account) => [account.employeeId, account]))
    permissionSheetOpen.value = false
    toast.ok('权限已保存', employee.name)
  } catch (error) {
    toast.error('保存权限失败', errorMessage(error))
  } finally { permissionSaving.value = false }
}

const pid = computed<string>({
  get: () => app.settings.currentProjectId,
  set: (v) => void app.setCurrentProject(v),
})

const employees = ref<Employee[]>([])
const ranking = ref<{ id: string; name: string; hours: number; cost: number; avatarHue: number }[]>([])
const loading = ref(false)
const loadError = ref('')
const saving = ref(false)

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
/** 「更多筛选」里生效的条件数量（手机上显示红点提示） */
const advCount = computed(
  () =>
    [report.filterState.department, report.filterState.position, report.filterState.skill, ...report.getDateRange('hireDate')].filter(
      (v) => v !== undefined && v !== null && String(v) !== '',
    ).length,
)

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
  { key: 'name', label: '姓名', width: '176px', required: true },
  { key: 'code', label: '工号', width: '94px' },
  { key: 'department', label: '部门', width: '80px' },
  { key: 'position', label: '职位', width: '94px' },
  { key: 'phone', label: '电话', width: '108px' },
  { key: 'skill', label: '技术方向', width: '150px' },
  // 参与项目数量属于次要信息，默认收起，需要时在「列设置」里打开
  { key: 'projects', label: '参与项目', align: 'right' as const, width: '78px', defaultHidden: true },
  { key: 'status', label: '状态', width: '76px' },
  ...(isServerAdmin ? [{ key: 'account', label: '登录账号', width: '200px' }] : []),
  { key: 'op', label: '操作', width: '96px', required: true },
]

async function load() {
  loading.value = true
  try {
    const [list, rank] = await Promise.all([employeeService.list(), employeeService.workRanking(999)])
    employees.value = list
    ranking.value = rank
    if (isServerAdmin) {
      const accounts = await listEmployeeAccounts()
      accountByEmployee.value = new Map(accounts.map((account) => [account.employeeId, account]))
    }
  } catch (error) {
    loadError.value = errorMessage(error)
    toast.error('员工数据加载失败', errorMessage(error))
  } finally {
    loading.value = false
  }
}
onMounted(load)

function accountStatus(employeeId: string): string {
  const account = accountByEmployee.value.get(employeeId)
  if (!account) return '未创建账号'
  if (!account.enabled) return '已停用'
  return account.needsActivation || !account.hasPassword ? '待首次设密' : '已启用'
}

function accountTone(employeeId: string): 'ok' | 'warn' | 'idle' {
  const account = accountByEmployee.value.get(employeeId)
  if (!account || !account.enabled) return 'idle'
  return account.needsActivation || !account.hasPassword ? 'warn' : 'ok'
}

async function createOrResetAccount(employee: Employee) {
  accountSaving.value = employee.id
  try {
    const result = await provisionEmployeeAccount(employee.id)
    activationInfo.value = { username: result.username, activationCode: result.activationCode }
    const accounts = await listEmployeeAccounts()
    accountByEmployee.value = new Map(accounts.map((account) => [account.employeeId, account]))
  } catch (error) {
    toast.error('员工账号操作失败', errorMessage(error))
  } finally { accountSaving.value = '' }
}

async function toggleAccount(employee: Employee) {
  const account = accountByEmployee.value.get(employee.id)
  if (!account) return
  accountSaving.value = employee.id
  try {
    await setEmployeeAccountEnabled(employee.id, !account.enabled)
    accountByEmployee.value.set(employee.id, { ...account, enabled: !account.enabled })
    toast.ok(!account.enabled ? '员工账号已启用' : '员工账号已停用', employee.name)
  } catch (error) {
    toast.error('账号状态更新失败', errorMessage(error))
  } finally { accountSaving.value = '' }
}

async function copyActivationInfo() {
  if (!activationInfo.value) return
  try {
    await navigator.clipboard.writeText('登录名：' + activationInfo.value.username + '\n首次激活码：' + activationInfo.value.activationCode)
    toast.ok('激活信息已复制')
  } catch { toast.warn('无法自动复制，请手动复制激活码') }
}

const hourMap = computed(() => new Map(ranking.value.map((r) => [r.id, r.hours])))

/* ----------------------------- 新增 / 编辑 ----------------------------- */
const open = ref(false)
const form = ref<Partial<Employee>>({})
function patch<K extends keyof Employee>(k: K, v: unknown) {
  form.value = { ...form.value, [k]: v }
}
function updateProjectIds(event: Event) {
  const select = event.target as HTMLSelectElement
  patch('projectIds', Array.from(select.selectedOptions, (option) => option.value))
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
  if (f.phone && !/^1[3-9]\d{9}$/.test(String(f.phone).replace(/[-\s]/g, ''))) {
    toast.warn('手机号格式不正确', '请输入 11 位大陆手机号')
    return
  }
  const hourlyRate = Number(f.hourRate ?? 0)
  if (!Number.isFinite(hourlyRate) || hourlyRate < 0) {
    toast.warn('小时工资不能为负数')
    return
  }
  const hireDate = String(f.hireDate ?? '')
  if (hireDate > new Date().toISOString().slice(0, 10)) {
    toast.warn('入职日期不能晚于今天')
    return
  }
  if (f.code?.trim()) {
    const duplicated = employees.value.some((e) => e.code.trim() === f.code!.trim() && e.id !== f.id)
    if (duplicated) {
      toast.warn('工号已存在', '请换一个唯一工号')
      return
    }
  }
  const data = {
    name: f.name,
    code: f.code ?? '',
    department: f.department ?? '',
    position: f.position ?? '',
    phone: f.phone ?? '',
    skill: f.skill ?? '',
    hireDate: hireDate || new Date().toISOString().slice(0, 10),
    status: (f.status ?? 'active') as EmployeeStatus,
    hourRate: hourlyRate,
    // form.value 是 Vue 响应式对象，写入 IndexedDB 前必须转换为普通数组，
    // 否则浏览器会因 Proxy 无法结构化克隆而抛出 DataCloneError。
    projectIds: Array.isArray(f.projectIds) ? f.projectIds.map((id) => String(id)) : [],
    avatarHue: Number(f.avatarHue ?? 210),
    remark: f.remark ? String(f.remark) : '',
  }
  saving.value = true
  try {
    if (f.id) {
      await employeeService.update(f.id, data)
      toast.ok('已保存', f.name)
    } else {
      await employeeService.create(data)
      toast.ok('已新增员工', f.name)
    }
    open.value = false
    await refreshEmployees()
    await load()
  } catch (error) {
    toast.error('保存员工失败', errorMessage(error))
  } finally {
    saving.value = false
  }
}
async function remove(e: Employee) {
  if (!(await confirmAction({
    title: '删除员工',
    message: `员工「${e.name}」会被移出人员台账，账号停用，历史工时与日报保留。`,
    tone: 'danger',
  }))) return
  try {
    await employeeService.remove(e.id)
    toast.ok('已删除', e.name)
    await refreshEmployees()
    await load()
  } catch (error) {
    toast.error('删除员工失败', errorMessage(error))
  }
}

function errorMessage(error: unknown): string {
  return friendlyRemoteError(error)
}

/* ----------------------------- 导出 ----------------------------- */
async function doExport() {
  if (!filtered.value.length) {
    toast.warn('当前筛选条件下没有数据可导出')
    return
  }
  const filename = await report.exportToExcel(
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
  <div class="page-surface anim-in">
    <PageHeader
      title="人员管理"
      :subtitle="`${summary.total} 名员工 · ${summary.active} 人在职 · 累计 ${n2(summary.hours)} 工时 · 当前筛选 ${filtered.length} 人`">
      <template #actions>
        <GlassButton v-if="canEdit('employee')" variant="primary" size="sm" @click="openNew">新增员工</GlassButton>
      </template>
    </PageHeader>

    <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <GlassStat label="员工总数" :value="summary.total" unit="人" tone="accent" hint="含离职 / 休假" />
      <GlassStat label="在职" :value="summary.active" unit="人" tone="ok" hint="当前可派工" />
      <GlassStat label="累计工时" :value="n2(summary.hours)" unit="h" tone="violet" hint="全部日报合计" />
      <GlassStat label="人工成本" :value="money(summary.cost)" tone="teal" hint="按小时工资核算" />
    </div>

    <!-- 多维筛选工具条 -->
    <GlassCard padding="sm" class="mb-3 mt-3">
      <div class="flex flex-wrap items-center gap-2.5">
        <div class="w-full sm:min-w-[200px] sm:flex-1">
          <GlassInput
            v-model="report.filterState.keyword"
            size="sm"
            type="search"
            placeholder="搜索姓名 / 工号 / 岗位 / 电话 / 技术方向"
          >
            <template #icon><Search class="h-4 w-4" /></template>
          </GlassInput>
        </div>
        <GlassSegmented v-model="report.filterState.status" :options="STATUS_OPTS" size="sm" class="max-sm:w-full" />
        <MobileFilterGroup label="更多筛选" :count="advCount" @reset="report.reset">
          <GlassInput v-model="report.filterState.department" size="sm" placeholder="部门" class="sm:max-w-[120px]" />
          <GlassInput v-model="report.filterState.position" size="sm" placeholder="职位" class="sm:max-w-[120px]" />
          <GlassInput v-model="report.filterState.skill" size="sm" placeholder="技术方向" class="sm:max-w-[120px]" />
          <GlassInput v-model="pid" size="sm" :options="PROJ_OPTS" class="sm:max-w-[160px]" />
          <div class="col-span-2 flex items-center gap-2 sm:col-span-1">
            <span class="shrink-0 text-[12px] text-ink-3">入职</span>
            <GlassInput
              :model-value="report.getDateRange('hireDate')[0]"
              type="date" accessible-name="入职日期从"
              size="sm"
              class="min-w-0 flex-1 sm:max-w-[140px]"
              @update:model-value="(v) => report.setDateRange('hireDate', [String(v ?? ''), report.getDateRange('hireDate')[1]])"
            />
            <span class="text-[12px] text-ink-4">至</span>
            <GlassInput
              :model-value="report.getDateRange('hireDate')[1]"
              type="date" accessible-name="入职日期至"
              size="sm"
              class="min-w-0 flex-1 sm:max-w-[140px]"
              @update:model-value="(v) => report.setDateRange('hireDate', [report.getDateRange('hireDate')[0], String(v ?? '')])"
            />
          </div>
          <GlassButton size="sm" variant="ghost" class="justify-center max-sm:hidden" @click="report.reset">
            <RotateCcw class="h-3.5 w-3.5" />重置筛选
          </GlassButton>
        </MobileFilterGroup>
        <span class="ml-auto hidden text-[12px] text-ink-3 sm:block">
          共 {{ filtered.length }} / {{ employees.length }} 条
        </span>
      </div>
      <p class="mt-2 text-[12px] text-ink-3 sm:hidden">共 {{ filtered.length }} / {{ employees.length }} 人</p>
    </GlassCard>

    <CrudTable
      :error="loadError"
      @retry="load"
      :columns="columns"
      :rows="filtered"
      :loading="loading"
      :row-key="(r) => r.id"
      @new="openNew"
      @row-click="(r: Employee) => router.push(`/employees/${r.id}`)"
    >
        <template v-if="canEdit('employee')" #actions>
          <GlassButton size="sm" variant="secondary" @click="doExport">
            <Download class="h-3.5 w-3.5" />导出 Excel
          </GlassButton>
        </template>
        <template #row="{ row, visibleKeys }">
          <td v-if="visibleKeys.includes('name')" class="px-4 py-3">
            <div class="flex items-center gap-2.5">
              <GlassAvatar :name="row.name" :hue="row.avatarHue" :file-id="row.avatarFileId" :size="32" />
              <div class="min-w-0">
                <div class="flex items-center gap-1.5">
                  <span class="truncate font-medium text-ink-1">{{ row.name }}</span>
                  <GlassBadge
                    v-if="certAlert(row.certExpiry)"
                    :label="certAlert(row.certExpiry)?.text ?? ''"
                    :tone="certAlert(row.certExpiry)?.tone === 'risk' ? 'risk' : 'warn'"
                    size="xs"
                    :dot="false"
                  />
                </div>
                <div class="t-num text-[12px] text-ink-4">{{ n2(hourMap.get(row.id) ?? 0) }} 工时</div>
              </div>
            </div>
          </td>
          <td v-if="visibleKeys.includes('code')" class="t-num whitespace-nowrap px-3 py-3 text-ink-3">{{ row.code || '—' }}</td>
          <td v-if="visibleKeys.includes('department')" class="whitespace-nowrap px-3 py-3 text-ink-2">{{ row.department || '—' }}</td>
          <td v-if="visibleKeys.includes('position')" class="whitespace-nowrap px-3 py-3 text-ink-2">{{ row.position || '—' }}</td>
          <td v-if="visibleKeys.includes('phone')" class="t-num whitespace-nowrap px-3 py-3 text-ink-3">{{ row.phone || '—' }}</td>
          <td v-if="visibleKeys.includes('skill')" class="px-3 py-3 text-ink-3" :title="row.skill">
            <div class="line-clamp-2 max-w-[160px] leading-[1.35]">{{ row.skill || '—' }}</div>
          </td>
          <td v-if="visibleKeys.includes('projects')" class="t-num px-4 py-3 text-right text-ink-2">{{ row.projectIds.length }}</td>
          <td v-if="visibleKeys.includes('status')" class="px-4 py-3">
            <GlassBadge :label="labelOf(EMPLOYEE_STATUS, row.status)" :tone="EMPLOYEE_STATUS.find((s) => s.value === row.status)?.tone" size="xs" dot />
          </td>
          <td v-if="visibleKeys.includes('account') && isServerAdmin" class="px-3 py-3">
            <div class="flex min-w-0 flex-col items-start gap-1">
              <GlassBadge :label="accountStatus(row.id)" :tone="accountTone(row.id)" size="xs" />
              <div class="flex flex-col items-start gap-0.5">
                <GlassButton size="xs" variant="ghost" :loading="accountSaving === row.id" @click.stop="createOrResetAccount(row)">
                  {{ accountByEmployee.has(row.id) ? '重置激活码' : '生成账号' }}
                </GlassButton>
                <div v-if="accountByEmployee.has(row.id)" class="flex items-center gap-0.5">
                  <GlassButton size="xs" variant="ghost" :disabled="accountSaving === row.id" @click.stop="toggleAccount(row)">
                    {{ accountByEmployee.get(row.id)?.enabled ? '停用' : '启用' }}
                  </GlassButton>
                  <GlassButton size="xs" variant="ghost" @click.stop="openPermissions(row)">权限</GlassButton>
                </div>
              </div>
            </div>
          </td>
          <td v-if="visibleKeys.includes('op')" class="px-4 py-3">
            <div v-if="canEdit('employee')" class="flex items-center gap-1.5">
              <GlassButton size="xs" variant="ghost" @click.stop="openEdit(row)">编辑</GlassButton>
              <button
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
          <div class="glass rounded-[16px] p-3.5" @click="router.push(`/employees/${row.id}`)">
            <div class="flex items-center gap-3">
              <GlassAvatar :name="row.name" :hue="row.avatarHue" :file-id="row.avatarFileId" :size="38" />
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-2">
                  <span class="truncate text-[14px] font-medium text-ink-1">{{ row.name }}</span>
                  <GlassBadge :label="labelOf(EMPLOYEE_STATUS, row.status)" :tone="EMPLOYEE_STATUS.find((s) => s.value === row.status)?.tone" size="xs" />
                </div>
                <div class="mt-0.5 truncate text-[12px] text-ink-3">{{ row.department }} · {{ row.position }}</div>
              </div>
              <div class="text-right">
                <div class="t-num text-[13px] font-medium text-ink-1">{{ n2(hourMap.get(row.id) ?? 0) }}h</div>
                <div class="text-[12px] text-ink-4">累计工时</div>
              </div>
            </div>
            <div class="mt-2 flex items-center gap-3 text-[12px] text-ink-4">
              <span class="inline-flex items-center gap-1"><Phone class="h-3 w-3" />{{ row.phone || '—' }}</span>
              <span class="inline-flex items-center gap-1"><Users2 class="h-3 w-3" />{{ row.projectIds.length }} 个项目</span>
            </div>
            <div v-if="isServerAdmin" class="mt-3 flex flex-wrap items-center gap-1.5 border-t border-glass-line pt-2.5" @click.stop>
              <GlassBadge :label="accountStatus(row.id)" :tone="accountTone(row.id)" size="xs" />
              <GlassButton size="xs" variant="ghost" :loading="accountSaving === row.id" @click="createOrResetAccount(row)">
                {{ accountByEmployee.has(row.id) ? '重置激活码' : '生成账号' }}
              </GlassButton>
              <GlassButton v-if="accountByEmployee.has(row.id)" size="xs" variant="ghost" :disabled="accountSaving === row.id" @click="toggleAccount(row)">
                {{ accountByEmployee.get(row.id)?.enabled ? '停用' : '启用' }}
              </GlassButton>
              <GlassButton v-if="accountByEmployee.has(row.id)" size="xs" variant="ghost" @click="openPermissions(row)">权限</GlassButton>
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
          <select
            multiple
            :value="form.projectIds ?? []"
            class="focus-ring min-h-[88px] w-full rounded-[14px] border border-glass-line bg-nv-2 px-3.5 py-2.5 text-[13px] text-ink-1 transition-colors hover:border-glass-line-2"
            @change="updateProjectIds"
          >
            <option v-for="project in projOptions()" :key="project.value" :value="project.value" class="bg-[var(--dropdown-bg)] text-[var(--dropdown-fg)]">
              {{ project.label }}
            </option>
          </select>
          <p class="mt-1 text-[12px] text-ink-4">按住 Ctrl / Command 可多选项目</p>
        </GlassField>
        <GlassField label="备注" :span="2">
          <GlassInput type="textarea" :rows="2" :model-value="form.remark" @update:model-value="(v) => patch('remark', v)" />
        </GlassField>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="open = false">取消</GlassButton>
        <GlassButton variant="primary" :loading="saving" :disabled="saving" @click="save">保存</GlassButton>
      </template>
    </GlassSheet>

    <GlassSheet :open="permissionSheetOpen" :title="`权限配置 · ${permissionTarget?.name ?? ''}`" subtitle="控制员工可查看和编辑的业务模块" size="full" @close="permissionSheetOpen = false">
      <div class="space-y-2">
        <!-- 三列栅格：模块名占满剩余，两个开关各占 56px 且水平居中，表头与开关严格同列对齐 -->
        <div class="grid grid-cols-[minmax(0,1fr)_56px_56px] items-center gap-3 border-b border-glass-line px-3 pb-2 text-[12px] text-ink-3">
          <span>业务模块</span>
          <span class="text-center">查看</span>
          <span class="text-center">编辑</span>
        </div>
        <div v-for="module in permissionModules" :key="module" class="rounded-[14px] border border-glass-line bg-nv-1 px-3 py-2.5">
          <div class="grid grid-cols-[minmax(0,1fr)_56px_56px] items-center gap-3">
            <span class="truncate text-[13px] text-ink-1">{{ MODULE_LABEL[module] }}</span>
            <div class="flex items-center justify-center">
              <GlassSwitch :model-value="permissionDraft[module]?.view ?? false" @update:model-value="(value) => setPermissionView(module, value)" />
            </div>
            <div class="flex items-center justify-center">
              <GlassSwitch :model-value="permissionDraft[module]?.edit ?? false" :disabled="!(permissionDraft[module]?.view ?? false)" @update:model-value="(value) => permissionDraft = { ...permissionDraft, [module]: { ...(permissionDraft[module] ?? { view: true }), view: true, edit: value, actions: value ? permissionDraft[module]?.actions : undefined } }" />
            </div>
          </div>
          <!-- 七动作：编辑权打开后才展开，未动过 = 全部动作 -->
          <div v-if="permissionDraft[module]?.edit" class="mt-2 border-t border-glass-line pt-2">
            <button type="button" class="flex w-full items-center justify-between text-[12px] text-ink-3" @click="toggleActionsOpen(module)">
              <span>
                动作范围
                <span class="ml-1 text-ink-4">{{ permissionDraft[module]?.actions ? `已收窄到 ${permissionDraft[module]?.actions?.length ?? 0} 项` : '全部允许' }}</span>
              </span>
              <span class="text-ink-4">{{ permissionActionsOpen.has(module) ? '收起' : '细分' }}</span>
            </button>
            <div v-if="permissionActionsOpen.has(module)" class="mt-2 flex flex-wrap gap-1.5">
              <button
                v-for="action in BIZ_ACTIONS"
                :key="action"
                type="button"
                class="rounded-full border px-2.5 py-1 text-[12px] transition-colors"
                :class="actionsOf(module).includes(action) ? 'border-accent/40 bg-accent/10 text-accent' : 'border-glass-line bg-bg-raise text-ink-4'"
                @click="toggleAction(module, action)"
              >{{ BIZ_ACTION_LABEL[action] }}</button>
            </div>
          </div>
        </div>
      </div>
      <div class="mt-3 border-t border-glass-line pt-3">
        <GlassField label="变更说明（可选）" hint="比如「新来施工员，只给日报和照片」；会随本次授权一起进审计日志">
          <GlassInput v-model="permissionReason" placeholder="这次为什么改权限" />
        </GlassField>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="permissionSheetOpen = false">取消</GlassButton>
        <GlassButton variant="primary" :loading="permissionSaving" :disabled="permissionSaving" @click="savePermissions">保存权限</GlassButton>
      </template>
    </GlassSheet>

    <GlassModal :open="!!activationInfo" title="员工账号已准备" subtitle="请将此激活信息安全地交给员工；关闭后激活码不再显示" width="460px" @close="activationInfo = null">
      <div v-if="activationInfo" class="space-y-3 rounded-[16px] border border-glass-line bg-nv-1 p-4">
        <div>
          <p class="text-[12px] text-ink-3">登录名</p>
          <p class="mt-1 select-all text-[15px] font-semibold text-ink-1">{{ activationInfo.username }}</p>
        </div>
        <div>
          <p class="text-[12px] text-ink-3">首次激活码</p>
          <p class="mt-1 break-all font-mono text-[14px] font-semibold text-accent">{{ activationInfo.activationCode }}</p>
        </div>
        <p class="text-[12px] leading-relaxed text-ink-3">员工首次使用姓名和激活码登录后，需要自行设置一个非空密码。激活码仅显示这一次。</p>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="activationInfo = null">关闭</GlassButton>
        <GlassButton variant="primary" @click="copyActivationInfo">复制激活信息</GlassButton>
      </template>
    </GlassModal>
  </div>
</template>
