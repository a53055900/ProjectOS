<script setup lang="ts">
/**
 * 运维中心 · IP 地址台账
 * 能力来自「运维杂记」：IP 台账 / VLAN 归口 / 状态（空闲·占用·预留·冲突·停用）/
 * 批量导入 / 网段使用率 / 一键复制。与项目、密码库、图纸算量同处「运维中心」。
 */
import { computed, onMounted, ref } from 'vue'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassStat from '@/components/glass/GlassStat.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import { useAppStore } from '@/stores/app'
import { useSettingsStore } from '@/stores/settings'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { ipRecordService } from '@/services/opsService'
import { parseIpv4, subnetInfo } from '@/utils/subnet'
import { TODAY } from '@/utils'
import type { IpStatus, OpsIpRecord } from '@/models'
import { Copy, Download, Pencil, Plus, Search, Trash2, Upload } from '@lucide/vue'
import { cmpText } from '@/utils/sort'
import { confirmAction } from '@/composables/useConfirm'

const app = useAppStore()
const settings = useSettingsStore()
const { projOptions, projName } = useLookups()
const toast = useToast()

const pid = computed<string>({
  get: () => app.settings.currentProjectId,
  set: (v) => void app.setCurrentProject(v),
})

const PROJECT_OPTS = computed(() => [{ value: '', label: '全部项目' }, ...projOptions()])

const STATUS_META: Array<{ value: IpStatus; label: string; tone: 'ok' | 'warn' | 'risk' | 'idle' | 'accent' }> = [
  { value: 'used', label: '已占用', tone: 'ok' },
  { value: 'free', label: '空闲', tone: 'idle' },
  { value: 'reserved', label: '预留', tone: 'warn' },
  { value: 'conflict', label: '冲突', tone: 'risk' },
  { value: 'offline', label: '停用', tone: 'idle' },
]

const rows = ref<OpsIpRecord[]>([])
const loading = ref(false)
const keyword = ref('')
const statusFilter = ref<string>('')
const vlanFilter = ref('')
const typeFilter = ref('')

async function load() {
  loading.value = true
  try {
    rows.value = await ipRecordService.list()
  } catch (e) {
    toast.warn('IP 台账加载失败', e instanceof Error ? e.message : '')
  } finally {
    loading.value = false
  }
}
onMounted(load)

const projectRows = computed(() => (pid.value ? rows.value.filter((r) => r.projectId === pid.value) : rows.value))
const stats = computed(() => ipRecordService.stats(projectRows.value))
const dupSet = computed(() => ipRecordService.duplicates(projectRows.value))
const subnets = computed(() => ipRecordService.bySubnet(projectRows.value))

const vlanOptions = computed(() => {
  const set = [...new Set(projectRows.value.map((r) => r.vlan).filter(Boolean))].sort(cmpText) as string[]
  return [{ value: '', label: '全部 VLAN' }, ...set.map((v) => ({ value: v, label: `VLAN ${v}` }))]
})
/** 预设类型：常见弱电设备，够用但不是全部——现场还有什么就自己加 */
const PRESET_DEVICE_TYPES = ['网络摄像机', '交换机', '门禁', 'NVR', '无线AP', '服务器', '其他']

const deviceTypeOptions = computed(() => {
  const custom = settings.settings.opsDeviceTypes ?? []
  const used = projectRows.value.map((r) => r.deviceType).filter(Boolean) as string[]
  const all = [...new Set([...PRESET_DEVICE_TYPES, ...custom, ...used])]
  return all.map((v) => ({ value: v, label: v }))
})

const typeOptions = computed(() => [{ value: '', label: '全部类型' }, ...deviceTypeOptions.value])

function ipNum(ip: string) {
  return ip.split('.').reduce((acc, n) => acc * 256 + (Number(n) || 0), 0)
}

const filtered = computed(() => {
  const k = keyword.value.trim().toLowerCase()
  return projectRows.value
    .filter((r) => {
      const okS = !statusFilter.value || r.status === statusFilter.value
      const okV = !vlanFilter.value || r.vlan === vlanFilter.value
      const okT = !typeFilter.value || r.deviceType === typeFilter.value
      const okK =
        !k ||
        [r.ip, r.deviceName, r.assetNo, r.owner, r.mac, r.switchName, r.switchPort, r.remark, r.subnet].some((v) =>
          (v ?? '').toLowerCase().includes(k),
        )
      return okS && okV && okT && okK
    })
    .sort((a, b) => ipNum(a.ip) - ipNum(b.ip))
})

function statusMeta(s: IpStatus) {
  return STATUS_META.find((m) => m.value === s) ?? STATUS_META[1]!
}

async function copyText(text: string, label = 'IP') {
  try {
    await navigator.clipboard.writeText(text)
    toast.ok(`已复制${label}`, text)
  } catch {
    toast.warn('复制失败，请手动选中')
  }
}

/* ------------------------------ 自定义设备类型 ------------------------------ */
const typeAdding = ref(false)
const newTypeName = ref('')

function startAddType() {
  newTypeName.value = ''
  typeAdding.value = true
}

/** 保存新类型并直接选进当前表单；重名（含预设）不重复写入，只做选中 */
async function saveNewType() {
  const name = newTypeName.value.trim().replace(/\s+/g, ' ')
  if (!name) return toast.warn('类型名称不能为空')
  const exist = deviceTypeOptions.value.find((o) => o.value.toLowerCase() === name.toLowerCase())
  const added = await settings.addDeviceType(name)
  form.value = { ...form.value, deviceType: exist?.value ?? name }
  typeAdding.value = false
  if (added) toast.ok('设备类型已添加', `以后登记 IP 都能直接选「${name}」`)
  else toast.ok('这个类型已经有了', `已为你选中「${exist?.value ?? name}」`)
}

/* ------------------------------ 新增 / 编辑 ------------------------------ */
const open = ref(false)
const form = ref<Partial<OpsIpRecord>>({})

function openNew() {
  if (!pid.value) {
    toast.warn('请先在右上角选择项目', 'IP 台账按项目归属，选一个项目再登记')
    return
  }
  form.value = {
    projectId: pid.value,
    status: 'used',
    ip: '',
    deviceName: '',
    deviceType: '其他',
    subnet: '',
    applyDate: TODAY(),
  }
  open.value = true
}
function openEdit(r: OpsIpRecord) {
  form.value = { ...r }
  open.value = true
}

const formError = ref('')
function validate(): boolean {
  const f = form.value
  formError.value = ''
  if (!f.ip || !parseIpv4(f.ip)) {
    formError.value = 'IP 地址格式不正确（例：192.168.10.21）'
    return false
  }
  if (!f.deviceName?.trim()) {
    formError.value = '请填写设备名称'
    return false
  }
  const clash = projectRows.value.find((r) => r.ip === f.ip && r.id !== f.id)
  if (clash) {
    formError.value = `该 IP 已被「${clash.deviceName}」占用，同一项目内不允许重复`
    return false
  }
  return true
}

/** 输入 IP 后自动带出网段（/24）与同网段已有 VLAN，减少手填 */
function onIpBlur() {
  const f = form.value
  if (!f.ip || !parseIpv4(f.ip)) return
  if (!f.subnet) f.subnet = `${f.ip.split('.').slice(0, 3).join('.')}.0/24`
  if (!f.vlan) {
    const same = projectRows.value.find((r) => r.vlan && r.subnet === f.subnet)
    if (same?.vlan) f.vlan = same.vlan
  }
}

const saving = ref(false)
async function save() {
  if (saving.value) return
  if (!validate()) return
  const f = form.value
  const payload = { ...f } as OpsIpRecord
  saving.value = true
  try {
    if (payload.id) {
      const { id, createdAt, updatedAt, ...rest } = payload
      await ipRecordService.update(id, rest)
      toast.ok('已保存', payload.ip)
    } else {
      // 按项目 + IP 幂等：连点两次也只会有一条记录
      await ipRecordService.upsertByIp({ ...payload, projectId: pid.value, ip: payload.ip ?? '' })
      toast.ok('已登记', payload.ip)
    }
    open.value = false
    await load()
  } catch (e) {
    toast.warn('保存失败', e instanceof Error ? e.message : '请稍后重试')
  } finally {
    saving.value = false
  }
}

async function remove(r: OpsIpRecord) {
  if (!(await confirmAction({
    title: '删除 IP 记录',
    message: `${r.ip}（${r.deviceName}）会从台账移除，不可撤销。`,
    tone: 'danger',
  }))) return
  await ipRecordService.remove(r.id)
  toast.ok('已删除', r.ip)
  await load()
}

/* ------------------------------ 批量导入 ------------------------------ */
const importOpen = ref(false)
const importText = ref('')
const importPreview = ref<Partial<OpsIpRecord>[]>([])

const TEMPLATE_CSV = 'IP,设备名称,设备类型,VLAN,网段,责任人,状态(used/free/reserved),交换机,端口,备注\n192.168.10.21,一层大厅球机,网络摄像机,10,192.168.10.0/24,张工,used,核心交换机,Gi1/0/21,示例行\n'

function downloadTemplate() {
  const blob = new Blob(['\ufeff' + TEMPLATE_CSV], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = 'IP台账导入模板.csv'
  a.click()
  URL.revokeObjectURL(a.href)
}

function parseImport(text: string) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  if (!lines.length) return []
  const out: Partial<OpsIpRecord>[] = []
  const start = /^ip\b/i.test(lines[0]!) ? 1 : 0
  for (let i = start; i < lines.length; i += 1) {
    const cols = lines[i]!.split(/[,\t;]/).map((c) => c.trim())
    const [ip, deviceName, deviceType, vlan, subnet, owner, status, switchName, switchPort, remark] = cols
    if (!ip) continue
    out.push({
      ip,
      deviceName: deviceName || '',
      deviceType: deviceType || '其他',
      vlan: vlan || '',
      subnet: subnet || '',
      owner: owner || '',
      status: (['free', 'used', 'reserved', 'conflict', 'offline'].includes(status ?? '') ? status : 'used') as IpStatus,
      switchName: switchName || '',
      switchPort: switchPort || '',
      remark: remark || '',
    })
  }
  return out
}

function onImportText() {
  importPreview.value = parseImport(importText.value)
}

async function onImportFile(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (!file) return
  const text = await file.text()
  importText.value = text
  onImportText()
}

async function runImport() {
  if (!pid.value) {
    toast.warn('请先选择项目')
    return
  }
  if (!importPreview.value.length) {
    toast.warn('没有可导入的数据', '先粘贴内容或选择 CSV 文件')
    return
  }
  const res = await ipRecordService.importRows(pid.value, importPreview.value)
  toast.ok(`导入完成：新增 ${res.created}，更新 ${res.updated}`, res.errors.length ? res.errors[0] : '同 IP 自动更新，不产生重复')
  importOpen.value = false
  importText.value = ''
  importPreview.value = []
  await load()
}

/* ------------------------------ 导出 ------------------------------ */
function exportCsv() {
  const head = ['IP', '设备名称', '设备类型', 'VLAN', '网段', '状态', '责任人', '资产编号', 'MAC', '交换机', '端口', '备注']
  const lines = filtered.value.map((r) =>
    [r.ip, r.deviceName, r.deviceType, r.vlan, r.subnet, statusMeta(r.status).label, r.owner, r.assetNo, r.mac, r.switchName, r.switchPort, r.remark]
      .map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`)
      .join(','),
  )
  const blob = new Blob(['\ufeff' + [head.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `IP台账-${pid.value ? projName(pid.value) : '全部'}-${TODAY()}.csv`
  a.click()
  URL.revokeObjectURL(a.href)
  toast.ok('已导出 CSV')
}

const subnetUsage = computed(() =>
  subnets.value.map((s) => ({ ...s, info: subnetInfo(s.subnet.includes('/') ? s.subnet : `${s.subnet}/24`) })),
)
</script>

<template>
  <div class="page-surface anim-in">
    <PageHeader title="IP 地址台账" subtitle="网段 / VLAN / 状态一表管住，导入导出与冲突一眼可见">
      <template #actions>
        <GlassButton size="sm" variant="secondary" @click="importOpen = true">
          <Upload class="h-4 w-4" />批量导入
        </GlassButton>
        <GlassButton size="sm" variant="secondary" @click="exportCsv">
          <Download class="h-4 w-4" />导出
        </GlassButton>
        <GlassButton size="sm" variant="primary" @click="openNew">
          <Plus class="h-4 w-4" :stroke-width="2.4" />登记 IP
        </GlassButton>
      </template>
    </PageHeader>

    <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <GlassStat label="地址总数" :value="stats.total" unit="条" tone="accent" hint="当前筛选项目" />
      <GlassStat label="已占用" :value="stats.used" unit="条" tone="ok" :hint="`VLAN ${stats.vlans} 个`" />
      <GlassStat label="空闲 / 预留" :value="`${stats.free} / ${stats.reserved}`" unit="条" tone="warn" hint="可直接分配" />
      <GlassStat label="使用率" :value="stats.usage" unit="%" :tone="stats.usage > 85 ? 'risk' : 'teal'" hint="超过 85% 建议扩网段" />
    </div>

    <GlassCard v-if="dupSet.size" padding="sm" class="mt-3 border-risk/40">
      <p class="text-[12px] text-risk">
        检测到 {{ dupSet.size }} 个重复 IP：{{ [...dupSet].slice(0, 6).join('、') }}{{ dupSet.size > 6 ? ' 等' : '' }}
        —— 同一项目内 IP 不可重复，请及时合并或改状态为「冲突」。
      </p>
    </GlassCard>

    <GlassCard padding="sm" class="mb-3 mt-3">
      <GlassInput v-model="keyword" type="search" size="sm" placeholder="搜索 IP / 设备 / 责任人 / MAC / 交换机端口" class="w-full sm:max-w-[360px]">
        <template #icon><Search class="h-4 w-4" /></template>
      </GlassInput>
      <div class="mt-2 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center sm:gap-2.5">
        <GlassInput v-model="pid" :options="PROJECT_OPTS" size="sm" class="col-span-2 w-full sm:col-span-1 sm:max-w-[220px]" />
        <GlassInput v-model="vlanFilter" :options="vlanOptions" size="sm" />
        <GlassInput v-model="typeFilter" :options="typeOptions" size="sm" />
        <div class="col-span-2 sm:hidden">
          <GlassInput v-model="statusFilter" :options="[{ value: '', label: '全部状态' }, ...STATUS_META.map((s) => ({ value: s.value, label: s.label }))]" size="sm" />
        </div>
        <div class="col-span-2 hidden sm:block">
          <GlassSegmented
            v-model="statusFilter"
            :options="[{ value: '', label: '全部' }, ...STATUS_META.map((s) => ({ value: s.value, label: s.label }))]"
            size="sm"
          />
        </div>
      </div>
    </GlassCard>

    <div class="grid gap-3 lg:grid-cols-[1fr_300px]">
      <div class="min-w-0">
        <GlassEmpty v-if="!loading && !filtered.length" text="还没有 IP 记录" hint="点右上角「登记 IP」，或用「批量导入」一次贴入整段网段" />
        <div v-else class="space-y-2">
          <div v-for="r in filtered" :key="r.id" class="glass glass-hover rounded-[16px] px-3.5 py-3">
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-2">
                  <button type="button" class="focus-ring t-num text-[15px] font-semibold text-ink-1 hover:text-accent" @click="copyText(r.ip)">
                    {{ r.ip }}
                  </button>
                  <GlassBadge :label="statusMeta(r.status).label" :tone="statusMeta(r.status).tone" size="xs" dot />
                  <GlassBadge v-if="r.vlan" :label="`VLAN ${r.vlan}`" tone="violet" size="xs" />
                  <span v-if="dupSet.has(r.ip)" class="text-[12px] text-risk">重复</span>
                </div>
                <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-4">
                  <span class="text-ink-2">{{ r.deviceName || '未命名设备' }}</span>
                  <span v-if="r.deviceType">{{ r.deviceType }}</span>
                  <span v-if="r.owner">责任人 {{ r.owner }}</span>
                  <span v-if="r.subnet" class="t-num">{{ r.subnet }}</span>
                  <span v-if="r.switchName" class="t-num">{{ r.switchName }}{{ r.switchPort ? ` · ${r.switchPort}` : '' }}</span>
                  <span v-if="pid === ''" class="text-ink-3">{{ projName(r.projectId) }}</span>
                </div>
                <p v-if="r.remark" class="mt-1 line-clamp-1 text-[12px] text-ink-3">{{ r.remark }}</p>
              </div>
              <div class="flex shrink-0 items-center gap-1">
                <GlassButton size="xs" variant="ghost" @click="copyText(r.ip)">
                  <Copy class="h-3.5 w-3.5" />复制
                </GlassButton>
                <GlassButton size="xs" variant="ghost" icon-only @click="openEdit(r)">
                  <template #icon><Pencil class="h-3.5 w-3.5" /></template>
                </GlassButton>
                <button type="button" class="focus-ring grid h-8 w-8 place-items-center rounded-full text-ink-3 hover:bg-risk/12 hover:text-risk" title="删除" @click="remove(r)">
                  <Trash2 class="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <aside class="space-y-3">
        <GlassCard padding="sm">
          <h3 class="mb-2 text-[13px] font-medium text-ink-1">网段使用率</h3>
          <GlassEmpty v-if="!subnetUsage.length" compact text="暂无网段" />
          <div v-for="s in subnetUsage" :key="s.subnet" class="mb-2.5 last:mb-0">
            <div class="flex items-center justify-between text-[12px]">
              <span class="t-num text-ink-2">{{ s.subnet }}</span>
              <span class="t-num text-ink-3">{{ s.used }}<template v-if="s.info">/{{ s.info.hostCount }}</template></span>
            </div>
            <div class="mt-1 h-1.5 overflow-hidden rounded-full bg-white/8">
              <div class="h-full rounded-full bg-accent transition-[width] duration-500" :style="{ width: `${Math.min(100, s.usage)}%` }" />
            </div>
            <div class="mt-0.5 flex justify-between text-[11px] text-ink-4">
              <span v-if="s.info">可用 {{ s.info.firstHost }} ~ {{ s.info.lastHost }}</span>
              <span v-else>未登记网段</span>
              <span class="t-num">{{ s.usage }}%</span>
            </div>
          </div>
        </GlassCard>

        <GlassCard padding="sm">
          <h3 class="mb-2 text-[13px] font-medium text-ink-1">登记提示</h3>
          <ul class="space-y-1.5 text-[12px] leading-relaxed text-ink-3">
            <li>· 同一项目内 IP 唯一，重复会被拒绝。</li>
            <li>· 端口位置写成「核心交换机 Gi1/0/21」方便现场跳线。</li>
            <li>· 批量导入模板只有 10 列，第 1 行是表头，可直接从 Excel 复制粘贴。</li>
            <li v-if="!pid">· 当前是「全部项目」视图，登记 IP 前请先选项目。</li>
          </ul>
        </GlassCard>
      </aside>
    </div>

    <GlassSheet :open="open" :title="form.id ? '编辑 IP' : '登记 IP'" subtitle="一个地址一条记录，状态变更留痕" @close="open = false">
      <div class="grid gap-3 sm:grid-cols-2">
        <GlassInput v-model="form.ip" label="IP 地址" placeholder="192.168.10.21" @blur="onIpBlur" />
        <GlassInput v-model="form.deviceName" label="设备名称" placeholder="一层大厅球机" />
        <div>
          <GlassInput v-model="form.deviceType" label="设备类型" :options="deviceTypeOptions" />
          <div v-if="typeAdding" class="mt-1.5 flex items-center gap-1.5">
            <input
              v-model="newTypeName"
              class="focus-ring h-8 min-w-0 flex-1 rounded-[12px] border border-glass-line bg-nv-2 px-2.5 text-[12px] text-ink-1 placeholder:text-ink-4"
              placeholder="新类型名称"
              @keyup.enter="saveNewType"
            />
            <GlassButton size="xs" variant="primary" @click="saveNewType">添加</GlassButton>
            <GlassButton size="xs" variant="ghost" @click="typeAdding = false">取消</GlassButton>
          </div>
          <button
            v-else
            type="button"
            class="focus-ring mt-1 inline-flex items-center gap-1 text-[12px] text-accent hover:underline"
            @click="startAddType"
          >
            <Plus class="h-3.5 w-3.5" />没有想要的类型？新建一个
          </button>
        </div>
        <GlassInput v-model="form.status" label="状态" :options="STATUS_META.map((s) => ({ value: s.value, label: s.label }))" />
        <GlassInput v-model="form.vlan" label="VLAN" placeholder="10" />
        <GlassInput v-model="form.subnet" label="网段" placeholder="192.168.10.0/24" />
        <GlassInput v-model="form.owner" label="责任人" placeholder="张工" />
        <GlassInput v-model="form.assetNo" label="资产编号" placeholder="ZC-2026-0142" />
        <GlassInput v-model="form.mac" label="MAC 地址" placeholder="AA:BB:CC:DD:EE:FF" />
        <GlassInput v-model="form.applyDate" type="date" label="登记日期" />
        <GlassInput v-model="form.switchName" label="上联交换机" placeholder="核心交换机" />
        <GlassInput v-model="form.switchPort" label="交换机端口" placeholder="Gi1/0/21" />
        <GlassInput v-model="form.remark" label="备注" type="textarea" :rows="2" class="sm:col-span-2" placeholder="用途 / 变更记录" />
      </div>
      <p v-if="formError" class="mt-2 text-[12px] text-risk">{{ formError }}</p>
      <p v-if="form.subnet" class="mt-2 text-[12px] text-ink-4">
        网段容量：{{ subnetInfo(form.subnet)?.hostCount ?? 0 }} 个可用地址 · 掩码 {{ subnetInfo(form.subnet)?.mask ?? '—' }}
      </p>
      <template #footer>
        <GlassButton variant="ghost" @click="open = false">取消</GlassButton>
        <GlassButton variant="primary" :disabled="saving" @click="save">{{ saving ? '保存中…' : '保存' }}</GlassButton>
      </template>
    </GlassSheet>

    <GlassSheet :open="importOpen" title="批量导入 IP" subtitle="从 Excel 复制粘贴，或上传 CSV；同 IP 自动更新" size="full" @close="importOpen = false">
      <div class="space-y-3">
        <div class="flex flex-wrap items-center gap-2">
          <GlassButton size="xs" variant="secondary" @click="downloadTemplate"><Download class="h-3.5 w-3.5" />下载模板</GlassButton>
          <label class="focus-ring inline-flex cursor-pointer items-center gap-1 rounded-full bg-white/8 px-3 py-1.5 text-[12px] text-ink-2 hover:bg-white/12">
            <Upload class="h-3.5 w-3.5" />选择 CSV
            <input type="file" accept=".csv,.txt" class="hidden" @change="onImportFile" />
          </label>
          <span class="text-[12px] text-ink-4">列顺序：IP,设备名称,设备类型,VLAN,网段,责任人,状态,交换机,端口,备注</span>
        </div>
        <textarea
          v-model="importText"
          rows="7"
          class="w-full rounded-2xl border border-glass-line bg-bg-raise p-3 text-[12px] text-ink-1 outline-none focus:border-accent/60"
          placeholder="192.168.10.21,一层大厅球机,网络摄像机,10,192.168.10.0/24,张工,used,核心交换机,Gi1/0/21"
          @input="onImportText"
          @paste="onImportText"
        />
        <div class="flex items-center justify-between">
          <span class="text-[12px] text-ink-3">已识别 <strong class="text-ink-1">{{ importPreview.length }}</strong> 行</span>
          <GlassButton size="xs" variant="ghost" @click="onImportText">重新解析</GlassButton>
        </div>
        <div v-if="importPreview.length" class="max-h-[220px] overflow-auto rounded-xl border border-glass-line">
          <table class="w-full text-[12px]">
            <thead class="bg-white/5 text-ink-3">
              <tr><th class="px-2 py-1.5 text-left">IP</th><th class="px-2 py-1.5 text-left">设备</th><th class="px-2 py-1.5 text-left">VLAN</th><th class="px-2 py-1.5 text-left">状态</th></tr>
            </thead>
            <tbody>
              <tr v-for="(r, i) in importPreview.slice(0, 20)" :key="i" class="hairline-t">
                <td class="t-num px-2 py-1.5 text-ink-1">{{ r.ip }}</td>
                <td class="px-2 py-1.5 text-ink-2">{{ r.deviceName || '—' }}</td>
                <td class="px-2 py-1.5 text-ink-2">{{ r.vlan || '—' }}</td>
                <td class="px-2 py-1.5 text-ink-2">{{ r.status }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="importPreview.length > 20" class="text-[12px] text-ink-4">仅预览前 20 行，导入时会全部处理。</p>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="importOpen = false">取消</GlassButton>
        <GlassButton variant="primary" :disabled="!importPreview.length" @click="runImport">导入 {{ importPreview.length }} 条</GlassButton>
      </template>
    </GlassSheet>
  </div>
</template>