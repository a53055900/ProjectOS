<script setup lang="ts">
/** 设备管理：设备台账 + 多维筛选 + 关键字搜索 + Excel 导出 + 详情 */
import { computed, onMounted, ref } from 'vue'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassStat from '@/components/glass/GlassStat.vue'
import CrudTable from '@/components/crud/CrudTable.vue'
import DeviceForm from '@/components/forms/DeviceForm.vue'
import { useAppStore } from '@/stores/app'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { useReportFilter } from '@/composables/useReportFilter'
import { usePermission } from '@/composables/usePermission'
import { useNewIntent } from '@/composables/useNewIntent'
import { deviceService } from '@/services/deviceService'
import { DEVICE_STATUS, labelOf, colorOf } from '@/constants'
import { money, fmtDate } from '@/utils'
import type { Device } from '@/models'
import { aggregateDeviceInventory, pct } from '@/utils/deviceInventory'
import { Boxes, Download, Monitor, Pencil, RotateCcw, Search, Trash2 } from '@lucide/vue'

const app = useAppStore()
const { projName, projOptions } = useLookups()
const toast = useToast()
const { canEdit } = usePermission()

const pid = computed<string>({
  get: () => app.settings.currentProjectId,
  set: (v) => void app.setCurrentProject(v),
})

const devices = ref<Device[]>([])
const st = ref<{
  total: number
  value: number
  priced: number
  unpriced: number
  fault: number
  byStatus: Record<string, number>
}>({
  total: 0,
  value: 0,
  priced: 0,
  unpriced: 0,
  fault: 0,
  byStatus: {},
})
const loading = ref(false)
const loadError = ref('')

const statusLabel = (s: string) => labelOf(DEVICE_STATUS, s as Device['status'])
const statusTone = (s: string) => DEVICE_STATUS.find((o) => o.value === s)?.tone ?? 'idle'
const STATUS_DICT = Object.fromEntries(DEVICE_STATUS.map((s) => [s.value, s.label]))

/* ----------------------------- 多维筛选 + 导出 ----------------------------- */
const report = useReportFilter<Device>({
  title: '设备库存',
  source: () => devices.value,
  keyword: (row, kw) =>
    [row.code, row.name, row.brand, row.model, row.ip, row.mac, row.serial, row.location].some((v) =>
      (v ?? '').toLowerCase().includes(kw),
    ),
  predicates: [
    { key: 'status', field: 'status', label: '状态', dict: STATUS_DICT },
    { key: 'brand', field: 'brand', label: '品牌', type: 'text' },
    { key: 'model', field: 'model', label: '型号', type: 'text' },
    { key: 'category', field: 'category', label: '类别', type: 'text' },
    { key: 'system', field: 'system', label: '所属系统', type: 'text' },
    { key: 'projectId', field: 'projectId', label: '所属项目' },
    { key: 'installDate', field: 'installDate', type: 'dateRange', label: '安装日期' },
  ],
})

/** 设备列表按项目筛选：以 pid.value 为准（来自全局 store） */
const displayList = computed(() => {
  if (!pid.value) return report.filtered.value
  return report.filtered.value.filter((d) => d.projectId === pid.value)
})

const installed = computed(() => st.value.byStatus.installed ?? 0)

/* ----------------------------- 型号库存看板（按 品牌+型号 聚合） ----------------------------- */
/** 库存看板基于「项目维度全量设备」，不受列表搜索/状态筛选跳动，数字稳定可靠 */
const invBase = computed(() => (pid.value ? devices.value.filter((d) => d.projectId === pid.value) : devices.value))
const modelInventory = computed(() => aggregateDeviceInventory(invBase.value))
const invTotal = computed(() =>
  modelInventory.value.reduce(
    (a, g) => ({
      total: a.total + g.total,
      onSite: a.onSite + g.onSite,
      remaining: a.remaining + g.remaining,
      fault: a.fault + g.fault,
    }),
    { total: 0, onSite: 0, remaining: 0, fault: 0 },
  ),
)
/** 点击型号卡 → 联动下方列表筛选该型号 */
function focusModel(m: string) {
  report.filterState.model = m
  document.getElementById('device-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

const columns = [
  { key: 'code', label: '编号' },
  { key: 'name', label: '名称' },
  { key: 'brand', label: '品牌' },
  { key: 'model', label: '型号' },
  { key: 'ip', label: 'IP' },
  { key: 'status', label: '状态' },
  { key: 'location', label: '位置' },
  { key: 'project', label: '项目' },
]

const PROJ_OPTS = computed(() => [{ value: '', label: '全部项目' }, ...projOptions()])
const STATUS_OPTS = computed(() => [{ value: '', label: '全部状态' }, ...DEVICE_STATUS.map((s) => ({ value: s.value, label: s.label }))])

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    const [list, s] = await Promise.all([deviceService.list(), deviceService.stats()])
    devices.value = list
    st.value = s
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : '请稍后重试'
  } finally {
    loading.value = false
  }
}
onMounted(load)

/* 从工作台 / 快捷新增跳转过来时直接打开新增设备表单（/devices?new=1） */
useNewIntent({ '1': openNewDev })

/* ----------------------------- 导出 ----------------------------- */
async function doExport() {
  if (!displayList.value.length) {
    toast.warn('当前筛选条件下没有设备数据可导出')
    return
  }
  const filename = await report.exportToExcel(
    (d) => ({
      编号: d.code || '',
      名称: d.name || '',
      品牌: d.brand || '',
      型号: d.model || '',
      类别: d.category || '',
      所属系统: d.system || '',
      状态: STATUS_DICT[d.status] ?? d.status,
      IP: d.ip || '',
      MAC: d.mac || '',
      序列号: d.serial || '',
      安装位置: d.location || '',
      安装日期: d.installDate || '',
      保修截止: d.warrantyUntil || '',
      单价: d.price,
      所属项目: projName(d.projectId),
      备注: d.remark || '',
    }),
    {
      summary: [
        {
          项目: `${displayList.value.length} / ${st.value.total} 台设备`,
          库存价值: displayList.value.reduce((a, d) => a + (d.price ?? 0), 0),
          故障: displayList.value.filter((d) => d.status === 'fault').length,
          已安装: displayList.value.filter((d) => d.status === 'installed').length,
          在库: displayList.value.filter((d) => d.status === 'stock').length,
        },
      ],
      remark: `当前项目 ${pid.value ? projName(pid.value) : '全部'} · 导出人 ${app.settings.operatorName || '系统'}`,
    },
  )
  toast.ok('已导出', filename)
}

/* ----------------------------- 新增 / 编辑 ----------------------------- */
const devOpen = ref(false)
const editing = ref<Partial<Device> | null>(null)
function openNewDev() {
  editing.value = { projectId: pid.value, status: 'stock', installDate: new Date().toISOString().slice(0, 10), category: '前端设备' }
  devOpen.value = true
}
function openEditDev(d: Device) {
  editing.value = { ...d }
  devOpen.value = true
}
const devForm = ref<InstanceType<typeof DeviceForm> | null>(null)

async function saveDev() {
  if (!editing.value) return
  if (!devForm.value?.validate()) {
    toast.warn('请完善必填项')
    return
  }
  const d = editing.value
  if (d.id) {
    await deviceService.update(d.id, d as Partial<Device>)
    toast.ok('已保存', d.name)
  } else {
    await deviceService.create(d as Omit<Device, 'id' | 'createdAt' | 'updatedAt'>)
    toast.ok('已新增设备', d.name)
  }
  devOpen.value = false
  await load()
}
async function removeDev(d: Device) {
  if (!confirm(`确认删除设备「${d.name}」？此操作不可撤销`)) return
  await deviceService.remove(d.id)
  toast.ok('已删除', d.name)
  await load()
}

/* ----------------------------- 详情 ----------------------------- */
const detail = ref<Device | null>(null)
function openDetail(d: Device) {
  detail.value = d
}
function editFromDetail(d: Device) {
  openEditDev(d)
  detail.value = null
}
</script>

<template>
  <div class="page-surface anim-in">
    <PageHeader
      title="设备管理"
      :subtitle="`${devices.length} 台设备 · ${st.fault} 台故障 · 当前筛选 ${displayList.length} 台`">
      <template #actions>
        <GlassButton v-if="canEdit('device')" variant="primary" size="sm" @click="openNewDev">新增设备</GlassButton>
      </template>
    </PageHeader>

    <!-- 概览 -->
    <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <GlassStat label="设备总数" :value="st.total" unit="台" tone="accent" hint="全部登记设备" />
      <GlassStat
        label="设备价值"
        :value="money(st.value)"
        tone="teal"
        :hint="st.unpriced > 0 ? `已填价 ${st.priced} 台，${st.unpriced} 台待补价` : '按单价估算总额'"
      />
      <GlassStat label="故障设备" :value="st.fault" unit="台" tone="risk" hint="需维修处理" />
      <GlassStat label="已安装" :value="installed" unit="台" tone="ok" hint="现场在网运行" />
    </div>

    <p
      v-if="st.unpriced > 0"
      class="mt-2 rounded-[12px] bg-warn/10 px-3 py-2 text-[12px] text-warn"
    >
      有 {{ st.unpriced }} 台设备没填单价（占 {{ Math.round((st.unpriced / Math.max(1, st.total)) * 100) }}%），
      库存价值和项目成本都会偏低。补齐单价后，设备类成本才算录全。
    </p>

    <!-- 型号库存看板 -->
    <GlassCard padding="sm" class="mb-3 mt-3">
      <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <Boxes class="h-4 w-4 text-accent" />
          <h3 class="text-[14px] font-semibold text-ink-1">型号台账（按台）</h3>
          <span class="text-[12px] text-ink-3">按型号聚合 · {{ pid ? projName(pid) : '全部项目' }}</span>
        </div>
        <div class="flex items-center gap-3 text-[12px]">
          <span class="text-ink-3">合计 <b class="t-num text-ink-1">{{ invTotal.total }}</b> 台</span>
          <span class="text-ink-3">已安装 <b class="t-num text-ok">{{ invTotal.onSite }}</b></span>
          <span class="text-ink-3">剩余 <b class="t-num text-accent">{{ invTotal.remaining }}</b></span>
          <span v-if="invTotal.fault" class="text-ink-3">故障 <b class="t-num text-risk">{{ invTotal.fault }}</b></span>
        </div>
      </div>
      <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        <button
          v-for="g in modelInventory"
          :key="g.brand + g.model"
          type="button"
          class="glass rounded-[16px] p-3 text-left transition hover:ring-2 hover:ring-accent/40"
          @click="focusModel(g.model)"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <p class="truncate text-[13px] font-semibold text-ink-1">{{ g.brand }} {{ g.model }}</p>
              <p class="truncate text-[12px] text-ink-3">{{ g.category || '—' }}</p>
            </div>
            <span v-if="g.fault" class="shrink-0 rounded-full bg-risk/15 px-1.5 py-0.5 text-[12px] text-risk">⚠ {{ g.fault }}</span>
          </div>
          <div class="mt-2.5 grid grid-cols-3 gap-1 text-center">
            <div>
              <p class="t-num text-[18px] font-semibold text-ink-1">{{ g.total }}</p>
              <p class="text-[12px] text-ink-3">库存</p>
            </div>
            <div>
              <p class="t-num text-[18px] font-semibold text-ok">{{ g.onSite }}</p>
              <p class="text-[12px] text-ink-3">安装</p>
            </div>
            <div>
              <p class="t-num text-[18px] font-semibold" :class="g.remaining <= 0 ? 'text-ink-2' : 'text-accent'">{{ g.remaining }}</p>
              <p class="text-[12px] text-ink-3">剩余</p>
            </div>
          </div>
          <div class="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-ink-4/30">
            <div class="h-full rounded-full bg-ok" :style="{ width: pct(g.onSite, g.total) + '%' }" />
          </div>
          <p class="mt-1 text-right text-[12px] text-ink-4">{{ pct(g.onSite, g.total) }}% 已安装</p>
        </button>
      </div>
      <p v-if="!modelInventory.length" class="py-6 text-center text-[12px] text-ink-3">当前项目暂无设备台账数据</p>
      <p class="mt-2 text-[12px] text-ink-4">
        这里只是按型号统计的台账条数，不代表仓库结存。真正的库存数量、在项目量、成本结转以
        <RouterLink to="/inventory" class="text-accent underline underline-offset-2">库存中心</RouterLink>
        的余额为准。
      </p>
    </GlassCard>

    <!-- 多维筛选工具条 -->
    <GlassCard padding="sm" class="mb-3 mt-3">
      <div class="flex flex-wrap items-center gap-2.5">
        <div class="min-w-[200px] flex-1">
          <GlassInput
            v-model="report.filterState.keyword"
            size="sm"
            type="search"
            placeholder="按 IP / 序列号 / MAC / 名称 / 品牌搜索"
          >
            <template #icon><Search class="h-4 w-4" /></template>
          </GlassInput>
        </div>
        <GlassSegmented v-model="report.filterState.status" :options="STATUS_OPTS" size="sm" />
        <GlassInput
          v-model="report.filterState.brand"
          size="sm"
          placeholder="品牌"
          class="max-w-[110px]"
        />
        <GlassInput
          v-model="report.filterState.model"
          size="sm"
          placeholder="型号"
          class="max-w-[120px]"
        />
        <GlassInput
          v-model="report.filterState.category"
          size="sm"
          placeholder="类别"
          class="max-w-[120px]"
        />
        <GlassInput
          v-model="pid"
          size="sm"
          :options="PROJ_OPTS"
          class="max-w-[160px]"
        />
      </div>
      <!-- 第二行：日期 + 重置 -->
      <div class="mt-2.5 flex flex-wrap items-center gap-2.5">
        <span class="text-[12px] text-ink-3">安装日期</span>
        <GlassInput
          :model-value="report.getDateRange('installDate')[0]"
          type="date"
          size="sm"
          class="max-w-[150px]"
          @update:model-value="(v) => report.setDateRange('installDate', [String(v ?? ''), report.getDateRange('installDate')[1]])"
        />
        <span class="text-[12px] text-ink-4">至</span>
        <GlassInput
          :model-value="report.getDateRange('installDate')[1]"
          type="date"
          size="sm"
          class="max-w-[150px]"
          @update:model-value="(v) => report.setDateRange('installDate', [report.getDateRange('installDate')[0], String(v ?? '')])"
        />
        <GlassButton size="xs" variant="ghost" @click="report.reset">
          <RotateCcw class="h-3.5 w-3.5" />重置筛选
        </GlassButton>
        <span class="ml-auto text-[12px] text-ink-3">
          共 {{ displayList.length }} / {{ devices.length }} 台
        </span>
      </div>
    </GlassCard>

    <!-- 设备列表 -->
    <div id="device-list">
    <CrudTable
      :error="loadError"
      @retry="load"
      :columns="columns"
      :rows="displayList"
      :loading="loading"
      :row-key="(r) => r.id"
      empty-text="暂无设备"
      @new="openNewDev"
      @row-click="(r: Device) => openDetail(r)"
    >
      <template v-if="canEdit('device')" #actions>
        <GlassButton size="sm" variant="secondary" @click="doExport">
          <Download class="h-3.5 w-3.5" />导出 Excel
        </GlassButton>
      </template>
      <template #row="{ row }">
        <td class="px-4 py-3"><span class="t-num text-ink-2">{{ row.code || '—' }}</span></td>
        <td class="px-4 py-3"><span class="font-medium text-ink-1">{{ row.name }}</span></td>
        <td class="px-4 py-3 text-ink-2">{{ row.brand || '—' }}</td>
        <td class="px-4 py-3 text-ink-2">{{ row.model || '—' }}</td>
        <td class="t-num px-4 py-3 text-ink-2">{{ row.ip || '—' }}</td>
        <td class="px-4 py-3"><GlassBadge :label="statusLabel(row.status)" :tone="statusTone(row.status)" size="xs" /></td>
        <td class="px-4 py-3 text-ink-3">{{ row.location || '—' }}</td>
        <td class="px-4 py-3 text-ink-2">{{ projName(row.projectId) }}</td>
      </template>
      <template #card="{ row }">
        <div class="glass rounded-[18px] p-3.5" @click="openDetail(row)">
          <div class="flex items-center justify-between gap-2">
            <span class="truncate text-[14px] font-medium text-ink-1">{{ row.name }}</span>
            <GlassBadge :label="statusLabel(row.status)" :tone="statusTone(row.status)" size="xs" />
          </div>
          <div class="mt-1.5 flex items-center justify-between text-[12px] text-ink-3">
            <span>{{ row.brand }} {{ row.model }}</span>
            <span class="t-num">{{ row.ip || '—' }}</span>
          </div>
          <div class="mt-2.5 flex items-center justify-between text-[12px] text-ink-4">
            <span>{{ projName(row.projectId) }}</span>
            <button
              v-if="canEdit('device')"
              type="button"
              class="focus-ring grid h-9 w-9 place-items-center rounded-full text-ink-3 transition-colors hover:bg-risk/12 hover:text-risk"
              @click.stop="removeDev(row)"
            >
              <Trash2 class="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </template>
    </CrudTable>
    </div>

    <!-- 新增 / 编辑设备 -->
    <GlassSheet :open="devOpen" :title="editing?.id ? '编辑设备' : '新增设备'" subtitle="填写设备基础信息与安装参数" @close="devOpen = false">
      <DeviceForm ref="devForm" v-model="editing" :project-id="pid" />
      <template #footer>
        <GlassButton variant="ghost" @click="devOpen = false">取消</GlassButton>
        <GlassButton variant="primary" @click="saveDev">保存</GlassButton>
      </template>
    </GlassSheet>

    <!-- 设备详情 -->
    <GlassModal :open="!!detail" title="设备详情" :width="'560px'" @close="detail = null">
      <div v-if="detail" class="space-y-2.5 text-[13px]">
        <div class="flex items-center gap-3">
          <span
            class="grid h-11 w-11 shrink-0 place-items-center rounded-[14px]"
            :style="{ background: (colorOf(DEVICE_STATUS, detail.status) ?? '#8E8E93') + '1F', color: colorOf(DEVICE_STATUS, detail.status) }"
          >
            <Monitor class="h-5 w-5" :stroke-width="1.9" />
          </span>
          <div>
            <p class="text-[15px] font-semibold text-ink-1">{{ detail.name }}</p>
            <p class="t-num text-[12px] text-ink-3">{{ detail.code }}</p>
          </div>
          <GlassBadge :label="statusLabel(detail.status)" :tone="statusTone(detail.status)" class="ml-auto" />
        </div>
        <dl class="hairline-t mt-3 space-y-2.5 pt-3">
          <div class="flex justify-between gap-3"><dt class="text-ink-3">品牌 / 型号</dt><dd class="text-ink-1">{{ detail.brand }} {{ detail.model }}</dd></div>
          <div class="flex justify-between gap-3"><dt class="text-ink-3">IP 地址</dt><dd class="t-num text-ink-1">{{ detail.ip || '—' }}</dd></div>
          <div class="flex justify-between gap-3"><dt class="text-ink-3">MAC 地址</dt><dd class="t-num text-ink-1">{{ detail.mac || '—' }}</dd></div>
          <div class="flex justify-between gap-3"><dt class="text-ink-3">序列号</dt><dd class="t-num text-ink-1">{{ detail.serial || '—' }}</dd></div>
          <div class="flex justify-between gap-3"><dt class="text-ink-3">所属项目</dt><dd class="text-ink-1">{{ projName(detail.projectId) }}</dd></div>
          <div class="flex justify-between gap-3"><dt class="text-ink-3">安装位置</dt><dd class="text-ink-1">{{ detail.location || '—' }}</dd></div>
          <div class="flex justify-between gap-3"><dt class="text-ink-3">安装日期</dt><dd class="t-num text-ink-1">{{ fmtDate(detail.installDate) }}</dd></div>
          <div class="flex justify-between gap-3"><dt class="text-ink-3">保修截止</dt><dd class="t-num text-ink-1">{{ fmtDate(detail.warrantyUntil) }}</dd></div>
          <div class="flex justify-between gap-3"><dt class="text-ink-3">单价</dt><dd class="t-num text-ink-1">
            <template v-if="detail.price > 0">{{ money(detail.price) }}</template>
            <span v-else class="rounded-full bg-warn/15 px-2 py-0.5 text-[12px] text-warn">待补价</span>
          </dd></div>
          <div v-if="detail.remark" class="flex justify-between gap-3"><dt class="text-ink-3">备注</dt><dd class="text-ink-1">{{ detail.remark }}</dd></div>
        </dl>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="detail = null">关闭</GlassButton>
        <GlassButton v-if="detail && canEdit('device')" variant="secondary" @click="editFromDetail(detail)">
          <Pencil class="h-3.5 w-3.5" />编辑
        </GlassButton>
      </template>
    </GlassModal>
  </div>
</template>