<script setup lang="ts">
/**
 * 库存单据抽屉：新建入库单 / 出库单，或把历史流水补挂到一张单据
 *
 * 为什么要有单据：库存变动必须能回答「这批货怎么来的、发给谁了」，
 * 所以入库一律走采购单导入或手工入库单，出库必须带领用人 / 项目 / 用途。
 */
import { computed, ref, watch } from 'vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import { db } from '@/database'
import { materialService } from '@/services/materialService'
import { purchaseService } from '@/services/purchaseService'
import { stockDocService } from '@/services/stockDocService'
import { useAppStore } from '@/stores/app'
import { useToast } from '@/composables/useToast'
import { money, n2, TODAY } from '@/utils'
import { Plus, Trash2 } from '@lucide/vue'
import type { Contact, Employee, Material, PurchaseOrder, PurchaseOrderItem, StockDocKind, StockTransaction, StockTxType, Task } from '@/models'

const props = withDefaults(
  defineProps<{
    open: boolean
    kind: StockDocKind
    defaultType?: StockTxType
    presetMaterialId?: string
    /** 历史流水补挂模式：传入待补挂的流水，保存时不再改动库存 */
    attachTxs?: StockTransaction[]
  }>(),
  { defaultType: 'in', presetMaterialId: '', attachTxs: () => [] },
)

const emit = defineEmits<{ close: []; saved: [] }>()

const app = useAppStore()
const toast = useToast()

const attachMode = computed(() => props.attachTxs.length > 0)

/* ------------------------------ 基础数据 ------------------------------ */
const materials = ref<Material[]>([])
const employees = ref<Employee[]>([])
const suppliers = ref<Contact[]>([])
const orders = ref<PurchaseOrder[]>([])
const allItems = ref<PurchaseOrderItem[]>([])
const tasks = ref<Task[]>([])

const materialOptions = computed(() => materials.value.map((m) => ({ value: m.id, label: `${m.name}${m.spec ? ` · ${m.spec}` : ''}` })))
const supplierOptions = computed(() => suppliers.value.map((c) => ({ value: c.id, label: c.name })))
const projectOptions = computed(() => app.projects.map((p) => ({ value: p.id, label: p.name })))
const employeeOptions = computed(() => employees.value.map((e) => ({ value: e.id, label: `${e.name}（${e.department || '—'}）` })))
const taskOptions = computed(() => [{ value: '', label: '不关联任务' }, ...tasks.value.map((t) => ({ value: t.id, label: t.name }))])

/** 可导入的采购单：已批准 / 已下单 / 部分到货，且还有未到明细 */
const importableOrders = computed(() =>
  orders.value
    .filter((o) => ['approved', 'ordered', 'partial'].includes(o.status))
    .map((o) => ({ order: o, remain: allItems.value.filter((i) => i.orderId === o.id && (i.receivedQty ?? 0) < i.quantity) }))
    .filter((x) => x.remain.length > 0)
    .map((x) => ({ value: x.order.id, label: `${x.order.code} · ${x.order.supplierName || '未指定供应商'} · 未到 ${x.remain.length} 项` })),
)

/* ------------------------------ 表单状态 ------------------------------ */
const code = ref('')
const txType = ref<StockTxType>('in')
const sourceMode = ref<'purchase' | 'manual'>('purchase')
const orderId = ref('')
const supplierId = ref('')
const projectId = ref('')
const employeeId = ref('')
const taskId = ref('')
const purpose = ref('')
const toWhere = ref('')
const date = ref(TODAY())
const operator = ref('')
const remark = ref('')
const pick = ref<Record<string, number>>({})
const errors = ref<Record<string, string>>({})

interface LineRow { key: string; materialId: string; quantity: number; unitPrice: number; purchaseItemId?: string }
const lines = ref<LineRow[]>([])
let seq = 0
function newLine(materialId = '', quantity = 1, unitPrice = 0, purchaseItemId?: string): LineRow {
  seq += 1
  return { key: `l${seq}`, materialId, quantity, unitPrice, purchaseItemId }
}

const orderItemsOfPick = computed(() => allItems.value.filter((i) => i.orderId === orderId.value))
const pickedOrder = computed(() => orders.value.find((o) => o.id === orderId.value))

const totalQty = computed(() => lines.value.reduce((a, l) => a + (l.quantity || 0), 0))
const totalAmount = computed(() => n2(lines.value.reduce((a, l) => a + (l.quantity || 0) * (l.unitPrice || 0), 0)))

const title = computed(() => {
  if (attachMode.value) return '历史流水补挂单据'
  return props.kind === 'in' ? '新建入库单' : '新建出库单'
})
const subtitle = computed(() => {
  if (attachMode.value) return `${props.attachTxs.length} 条历史流水`
  return code.value ? `单号 ${code.value} · 明细会各自生成一条库存流水` : ''
})

async function load() {
  const [mats, cs, os, items, emps] = await Promise.all([
    materialService.list(),
    db.contacts.toArray(),
    purchaseService.list(),
    purchaseService.allItems(),
    db.employees.toArray(),
  ])
  materials.value = mats
  employees.value = emps
  suppliers.value = cs.filter((c) => c.category === 'supplier' || c.category === 'vendor')
  orders.value = os
  allItems.value = items
}

async function loadTasks(pid: string) {
  tasks.value = pid ? await db.tasks.where('projectId').equals(pid).toArray() : []
}

function reset() {
  errors.value = {}
  txType.value = props.kind === 'in' ? 'in' : props.defaultType === 'in' ? 'out' : props.defaultType
  sourceMode.value = 'purchase'
  orderId.value = ''
  supplierId.value = ''
  projectId.value = app.settings.currentProjectId || ''
  employeeId.value = ''
  taskId.value = ''
  purpose.value = ''
  toWhere.value = ''
  date.value = TODAY()
  operator.value = app.settings.operatorName || 'admin'
  remark.value = ''
  pick.value = {}
  lines.value = []
  const preset = props.presetMaterialId ? materials.value.find((m) => m.id === props.presetMaterialId) : undefined
  if (preset) lines.value = [newLine(preset.id, 1, preset.unitPrice)]
  if (props.kind === 'in') code.value = ''
  else code.value = ''
}

watch(
  () => props.open,
  async (v) => {
    if (!v) return
    await load()
    reset()
    if (props.kind === 'in' && props.attachTxs.length) code.value = ''
    if (!attachMode.value) code.value = await stockDocService.peekCode(props.kind)
    if (projectId.value) await loadTasks(projectId.value)
  },
)

watch(projectId, (v) => { void loadTasks(v || '') })

function onPickOrder(v: string) {
  orderId.value = v
  errors.value.orderId = ''
  const o = pickedOrder.value
  if (o) {
    supplierId.value = o.supplierId || ''
    projectId.value = o.projectId || projectId.value
    if (o.supplierName) remark.value = remark.value || `采购单 ${o.code} 到货入库`
  }
  // 默认勾选全部未到明细，数量取剩余量
  pick.value = {}
  const next: LineRow[] = []
  for (const it of orderItemsOfPick.value) {
    const remain = n2(it.quantity - (it.receivedQty ?? 0))
    if (remain <= 0) continue
    pick.value[it.id] = remain
    next.push(newLine(it.materialId || '', remain, it.unitPrice, it.id))
  }
  lines.value = next
}

function pickMaterial(line: LineRow, id: string) {
  line.materialId = id
  const m = materials.value.find((x) => x.id === id)
  if (m) line.unitPrice = m.unitPrice
}

function addLine() {
  lines.value.push(newLine())
}
function removeLine(key: string) {
  lines.value = lines.value.filter((l) => l.key !== key)
}

/* 模板里回调一律走显式 setter：模板内箭头函数直接给 ref 赋值在部分编译路径下不生效 */
function setEmployee(v: unknown) {
  employeeId.value = String(v ?? '')
}
function setTask(v: unknown) {
  taskId.value = String(v ?? '')
}
function setSupplier(v: unknown) {
  supplierId.value = String(v ?? '')
}
function setProject(v: unknown) {
  projectId.value = String(v ?? '')
}

/* 改动任一必填字段即清掉对应报错，避免用户填完了红字还挂着 */
watch([employeeId, projectId, purpose, taskId, lines, orderId], () => {
  if (!Object.keys(errors.value).length) return
  const e = { ...errors.value }
  if (employeeId.value) delete e.employeeId
  if (projectId.value) delete e.projectId
  if (purpose.value.trim()) delete e.purpose
  if (taskId.value) delete e.taskId
  if (orderId.value) delete e.orderId
  if (lines.value.length && lines.value.every((l) => l.materialId && l.quantity > 0)) delete e.lines
  errors.value = e
}, { deep: true })

function validate(): boolean {
  const e: Record<string, string> = {}
  // 补挂模式不动库存、不填明细，只把已有流水归档到一张历史单据
  if (attachMode.value) {
    errors.value = {}
    return true
  }
  if (!lines.value.length) e.lines = '至少添加一条明细'
  if (props.kind === 'in' && sourceMode.value === 'purchase' && !orderId.value) e.orderId = '请选择采购单'
  if (props.kind === 'out') {
    if (!employeeId.value) e.employeeId = '请选择领用人'
    if (!projectId.value) e.projectId = '请选择项目'
    if (!purpose.value.trim()) e.purpose = '请填写用途'
    /**
     * 关联任务是非必填：任务只是成本归属的附加线索，很多领用（补货、备件、
     * 给工地送耗材）根本没有对应任务，强制选择会把单据卡死。
     * 这里由用户自己决定"不关联任务"仍然合法。
     */
  }
  for (const l of lines.value) {
    if (!l.materialId) { e.lines = '每条明细都要选择物料'; break }
    if (!l.quantity || l.quantity <= 0) { e.lines = '数量必须大于 0'; break }
  }
  errors.value = e
  return Object.keys(e).length === 0
}

const saving = ref(false)
async function submit() {
  if (saving.value) return
  if (!validate()) return
  saving.value = true
  try {
    if (attachMode.value) {
      await stockDocService.attachLegacy(props.attachTxs, { operator: operator.value, remark: remark.value })
      toast.ok('已补挂单据')
    } else {
      const o = pickedOrder.value
      const payloadLines = lines.value.map((l) => {
        const m = materials.value.find((x) => x.id === l.materialId)
        return {
          materialId: l.materialId,
          materialName: m?.name ?? '—',
          spec: m?.spec,
          unit: m?.unit,
          quantity: n2(l.quantity),
          unitPrice: n2(l.unitPrice),
          purchaseItemId: l.purchaseItemId,
        }
      })
      const doc = await stockDocService.create({
        kind: props.kind,
        txType: txType.value,
        sourceType: props.kind === 'in' && sourceMode.value === 'purchase' ? 'purchase' : 'manual',
        sourceId: props.kind === 'in' && sourceMode.value === 'purchase' ? orderId.value : undefined,
        sourceCode: o?.code,
        supplierId: supplierId.value || o?.supplierId,
        supplierName: suppliers.value.find((c) => c.id === (supplierId.value || o?.supplierId))?.name,
        projectId: projectId.value || undefined,
        employeeId: employeeId.value || undefined,
        employeeName: employees.value.find((x) => x.id === employeeId.value)?.name,
        taskId: taskId.value || undefined,
        taskName: tasks.value.find((t) => t.id === taskId.value)?.name,
        purpose: purpose.value || undefined,
        toWhere: toWhere.value || undefined,
        date: date.value,
        operator: operator.value || '系统',
        remark: remark.value || undefined,
        lines: payloadLines,
      })
      toast.ok(`${props.kind === 'in' ? '入库单' : '出库单'} ${doc.code} 已保存`)
    }
    emit('saved')
    emit('close')
  } catch (err) {
    toast.err((err as Error).message || '保存失败')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <GlassSheet :open="open" :title="title" :subtitle="subtitle" size="full" @close="emit('close')">
    <div class="space-y-3 pb-24">
      <!-- 补挂模式：只展示待补挂流水 -->
      <template v-if="attachMode">
        <div class="rounded-[16px] border border-glass-line bg-nv-1/60 p-3">
          <p class="mb-2 text-[12px] text-ink-3">以下 {{ attachTxs.length }} 条流水将以一张历史单据归档，库存不变动：</p>
          <ul class="space-y-1.5">
            <li v-for="t in attachTxs" :key="t.id" class="flex items-center justify-between text-[12.5px] text-ink-2">
              <span>{{ t.date }} · {{ t.quantity }} × ¥{{ t.unitPrice }}</span>
              <span class="text-ink-4">{{ t.operator }}</span>
            </li>
          </ul>
        </div>
        <GlassField label="补录人"><GlassInput v-model="operator" placeholder="补录人姓名" /></GlassField>
        <GlassField label="说明"><GlassInput v-model="remark" type="textarea" :rows="2" placeholder="如：2025 年历史台账补录" /></GlassField>
      </template>

      <template v-else>
        <!-- 入库：来源（用 div 而不是 GlassField 的 label，避免 label 二次转发点击导致分段控件来回跳） -->
        <div v-if="kind === 'in'">
          <p class="mb-1.5 text-[12px] font-medium text-ink-3">入库来源 <span class="text-risk">*</span></p>
          <GlassSegmented
            v-model="sourceMode"
            :options="[{ value: 'purchase', label: '采购单导入' }, { value: 'manual', label: '手工入库' }]"
            size="sm"
          />
        </div>

        <GlassField v-if="kind === 'in' && sourceMode === 'purchase'" label="选择采购单" required :error="errors.orderId">
          <GlassInput :model-value="orderId" :options="[{ value: '', label: '请选择采购单' }, ...importableOrders]" @update:model-value="(v) => onPickOrder(String(v ?? ''))" />
        </GlassField>

        <!-- 出库：业务类型 + 必填去向信息 -->
        <template v-if="kind === 'out'">
          <div>
            <p class="mb-1.5 text-[12px] font-medium text-ink-3">业务类型 <span class="text-risk">*</span></p>
            <GlassSegmented
              v-model="txType"
              :options="[{ value: 'issue', label: '领用' }, { value: 'out', label: '出库' }, { value: 'return', label: '返库' }]"
              size="sm"
            />
          </div>
          <div class="grid gap-3 sm:grid-cols-2">
            <GlassField label="领用人" required :error="errors.employeeId">
              <GlassInput :model-value="employeeId" :options="[{ value: '', label: '请选择领用人' }, ...employeeOptions]" @update:model-value="setEmployee" />
            </GlassField>
            <GlassField label="项目" required :error="errors.projectId">
              <GlassInput :model-value="projectId" :options="[{ value: '', label: '请选择项目' }, ...projectOptions]" @update:model-value="setProject" />
            </GlassField>
            <GlassField label="关联任务（可选）" :error="errors.taskId">
              <GlassInput :model-value="taskId" :options="taskOptions" @update:model-value="setTask" />
            </GlassField>
            <GlassField label="用途" required :error="errors.purpose">
              <GlassInput v-model="purpose" placeholder="如：3 号楼监控立杆安装" />
            </GlassField>
          </div>
        </template>

        <div class="grid gap-3 sm:grid-cols-2">
          <GlassField label="供应商">
            <GlassInput :model-value="supplierId" :options="[{ value: '', label: '未指定' }, ...supplierOptions]" @update:model-value="setSupplier" />
          </GlassField>
          <GlassField v-if="kind === 'in'" label="归属项目">
            <GlassInput :model-value="projectId" :options="[{ value: '', label: '公共库存' }, ...projectOptions]" @update:model-value="setProject" />
          </GlassField>
          <GlassField v-else label="出库去向">
            <GlassInput v-model="toWhere" placeholder="如：XX 小区 3 号楼" />
          </GlassField>
          <GlassField label="单据日期" required>
            <GlassInput v-model="date" type="date" />
          </GlassField>
          <GlassField label="经办人">
            <GlassInput v-model="operator" placeholder="经办人姓名" />
          </GlassField>
        </div>

        <!-- 明细 -->
        <div class="rounded-[18px] border border-glass-line bg-nv-1/50 p-3">
          <div class="mb-2 flex items-center justify-between">
            <p class="text-[12.5px] font-medium text-ink-2">单据明细</p>
            <GlassButton size="xs" variant="ghost" @click="addLine"><Plus class="h-3.5 w-3.5" />加一行</GlassButton>
          </div>
          <p v-if="errors.lines" class="mb-2 text-[12px] text-risk">{{ errors.lines }}</p>

          <div v-for="l in lines" :key="l.key" class="mb-2 grid grid-cols-12 items-center gap-2">
            <div class="col-span-12 sm:col-span-6">
              <GlassInput
                :model-value="l.materialId"
                :options="[{ value: '', label: '选择物料' }, ...materialOptions]"
                size="sm"
                @update:model-value="(v) => pickMaterial(l, v as string)"
              />
            </div>
            <div class="col-span-4 sm:col-span-2">
              <GlassInput :model-value="l.quantity" type="number" size="sm" @update:model-value="(v) => (l.quantity = Number(v) || 0)" />
            </div>
            <div class="col-span-4 sm:col-span-2">
              <GlassInput :model-value="l.unitPrice" type="number" size="sm" @update:model-value="(v) => (l.unitPrice = Number(v) || 0)" />
            </div>
            <div class="col-span-3 sm:col-span-1 text-right text-[12px] text-ink-3">{{ money(n2(l.quantity * l.unitPrice)) }}</div>
            <div class="col-span-1 text-right">
              <button type="button" class="text-ink-4 hover:text-risk" @click="removeLine(l.key)"><Trash2 class="h-3.5 w-3.5" /></button>
            </div>
          </div>

          <p v-if="!lines.length" class="py-3 text-center text-[12px] text-ink-4">
            {{ kind === 'in' && sourceMode === 'purchase' ? '选择采购单后自动带出未到明细' : '还没有明细，点「加一行」' }}
          </p>

          <div class="mt-2 flex items-center justify-between border-t border-glass-line/70 pt-2 text-[12.5px] text-ink-3">
            <span>合计 {{ lines.length }} 项 · 数量 {{ totalQty }}</span>
            <span class="font-medium text-ink-1">{{ money(totalAmount) }}</span>
          </div>
        </div>

        <GlassField label="备注"><GlassInput v-model="remark" type="textarea" :rows="2" placeholder="选填" /></GlassField>
      </template>
    </div>

    <template #footer>
      <div class="flex items-center justify-end gap-2">
        <GlassButton variant="ghost" @click="emit('close')">取消</GlassButton>
        <GlassButton variant="primary" :disabled="saving" @click="submit">{{ saving ? '保存中…' : '保存单据' }}</GlassButton>
      </div>
    </template>
  </GlassSheet>
</template>