<script setup lang="ts">
/** 工具管理：工具台账 + 借用归还 + 超期提醒 */
import { computed, onMounted, ref } from 'vue'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassStat from '@/components/glass/GlassStat.vue'
import CrudTable from '@/components/crud/CrudTable.vue'
import GlassField from '@/components/glass/GlassField.vue'
import { useAppStore } from '@/stores/app'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { useNewIntent } from '@/composables/useNewIntent'
import { toolService } from '@/services/toolService'
import { TOOL_STATUS, labelOf } from '@/constants'
import { TODAY, addDays, daysLeft, fmtDate, money } from '@/utils'
import type { Tool, ToolLoan, ToolStatus } from '@/models'
import { ArrowLeftRight, Search, Trash2, Undo2, Wrench } from '@lucide/vue'
import { confirmAction } from '@/composables/useConfirm'

const app = useAppStore()
const { empOptions, empName, projOptions, projName } = useLookups()
const toast = useToast()

const pid = computed<string>({
  get: () => app.settings.currentProjectId,
  set: (v) => void app.setCurrentProject(v),
})

const keyword = ref('')
const statusFilter = ref<string>('')
const tab = ref<'tools' | 'loans'>('tools')
const tools = ref<Tool[]>([])
const loans = ref<ToolLoan[]>([])
const stats = ref<{ total: number; borrowed: number; value: number; loanCount: number; active: number }>({
  total: 0,
  borrowed: 0,
  value: 0,
  loanCount: 0,
  active: 0,
})
const loading = ref(false)
const loadError = ref('')

const PROJ_OPTS = computed(() => [{ value: '', label: '全部项目' }, ...projOptions()])
const STATUS_OPTS = computed(() => [{ value: '', label: '全部状态' }, ...TOOL_STATUS.map((s) => ({ value: s.value, label: s.label }))])

const toolMap = computed(() => new Map(tools.value.map((t) => [t.id, t])))
const toolName = (id: string) => toolMap.value.get(id)?.name ?? '未知工具'

const filteredTools = computed(() => {
  const k = keyword.value.trim().toLowerCase()
  return tools.value.filter((t) => {
    const okS = statusFilter.value === '' || t.status === statusFilter.value
    const okK = !k || [t.name, t.code, t.brand, t.model, t.category].some((v) => (v ?? '').toLowerCase().includes(k))
    return okS && okK
  })
})

const filteredLoans = computed(() => {
  const k = keyword.value.trim().toLowerCase()
  return loans.value.filter((l) => {
    const okP = pid.value === '' || l.projectId === pid.value
    const okK = !k || [toolName(l.toolId), empName(l.employeeId)].some((v) => v.toLowerCase().includes(k))
    return okP && okK
  })
})

const overdueCount = computed(
  () => loans.value.filter((l) => !l.actualReturnAt && (daysLeft(l.expectReturnAt) ?? 0) < 0).length,
)

/** 借用状态：已归还 / 超期 / 借用中 */
function loanState(l: ToolLoan): { label: string; tone: 'ok' | 'risk' | 'accent' } {
  if (l.actualReturnAt) return { label: '已归还', tone: 'ok' }
  if ((daysLeft(l.expectReturnAt) ?? 0) < 0) return { label: '超期未还', tone: 'risk' }
  return { label: '借用中', tone: 'accent' }
}

const toolColumns = [
  { key: 'code', label: '工具编号' },
  { key: 'name', label: '名称' },
  { key: 'category', label: '类别' },
  { key: 'brand', label: '品牌 / 型号' },
  { key: 'purchaseDate', label: '购买时间' },
  { key: 'price', label: '购买价格', align: 'right' as const },
  { key: 'keeper', label: '保管人' },
  { key: 'status', label: '状态' },
  { key: 'op', label: '操作' },
]

const loanColumns = [
  { key: 'tool', label: '工具' },
  { key: 'employee', label: '借用人' },
  { key: 'project', label: '项目' },
  { key: 'borrowAt', label: '借用时间' },
  { key: 'expect', label: '预计归还' },
  { key: 'actual', label: '实际归还' },
  { key: 'state', label: '状态' },
  { key: 'op', label: '操作' },
]

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    const [t, l, s] = await Promise.all([toolService.list(), toolService.loans(), toolService.stats()])
    tools.value = t
    loans.value = l
    stats.value = s
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : '请稍后重试'
  } finally {
    loading.value = false
  }
}
onMounted(load)

/* 从工作台 / 快捷新增跳转过来时直接打开对应表单（/tools?new=1 新增，/tools?new=borrow 借出） */
useNewIntent({ '1': openNew, borrow: openBorrow })

/* ----------------------------- 借出 / 归还 ----------------------------- */
const borrowOpen = ref(false)
const borrowForm = ref<Partial<ToolLoan>>({})
function openBorrow(tool?: Tool) {
  borrowForm.value = {
    toolId: tool?.id ?? '',
    employeeId: '',
    projectId: pid.value || '',
    borrowAt: TODAY(),
    expectReturnAt: addDays(TODAY(), 7),
    remark: '',
  }
  borrowOpen.value = true
}
async function saveBorrow() {
  const f = borrowForm.value
  if (!f.toolId) {
    toast.warn('请选择要借出的工具')
    return
  }
  if (!f.employeeId) {
    toast.warn('请选择借用人')
    return
  }
  await toolService.borrow({
    toolId: f.toolId,
    employeeId: f.employeeId,
    projectId: f.projectId || undefined,
    borrowAt: f.borrowAt ?? TODAY(),
    expectReturnAt: f.expectReturnAt ?? addDays(TODAY(), 7),
    remark: f.remark,
  })
  toast.ok('已借出', toolName(f.toolId))
  borrowOpen.value = false
  await load()
}
async function returnLoan(l: ToolLoan) {
  await toolService.returnTool(l.id)
  toast.ok('已归还', toolName(l.toolId))
  await load()
}

/* ----------------------------- 工具台账编辑 ----------------------------- */
const editOpen = ref(false)
const form = ref<Partial<Tool>>({})
function patch<K extends keyof Tool>(k: K, v: unknown) {
  form.value = { ...form.value, [k]: v }
}
function openNew() {
  form.value = {
    status: 'available',
    purchaseDate: TODAY(),
    price: 0,
    category: '',
  }
  editOpen.value = true
}
function openEdit(t: Tool) {
  form.value = { ...t }
  editOpen.value = true
}
async function save() {
  const f = form.value
  if (!f.name) {
    toast.warn('请填写工具名称')
    return
  }
  const data = {
    code: f.code ?? '',
    name: f.name,
    brand: f.brand,
    model: f.model,
    category: f.category ?? '',
    purchaseDate: f.purchaseDate ?? TODAY(),
    price: Number(f.price ?? 0),
    status: (f.status ?? 'available') as ToolStatus,
    keeperId: f.keeperId,
    location: f.location,
    remark: f.remark,
  }
  if (f.id) {
    await toolService.update(f.id, data)
    toast.ok('已保存', f.name)
  } else {
    await toolService.create(data)
    toast.ok('已新增工具', f.name)
  }
  editOpen.value = false
  await load()
}
async function remove(t: Tool) {
  if (!(await confirmAction({
    title: '删除工具',
    message: `工具「${t.name}」会被删除，借还记录保留，不可撤销。`,
    tone: 'danger',
  }))) return
  await toolService.remove(t.id)
  toast.ok('已删除', t.name)
  await load()
}
</script>

<template>
  <div class="page-surface anim-in">
    <PageHeader title="工具管理" :subtitle="`${stats.total} 件工具 · ${stats.active} 件在借 · ${overdueCount} 件超期`">
      <template #actions>
        <GlassButton variant="primary" size="sm" @click="openNew">新增工具</GlassButton>
        <GlassButton variant="secondary" size="sm" @click="openBorrow">
          <ArrowLeftRight class="h-4 w-4" />借出工具
        </GlassButton>
      </template>
    </PageHeader>

    <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <GlassStat label="工具总数" :value="stats.total" unit="件" tone="accent" hint="全部在册工具" />
      <GlassStat label="借出中" :value="stats.borrowed" unit="件" tone="violet" hint="当前占用" />
      <GlassStat label="超期未还" :value="overdueCount" unit="件" tone="risk" hint="需催收" />
      <GlassStat label="工具总价值" :value="money(stats.value)" tone="teal" hint="按购买价格" />
    </div>

    <div class="mb-3 mt-3 flex flex-wrap items-center gap-2.5">
      <GlassSegmented
        v-model="tab"
        :options="[
          { value: 'tools', label: '工具台账' },
          { value: 'loans', label: `借用记录 · ${loans.length}` },
        ]"
        size="sm"
      />
      <div class="min-w-[200px] flex-1">
        <GlassInput v-model="keyword" size="sm" type="search" placeholder="搜索工具名称 / 编号 / 借用人">
          <template #icon><Search class="h-4 w-4" /></template>
        </GlassInput>
      </div>
      <GlassSegmented v-if="tab === 'tools'" v-model="statusFilter" :options="STATUS_OPTS" size="sm" />
      <GlassSegmented v-else v-model="pid" :options="PROJ_OPTS" size="sm" />
    </div>

    <!-- 工具台账 -->
    <CrudTable
      :error="loadError"
      @retry="load"
      v-if="tab === 'tools'"
      :columns="toolColumns"
      :rows="filteredTools"
      :loading="loading"
      :row-key="(r) => r.id"
      empty-text="暂无工具"
      @new="openNew"
      @row-click="(r: Tool) => openEdit(r)"
    >
      <template #row="{ row }">
          <td class="t-num px-4 py-3 text-ink-3">{{ row.code || '—' }}</td>
          <td class="px-4 py-3 font-medium text-ink-1">{{ row.name }}</td>
          <td class="px-4 py-3 text-ink-2">{{ row.category || '—' }}</td>
          <td class="px-4 py-3 text-ink-3">{{ [row.brand, row.model].filter(Boolean).join(' ') || '—' }}</td>
          <td class="t-num px-4 py-3 text-ink-3">{{ fmtDate(row.purchaseDate) }}</td>
          <td class="t-num px-4 py-3 text-right text-ink-2">{{ money(row.price) }}</td>
          <td class="px-4 py-3 text-ink-2">{{ empName(row.keeperId ?? '') }}</td>
          <td class="px-4 py-3">
            <GlassBadge :label="labelOf(TOOL_STATUS, row.status)" :tone="TOOL_STATUS.find((s) => s.value === row.status)?.tone" size="xs" dot />
          </td>
          <td class="px-4 py-3">
            <div class="flex items-center gap-1.5">
              <GlassButton
                v-if="row.status === 'available'"
                size="xs"
                variant="ghost"
                @click.stop="openBorrow(row)"
              >
                借出
              </GlassButton>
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
          <div class="glass rounded-[16px] p-3.5" @click="openEdit(row)">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="truncate text-[14px] font-medium text-ink-1">{{ row.name }}</div>
                <div class="t-num mt-0.5 text-[12px] text-ink-4">{{ row.code || '—' }} · {{ row.category || '—' }}</div>
              </div>
              <GlassBadge :label="labelOf(TOOL_STATUS, row.status)" :tone="TOOL_STATUS.find((s) => s.value === row.status)?.tone" size="xs" />
            </div>
            <div class="mt-2 flex items-center justify-between text-[12px] text-ink-3">
              <span>保管：{{ empName(row.keeperId ?? '') }}</span>
              <span class="t-num text-ink-1">{{ money(row.price) }}</span>
            </div>
          </div>
        </template>
      </CrudTable>

    <!-- 借用记录 -->
    <CrudTable v-else :columns="loanColumns" :rows="filteredLoans" :loading="loading" :row-key="(r) => r.id">
      <template #row="{ row }">
          <td class="px-4 py-3">
            <span class="inline-flex items-center gap-1.5 font-medium text-ink-1">
              <Wrench class="h-3.5 w-3.5 text-ink-4" />{{ toolName(row.toolId) }}
            </span>
          </td>
          <td class="px-4 py-3 text-ink-2">{{ empName(row.employeeId) }}</td>
          <td class="px-4 py-3 text-ink-2">{{ row.projectId ? projName(row.projectId) : '—' }}</td>
          <td class="t-num px-4 py-3 text-ink-3">{{ fmtDate(row.borrowAt) }}</td>
          <td class="t-num px-4 py-3" :class="!row.actualReturnAt && (daysLeft(row.expectReturnAt) ?? 0) < 0 ? 'font-medium text-risk' : 'text-ink-3'">
            {{ fmtDate(row.expectReturnAt) }}
          </td>
          <td class="t-num px-4 py-3 text-ink-3">{{ row.actualReturnAt ? fmtDate(row.actualReturnAt) : '—' }}</td>
          <td class="px-4 py-3">
            <GlassBadge :label="loanState(row).label" :tone="loanState(row).tone" size="xs" dot />
          </td>
          <td class="px-4 py-3">
            <GlassButton v-if="!row.actualReturnAt" size="xs" variant="ghost" @click.stop="returnLoan(row)">
              <Undo2 class="h-3.5 w-3.5" />归还
            </GlassButton>
            <span v-else class="text-[12px] text-ink-4">已完成</span>
          </td>
        </template>
        <template #card="{ row }">
          <div class="glass rounded-[16px] p-3.5">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="truncate text-[14px] font-medium text-ink-1">{{ toolName(row.toolId) }}</div>
                <div class="mt-0.5 text-[12px] text-ink-3">{{ empName(row.employeeId) }} · {{ row.projectId ? projName(row.projectId) : '未关联项目' }}</div>
              </div>
              <GlassBadge :label="loanState(row).label" :tone="loanState(row).tone" size="xs" />
            </div>
            <div class="mt-2 flex items-center justify-between text-[12px] text-ink-4">
              <span class="t-num">{{ fmtDate(row.borrowAt) }} → {{ fmtDate(row.expectReturnAt) }}</span>
              <GlassButton v-if="!row.actualReturnAt" size="xs" variant="ghost" @click.stop="returnLoan(row)">归还</GlassButton>
            </div>
          </div>
        </template>
      </CrudTable>

    <!-- 借出 -->
    <GlassSheet :open="borrowOpen" title="借出工具" subtitle="登记借用人、项目与预计归还日期" @close="borrowOpen = false">
      <div class="grid gap-3.5 sm:grid-cols-2">
        <GlassField label="工具" required>
          <GlassInput
            :model-value="borrowForm.toolId"
            :options="tools.filter((t) => t.status === 'available').map((t) => ({ value: t.id, label: t.name }))"
            @update:model-value="(v) => (borrowForm.toolId = v as string)"
          />
        </GlassField>
        <GlassField label="借用人" required>
          <GlassInput
            :model-value="borrowForm.employeeId"
            :options="empOptions()"
            @update:model-value="(v) => (borrowForm.employeeId = v as string)"
          />
        </GlassField>
        <GlassField label="项目">
          <GlassInput
            :model-value="borrowForm.projectId"
            :options="[{ value: '', label: '不关联项目' }, ...projOptions()]"
            @update:model-value="(v) => (borrowForm.projectId = v as string)"
          />
        </GlassField>
        <GlassField label="借用时间" required>
          <GlassInput type="date" :model-value="borrowForm.borrowAt" @update:model-value="(v) => (borrowForm.borrowAt = v as string)" />
        </GlassField>
        <GlassField label="预计归还" required>
          <GlassInput type="date" :model-value="borrowForm.expectReturnAt" @update:model-value="(v) => (borrowForm.expectReturnAt = v as string)" />
        </GlassField>
        <GlassField label="备注" :span="2">
          <GlassInput type="textarea" :rows="2" :model-value="borrowForm.remark" @update:model-value="(v) => (borrowForm.remark = v as string)" />
        </GlassField>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="borrowOpen = false">取消</GlassButton>
        <GlassButton variant="primary" @click="saveBorrow">确认借出</GlassButton>
      </template>
    </GlassSheet>

    <!-- 新增 / 编辑工具 -->
    <GlassSheet :open="editOpen" :title="form.id ? '编辑工具' : '新增工具'" subtitle="维护工具台账基础信息" @close="editOpen = false">
      <div class="grid gap-3.5 sm:grid-cols-2">
        <GlassField label="工具名称" required>
          <GlassInput :model-value="form.name" placeholder="如：光纤熔接机" @update:model-value="(v) => patch('name', v)" />
        </GlassField>
        <GlassField label="工具编号">
          <GlassInput :model-value="form.code" placeholder="TOL-001" @update:model-value="(v) => patch('code', v)" />
        </GlassField>
        <GlassField label="类别">
          <GlassInput :model-value="form.category" placeholder="电工 / 光纤 / 登高" @update:model-value="(v) => patch('category', v)" />
        </GlassField>
        <GlassField label="状态">
          <GlassInput
            :model-value="form.status"
            :options="TOOL_STATUS.map((s) => ({ value: s.value, label: s.label }))"
            @update:model-value="(v) => patch('status', v)"
          />
        </GlassField>
        <GlassField label="品牌">
          <GlassInput :model-value="form.brand" @update:model-value="(v) => patch('brand', v)" />
        </GlassField>
        <GlassField label="型号">
          <GlassInput :model-value="form.model" @update:model-value="(v) => patch('model', v)" />
        </GlassField>
        <GlassField label="购买时间">
          <GlassInput type="date" :model-value="form.purchaseDate" @update:model-value="(v) => patch('purchaseDate', v)" />
        </GlassField>
        <GlassField label="购买价格（元）">
          <GlassInput type="number" :model-value="form.price" @update:model-value="(v) => patch('price', v)" />
        </GlassField>
        <GlassField label="保管人">
          <GlassInput :model-value="form.keeperId" :options="[{ value: '', label: '未指定' }, ...empOptions()]" @update:model-value="(v) => patch('keeperId', v)" />
        </GlassField>
        <GlassField label="存放位置">
          <GlassInput :model-value="form.location" placeholder="如：工具库 B 柜" @update:model-value="(v) => patch('location', v)" />
        </GlassField>
        <GlassField label="备注" :span="2">
          <GlassInput type="textarea" :rows="2" :model-value="form.remark" @update:model-value="(v) => patch('remark', v)" />
        </GlassField>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="editOpen = false">取消</GlassButton>
        <GlassButton variant="primary" @click="save">保存</GlassButton>
      </template>
    </GlassSheet>
  </div>
</template>
