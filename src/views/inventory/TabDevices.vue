<script setup lang="ts">
/**
 * 设备台账：按台管理的实物档案（序列号级）。
 *
 * 与「物料档案」的区别：物料是"型号/品类"，设备是"具体那一台"。
 * 台账条数应与按台物料的结存一致，页头直接给差异提示并支持一键补建。
 */
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import { db } from '@/database'
import { deviceService } from '@/services/deviceService'
import { inventoryService } from '@/services/inventoryService'
import { useAppStore } from '@/stores/app'
import { useToast } from '@/composables/useToast'
import { money } from '@/utils'
import { cmpText } from '@/utils/sort'
import type { Device, DeviceStatus, Material } from '@/models'
import { confirmAction } from '@/composables/useConfirm'

const app = useAppStore()
const toast = useToast()
const route = useRoute()
const router = useRouter()

const devices = ref<Device[]>([])
const materials = ref<Material[]>([])
const keyword = ref('')
const projectFilter = ref('')
const statusFilter = ref('')
const diff = ref<Array<{ materialId: string; name: string; ledger: number; balance: number; diff: number }>>([])

/** 台账侧关心的状态（ordered/arrived/configured 属于采购与调试阶段，合并展示为「待安装」） */
const STATUS: Array<{ value: DeviceStatus; label: string }> = [
  { value: 'stock', label: '在库' },
  { value: 'ordered', label: '已下单' },
  { value: 'arrived', label: '已到货' },
  { value: 'configured', label: '已配置' },
  { value: 'installed', label: '已安装' },
  { value: 'debugging', label: '调试中' },
  { value: 'accepted', label: '已验收' },
  { value: 'fault', label: '故障' },
  { value: 'scrapped', label: '已报废' },
]
const legacyLabels: Record<string,string> = {online:'在线（旧状态）',repair:'维修中（旧状态）'}
const statusLabel = (s: string) => STATUS.find((x) => x.value === s)?.label ?? legacyLabels[s] ?? '待核对'
const missingOnly = ref(false)
const missingSN = computed(() => devices.value.filter(d=>!d.serial?.trim()).length)

const page = ref({
  open: false,
  id: '',
  code: '',
  name: '',
  materialId: '',
  serial: '',
  brand: '',
  model: '',
  category: '监控设备',
  ip: '',
  location: '',
  price: '' as number | string,
  status: 'stock' as DeviceStatus,
  remark: '',
})

const projectName = (id?: string) => app.projects.find((p) => p.id === id)?.name ?? ''

const filtered = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  return devices.value.filter((d) => {
    if (projectFilter.value && d.projectId !== projectFilter.value) return false
    if (missingOnly.value && d.serial?.trim()) return false
    if (statusFilter.value && d.status !== statusFilter.value) return false
    if (!kw) return true
    return [d.code, d.name, d.serial, d.ip, d.location].filter(Boolean).some((v) => String(v).toLowerCase().includes(kw))
  })
})

async function load() {
  devices.value = (await db.devices.toArray()).sort((a, b) => cmpText(a.code, b.code))
  materials.value = (await db.materials.toArray()).sort((a, b) => cmpText(a.name, b.name))
  diff.value = await inventoryService.deviceDiff()
}

onMounted(async () => {
  await load()
  // 旧的「新增设备」快捷入口会跳到 ?new=1，这里补上自动打开表单
  if (route.query.new === '1') {
    openForm()
    const q = { ...route.query }
    delete q.new
    void router.replace({ path: route.path, query: q })
  }
})

function openForm(d?: Device) {
  page.value = {
    open: true,
    id: d?.id ?? '',
    code: d?.code ?? '',
    name: d?.name ?? '',
    materialId: d?.materialId ?? '',
    serial: d?.serial ?? '',
    brand: d?.brand ?? '',
    model: d?.model ?? '',
    category: d?.category ?? '监控设备',
    ip: d?.ip ?? '',
    location: d?.location ?? '',
    price: d?.price ?? '',
    status: d?.status ?? 'stock',
    remark: d?.remark ?? '',
  }
}

async function save() {
  if (!page.value.name.trim()) {
    toast.warn('设备名称必填')
    return
  }
  const sn = page.value.serial.trim()
  if (['installed','accepted'].includes(page.value.status) && !sn) return toast.warn('安装或验收前，请先核对并填写厂家序列号')
  if (sn && devices.value.some(d=>d.id!==page.value.id && d.serial?.trim().toUpperCase()===sn.toUpperCase())) return toast.warn('此序列号已有设备登记，请核对厂家 SN')
  if (page.value.code.trim() && devices.value.some(d=>d.id!==page.value.id && d.code===page.value.code.trim())) return toast.warn('设备编码已存在')
  const data = {
    code: page.value.code.trim() || `DEV-${Date.now()}`,
    name: page.value.name.trim(),
    materialId: page.value.materialId || undefined,
    serial: sn || undefined,
    brand: page.value.brand,
    model: page.value.model,
    category: page.value.category,
    ip: page.value.ip || undefined,
    location: page.value.location || undefined,
    price: Number(page.value.price) || 0,
    status: page.value.status,
    remark: page.value.remark || undefined,
  }
  if (page.value.id) {
    await deviceService.update(page.value.id, data)
    toast.ok('已保存', data.name)
  } else {
    await deviceService.create(data)
    toast.ok('已登记设备', data.name)
  }
  page.value.open = false
  await load()
}

async function setStatus(d: Device, status: DeviceStatus) {
  if (status === 'accepted' && !d.serial?.trim()) { toast.warn('请先填写厂家序列号再验收'); openForm(d); return }
  if (status === 'scrapped' && !(await confirmAction({
    title: '标记为报废',
    message: `设备 ${d.code} 报废后会退出在用台账，请同步核对库存报废单。`,
    tone: 'danger',
  }))) return
  await deviceService.update(d.id, { status })
  toast.ok(`已标记为「${statusLabel(status)}」`, d.code)
  await load()
}

async function backfill() {
  const r = await inventoryService.backfillDevices()
  const created = r.reduce((a, x) => a + x.created, 0)
  toast.ok(created ? `补建 ${created} 条台账` : '台账已对平，无需补建')
  await load()
}

const toneOf = (s: string) => (s === 'scrapped' ? 'risk' : s === 'stock' ? 'accent' : s === 'fault' ? 'warn' : 'ok')
</script>

<template>
  <div class="space-y-3">
    <GlassCard padding="lg">
      <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p class="text-[12px] text-ink-4">台账共 {{ devices.length }} 条；按台物料（单位 台/套）的台账条数应与结存一致</p>
        <div class="flex gap-2">
          <GlassButton size="sm" variant="ghost" @click="backfill()">补建台账</GlassButton>
          <GlassButton size="sm" variant="primary" @click="openForm()">+ 登记设备</GlassButton>
        </div>
      </div>

      <button v-if="missingSN || missingOnly" type="button" class="mb-2 min-h-11 rounded-xl bg-warn/10 px-3 text-sm text-ink-1" :aria-pressed="missingOnly" @click="missingOnly=!missingOnly">{{missingSN}} 台缺厂家 SN · {{missingOnly ? '查看全部' : '只看待补录'}}</button>
      <div v-if="diff.length" class="mb-2 rounded-[14px] bg-warn/10 px-3 py-2 text-[12px] text-warn">
        有 {{ diff.length }} 种物料台账与结存不一致：
        {{ diff.map((d) => `${d.name}（台账 ${d.ledger} / 结存 ${d.balance}）`).join('、') }}
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <div class="min-w-[180px] flex-1">
          <GlassInput v-model="keyword" type="search" size="sm" placeholder="搜索编码 / 名称 / 序列号 / IP" />
        </div>
        <div class="w-[170px]">
          <GlassInput
            :model-value="projectFilter"
            size="sm"
            :options="[{ value: '', label: '全部项目' }, ...app.projects.map((p) => ({ value: p.id, label: p.name }))]"
            @update:model-value="(v) => (projectFilter = String(v ?? ''))"
          />
        </div>
        <div class="w-[130px]">
          <GlassInput
            :model-value="statusFilter"
            size="sm"
            :options="[{ value: '', label: '全部状态' }, ...STATUS.map((s) => ({ value: s.value, label: s.label }))]"
            @update:model-value="(v) => (statusFilter = String(v ?? ''))"
          />
        </div>
      </div>
    </GlassCard>

    <GlassCard padding="lg">
      <GlassEmpty v-if="!filtered.length" text="还没有设备，入库按台物料会自动建档，也可以手动登记" />
      <!-- 手机：卡片流，一屏看全一条设备的编码/SN/项目/状态/价格，不用左右滑 -->
      <div v-if="filtered.length" class="space-y-2 sm:hidden">
        <div v-for="d in filtered" :key="d.id" class="rounded-[14px] border border-glass-line/70 bg-nv-1 p-3">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <p class="truncate text-[13px] font-medium text-ink-1">{{ d.name }}</p>
              <p class="t-num mt-0.5 truncate text-[12px] text-ink-4">
                {{ d.code }}<span v-if="d.ip"> · {{ d.ip }}</span>
              </p>
            </div>
            <GlassBadge :label="statusLabel(d.status)" :tone="toneOf(d.status)" size="xs" />
          </div>
          <dl class="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[12px]">
            <div class="min-w-0">
              <dt class="text-ink-4">序列号</dt>
              <dd class="truncate" :class="d.serial ? 'text-ink-2' : 'text-warn'">{{ d.serial || '缺厂商 SN' }}</dd>
            </div>
            <div class="min-w-0">
              <dt class="text-ink-4">所属项目</dt>
              <dd class="truncate text-ink-2">{{ projectName(d.projectId) || '库存未分配' }}</dd>
            </div>
            <div class="min-w-0">
              <dt class="text-ink-4">价格</dt>
              <dd class="t-num text-ink-2">{{ money(d.price ?? 0) }}</dd>
            </div>
            <div v-if="d.location" class="min-w-0">
              <dt class="text-ink-4">位置</dt>
              <dd class="truncate text-ink-2">{{ d.location }}</dd>
            </div>
          </dl>
          <div class="mt-2 flex flex-wrap gap-1.5">
            <GlassButton size="xs" variant="ghost" @click="openForm(d)">编辑</GlassButton>
            <GlassButton v-if="d.status !== 'accepted'" size="xs" variant="ghost" @click="setStatus(d, 'accepted')">验收</GlassButton>
            <GlassButton v-if="d.status !== 'scrapped'" size="xs" variant="ghost" @click="setStatus(d, 'scrapped')">报废</GlassButton>
          </div>
        </div>
      </div>

      <div v-if="filtered.length" class="hidden overflow-x-auto sm:block">
        <table class="w-full text-[13px]">
          <thead>
            <tr class="border-b border-glass-line text-left text-[12px] text-ink-3">
              <th class="py-2 pr-3 font-medium">设备编码</th>
              <th class="py-2 pr-3 font-medium">名称</th>
              <th class="py-2 pr-3 font-medium">序列号</th>
              <th class="py-2 pr-3 font-medium">所属项目</th>
              <th class="py-2 pr-3 font-medium">状态</th>
              <th class="py-2 pr-3 text-right font-medium">价格</th>
              <th class="py-2 font-medium">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="d in filtered" :key="d.id" class="border-b border-glass-line/60">
              <td class="py-2 pr-3 text-ink-3">{{ d.code }}</td>
              <td class="py-2 pr-3">
                <span class="text-ink-1">{{ d.name }}</span>
                <p v-if="d.ip" class="text-[11px] text-ink-4">{{ d.ip }}</p>
              </td>
              <td class="py-2 pr-3 text-ink-3">{{ d.serial || '—' }}</td>
              <td class="py-2 pr-3 text-ink-3">{{ projectName(d.projectId) || '—' }}</td>
              <td class="py-2 pr-3">
                <GlassBadge :label="statusLabel(d.status)" :tone="toneOf(d.status)" size="xs" />
              </td>
              <td class="t-num py-2 pr-3 text-right text-ink-3">{{ money(d.price ?? 0) }}</td>
              <td class="py-2">
                <div class="flex flex-wrap gap-1">
                  <GlassButton size="xs" variant="ghost" @click="openForm(d)">编辑</GlassButton>
                  <GlassButton v-if="d.status !== 'accepted'" size="xs" variant="ghost" @click="setStatus(d, 'accepted')">
                    验收
                  </GlassButton>
                  <GlassButton v-if="d.status !== 'scrapped'" size="xs" variant="ghost" @click="setStatus(d, 'scrapped')">
                    报废
                  </GlassButton>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </GlassCard>

    <GlassModal :open="page.open" :title="page.id ? '编辑设备' : '登记设备'" width="620px" @close="page.open = false">
      <div class="grid gap-3 sm:grid-cols-2">
        <GlassField label="设备编码">
          <GlassInput v-model="page.code" placeholder="留空自动生成" />
        </GlassField>
        <GlassField label="名称" required>
          <GlassInput v-model="page.name" placeholder="网络摄像机" />
        </GlassField>
        <GlassField label="关联物料">
          <GlassInput
            :model-value="page.materialId"
            :options="[
              { value: '', label: '不关联' },
              ...materials.map((m) => ({ value: m.id, label: `${m.name}（${m.code}）` })),
            ]"
            @update:model-value="(v) => (page.materialId = String(v ?? ''))"
          />
        </GlassField>
        <GlassField label="序列号">
          <GlassInput v-model="page.serial" placeholder="厂家 SN" />
        </GlassField>
        <GlassField label="品牌">
          <GlassInput v-model="page.brand" />
        </GlassField>
        <GlassField label="型号">
          <GlassInput v-model="page.model" />
        </GlassField>
        <GlassField label="类别">
          <GlassInput v-model="page.category" placeholder="监控设备 / 网络设备" />
        </GlassField>
        <GlassField label="IP 地址">
          <GlassInput v-model="page.ip" placeholder="192.168.1.64" />
        </GlassField>
        <GlassField label="安装位置">
          <GlassInput v-model="page.location" placeholder="3 号楼东侧立杆" />
        </GlassField>
        <GlassField label="价格">
          <GlassInput v-model="page.price" type="number" placeholder="0.00" />
        </GlassField>
        <GlassField label="状态">
          <GlassInput
            :model-value="page.status"
            :options="STATUS.map((s) => ({ value: s.value, label: s.label }))"
            @update:model-value="(v) => (page.status = String(v ?? 'stock') as DeviceStatus)"
          />
        </GlassField>
        <GlassField label="备注">
          <GlassInput v-model="page.remark" placeholder="选填" />
        </GlassField>
      </div>
      <template #footer>
        <div class="flex justify-end gap-2">
          <GlassButton size="sm" variant="ghost" @click="page.open = false">取消</GlassButton>
          <GlassButton size="sm" variant="primary" @click="save">保存</GlassButton>
        </div>
      </template>
    </GlassModal>
  </div>
</template>