<script setup lang="ts">
/**
 * 库存动作弹窗：入库 / 调拨 / 领用 / 退库 / 报损 / 盘点 / 申请 共用一套表单。
 *
 * 为什么一个通用弹窗：七种动作的区别只有"从哪个仓到哪个仓、要不要计成本"，
 * 拆成七个弹窗会立刻出现七份校验逻辑，改一处漏六处。
 *
 * 支持多行明细：一单可以同时入/出多种物料（ERP 的基本要求，一单一物料等于逼人开十张单）。
 * 支持扫码：扫到条码/编码直接加一行，现场拿着扫码枪不用点下拉框。
 */
import { computed, ref, watch } from 'vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import ScanCodeInput from '@/components/stock/ScanCodeInput.vue'
import { db } from '@/database'
import { cmpText } from '@/utils/sort'
import { inventoryService, type MoveMode } from '@/services/inventoryService'
import type { ScanHit } from '@/services/barcodeService'
import { useAppStore } from '@/stores/app'
import { useToast } from '@/composables/useToast'
import { money, n2 } from '@/utils'
import {
  WAREHOUSE_MAIN,
  projectWarehouse,
  isTrackedMaterial,
  isMaterialEnabled,
  RETURN_CONDITION_OPTIONS,
  type Material,
  type ReturnCondition,
} from '@/models'

const props = withDefaults(
  defineProps<{
    open: boolean
    mode: MoveMode
    /** 预置项目（项目页进来时必填） */
    projectId?: string
    /** 按申请单出库：预填物料与剩余待发数量 */
    requestId?: string
    presetMaterialId?: string
    maxQty?: number
  }>(),
  { projectId: '', requestId: '', presetMaterialId: '', maxQty: 0 },
)
const emit = defineEmits<{ close: []; saved: [] }>()

const app = useAppStore()
const toast = useToast()

const TITLES: Record<MoveMode, string> = {
  receive: '采购入库（→ 中心大库）',
  transfer: '调拨到项目（大库 → 项目仓）',
  issue: '项目领用（项目仓 → 消耗，结转成本）',
  return: '余料退回（项目仓 → 大库）',
  scrap: '报损（→ 隔离待报废）',
  stocktake: '盘点（按实盘数调平）',
  request: '项目材料申请（只登记需求，不动库存）',
}
const HINTS: Record<MoveMode, string> = {
  receive: '入库会重算移动加权平均价，后续领用按均价结转成本',
  transfer: '只换仓，不产生成本；公司总库存不变',
  issue: '货真正被用掉，按均价结转项目材料成本',
  return: '只退未使用的余料，已领用的材料成本保持不变',
  scrap: '先进隔离库存，核对后再由隔离区执行报废出账',
  stocktake: '按实盘数调平账面，差额生成盘盈/盘亏流水',
  request: '实发时调入项目仓，领用时才计入成本',
}

interface Row {
  serials?:string
  materialId: string
  quantity: number | string
  realQty: number | string
  unitPrice: number | string
  reason: string
}

const materials = ref<Material[]>([])
const projectId = ref(props.projectId)
const remark = ref('')
const operator = ref('')
const condition = ref<ReturnCondition>('normal')
const busy = ref(false)
const rows = ref<Row[]>([])

/** 每行可用量：key = 行下标 */
const avail = ref<Record<number, number | null>>({})

const matOf = (id: string) => materials.value.find((m) => m.id === id)
const projectOptions = computed(() => app.projects.map((p) => ({ value: p.id, label: p.name })))
const needProject = computed(() => ['transfer', 'issue', 'return', 'scrap', 'request'].includes(props.mode))
const warehouseId = computed(() => {
  if (props.mode === 'stocktake') return projectId.value ? projectWarehouse(projectId.value) : WAREHOUSE_MAIN
  if (props.requestId) return WAREHOUSE_MAIN
  if (props.mode === 'receive' || props.mode === 'transfer') return WAREHOUSE_MAIN
  if (props.mode === 'request') return ''
  return projectId.value ? projectWarehouse(projectId.value) : ''
})
const materialOptions = computed(() =>
  materials.value.map((m) => ({ value: m.id, label: `${m.name}${m.spec ? ` · ${m.spec}` : ''}（${m.unit}）` })),
)

function blankRow(): Row {
  return { materialId: '', quantity: '', realQty: '', unitPrice: '', reason: '' }
}

const outbound = computed(() => ['issue', 'return', 'scrap'].includes(props.mode))
const totalAmount = computed(() =>
  n2(
    rows.value.reduce((a, r) => {
      const q = Number(r.quantity) || 0
      const m = matOf(r.materialId)
      const p = Number(r.unitPrice) || m?.unitPrice || 0
      return a + q * p
    }, 0),
  ),
)

async function refreshAvail() {
  const map: Record<number, number | null> = {}
  for (let i = 0; i < rows.value.length; i++) {
    const r = rows.value[i]!
    if (!r.materialId || !warehouseId.value) {
      map[i] = null
      continue
    }
    map[i] = await inventoryService.qtyIn(warehouseId.value, r.materialId)
  }
  avail.value = map
}

watch(
  () => [props.open, props.mode],
  async () => {
    if (!props.open) return
    materials.value = (await db.materials.toArray())
      .filter((m) => isMaterialEnabled(m))
      .sort((a, b) => cmpText(a.name, b.name))
    projectId.value = props.mode==='stocktake' ? props.projectId : props.projectId || (app.currentProject?.id ?? '') || ''
    remark.value = ''
    condition.value = 'normal'
    operator.value = app.settings.operatorName || '库管'
    const first = blankRow()
    if (props.presetMaterialId) {
      first.materialId = props.presetMaterialId
      if (props.maxQty) first.quantity = String(props.maxQty)
    }
    rows.value = [first]
    await refreshAvail()
  },
  { immediate: true },
)

watch([warehouseId, () => rows.value.map((r) => r.materialId).join(',')], refreshAvail)

function addRow() {
  rows.value.push(blankRow())
}
function removeRow(i: number) {
  rows.value.splice(i, 1)
  if (!rows.value.length) rows.value.push(blankRow())
}

/**
 * 扫码入行：匹配规则统一交给 barcodeService.resolve()
 * （对照表 → 老条码 → 编码 → 设备机身码 → 编码后缀），
 * 箱码会自动按「每码数量」带出件数，扫到机身码会提示是哪一台。
 * 输入阶段由 ScanCodeInput 负责模糊查询与唯一自动补齐。
 */
function onScanHit(hit: ScanHit) {
  const exist = rows.value.find((r) => r.materialId === hit.materialId)
  if (exist) {
    exist.quantity = String((Number(exist.quantity) || 0) + hit.qty)
  } else {
    const empty = rows.value.find((r) => !r.materialId)
    const row = empty ?? blankRow()
    row.materialId = hit.materialId
    row.quantity = String(hit.qty)
    if (!empty) rows.value.push(row)
  }
  const m = hit.material
  const extra =
    hit.kind === 'box'
      ? `箱码 ×${hit.qty}${m.unit}`
      : hit.deviceCode
        ? `机身码 → ${hit.deviceCode}`
        : `${m.unit}`
  toast.ok(`已加入`, `${m.name}（${extra}）`)
}

function onScanMiss(raw: string) {
  toast.warn(`没找到「${raw}」`, '换个关键字试试，或到 库存中心 → 物料档案 → 条码 里登记')
}

async function submit() {
  if (busy.value) return
  if (needProject.value && !projectId.value) { toast.warn('请选择项目'); return }
  const valid = rows.value.filter((r) => r.materialId)
  if (valid.length !== rows.value.length || (props.mode!=='stocktake' && valid.some(r=>!(Number(r.quantity)>0)))) { toast.warn('请补全每行物料和数量，或移除空行'); return }
  if (props.mode==='receive' && valid.some(r=>String(r.unitPrice).trim()==='' || !(Number(r.unitPrice)>=0))) { toast.warn('请核对采购单价'); return }
  if (!valid.length) {
    toast.warn('至少选一个物料')
    return
  }
  if (props.mode === 'stocktake' && valid.some(r => String(r.realQty ?? '').trim() === '' || !Number.isFinite(Number(r.realQty)) || Number(r.realQty) < 0)) { toast.warn('请填写实盘数量，空白不会按零处理'); return }
  busy.value = true
  try {
    if (props.mode === 'stocktake') {
      const r = await inventoryService.stocktakeDoc({
        warehouseId: warehouseId.value,
        operator: operator.value,
        remark: remark.value,
        lines: valid.map((x) => ({
          materialId: x.materialId,
          realQty: Number(x.realQty) || 0,
          reason: x.reason || remark.value,
        })),
      })
      const diffCount = r.rows.filter((x) => x.diff !== 0).length
      // 只有真出了盘点单才说差异数；服务端判一致时本地账面可能滞后，不能拿本地差额当结论
      toast.ok(
        r.doc ? `盘点单 ${r.doc.code} 已生成` : '账实一致，无需调整',
        r.doc ? (diffCount ? `${diffCount} 个物料有差异` : '') : '本位账面与实盘一致，没有产生单据',
      )
    } else {
      const lines = valid.map((x) => ({
        materialId: x.materialId,
        quantity: Number(x.quantity) || 0,
        unitPrice: x.unitPrice === '' ? undefined : Number(x.unitPrice),
        serials: x.serials?.trim() ? x.serials.trim().split(/[\s,，、;；]+/).filter(Boolean) : undefined,
      }))
      const base = { lines, operator: operator.value, remark: remark.value }
      if (props.mode === 'receive') await inventoryService.receive(base)
      else if (props.mode === 'transfer') await inventoryService.transfer({ ...base, projectId: projectId.value })
      else if (props.requestId) await inventoryService.issueByRequest(props.requestId, base)
      else if (props.mode === 'issue') await inventoryService.issue({ ...base, projectId: projectId.value })
      else if (props.mode === 'return')
        await inventoryService.returnToMain({ ...base, projectId: projectId.value, condition: condition.value })
      else if (props.mode === 'request')
        await inventoryService.requestMaterials({
          ...base,
          projectId: projectId.value,
          requestedBy: operator.value,
          purpose: remark.value || '项目材料申请',
        })
      else await inventoryService.scrap({ ...base, projectId: projectId.value })
      toast.ok(`${TITLES[props.mode].split('（')[0]} 已完成`, `${valid.length} 种物料`)
    }
    emit('saved')
    emit('close')
  } catch (e) {
    toast.warn(e instanceof Error ? e.message : '操作失败')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <GlassModal :open="open" :title="TITLES[mode]" :subtitle="HINTS[mode]" width="660px" @close="emit('close')">
    <div class="space-y-3">
      <GlassField v-if="mode==='stocktake'" label="盘点仓库" required><GlassInput v-model="projectId" :options="[{value:'',label:'中心大库'},...projectOptions]" /></GlassField>
      <GlassField v-if="needProject" label="项目" required>
        <GlassInput
          :model-value="projectId" :disabled="!!props.requestId"
          :options="[{ value: '', label: '请选择项目' }, ...projectOptions]"
          @update:model-value="(v) => (projectId = String(v ?? ''))"
        />
      </GlassField>

      <!-- 扫码：现场用扫码枪或手输，支持模糊查询，唯一命中自动补齐 -->
      <GlassField label="扫码 / 输入编码（回车加入）">
        <ScanCodeInput placeholder="扫条码或输入编码，模糊查询，例：123" @hit="onScanHit" @miss="onScanMiss" />
      </GlassField>

      <div class="space-y-2">
        <div
          v-for="(r, i) in rows"
          :key="i"
          class="rounded-[14px] border border-glass-line bg-nv-1/60 p-2.5"
        >
          <div class="flex items-start gap-2">
            <div class="min-w-0 flex-1">
              <GlassInput
                :model-value="r.materialId"
                :options="[{ value: '', label: '请选择物料' }, ...materialOptions]"
                @update:model-value="(v) => { r.materialId=String(v ?? ''); r.serials=''; r.unitPrice='' }"
              />
            </div>
            <button
              v-if="rows.length > 1"
              type="button"
              class="mt-1.5 shrink-0 rounded-lg px-2 py-1 text-[12px] text-ink-4 hover:bg-risk/10 hover:text-risk"
              @click="removeRow(i)"
            >
              移除
            </button>
          </div>

          <GlassField v-if="isTrackedMaterial(matOf(r.materialId)) && !['request','stocktake'].includes(mode)" label="厂家 SN" hint="每台一行，可粘贴多条。已录序列号的设备按实物扫码流转。">
            <GlassInput v-model="r.serials" type="textarea" :rows="2" placeholder="扫码或粘贴厂家序列号" />
          </GlassField>
          <div class="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
            <GlassField v-if="mode === 'stocktake'" label="实盘数量" required>
              <GlassInput v-model="r.realQty" type="number" placeholder="0" />
            </GlassField>
            <GlassField v-else :label="`数量${matOf(r.materialId) ? `（${matOf(r.materialId)?.unit}）` : ''}`" required>
              <GlassInput v-model="r.quantity" type="number" placeholder="0" />
            </GlassField>
            <GlassField v-if="mode === 'receive'" label="采购单价" required>
              <GlassInput v-model="r.unitPrice" type="number" placeholder="0.00" />
            </GlassField>
            <GlassField v-else-if="mode !== 'stocktake'" label="单价（均价快照）">
              <GlassInput v-model="r.unitPrice" type="number" placeholder="自动取均价" />
            </GlassField>
            <GlassField v-if="mode === 'stocktake'" label="差异原因">
              <GlassInput v-model="r.reason" placeholder="如：现场丢件" />
            </GlassField>
          </div>

          <div v-if="r.materialId" class="mt-1.5 flex flex-wrap items-center gap-2 text-[12px] text-ink-3">
            <GlassBadge
              v-if="avail[i] !== null && avail[i] !== undefined"
              :label="`当前仓可用 ${avail[i]}${matOf(r.materialId)?.unit ?? ''}`"
              tone="accent"
              size="xs"
            />
            <span v-if="isTrackedMaterial(matOf(r.materialId))">按台管理：台账条数应与库存一致</span>
          </div>
        </div>

        <GlassButton size="sm" variant="ghost" @click="addRow">+ 再加一种物料</GlassButton>
      </div>

      <GlassField v-if="mode === 'return'" label="物料状态（决定退到哪）" required>
        <div class="grid gap-1.5 sm:grid-cols-2">
          <button
            v-for="o in RETURN_CONDITION_OPTIONS"
            :key="o.value"
            type="button"
            class="rounded-[12px] border px-2.5 py-2 text-left text-[12px] transition-colors"
            :class="condition === o.value ? 'border-accent/60 bg-accent/10 text-ink-1' : 'border-glass-line bg-nv-1 text-ink-3 hover:bg-nv-2'"
            @click="condition = o.value"
          >
            <span class="block font-medium">{{ o.label }}</span>
            <span class="mt-0.5 block text-[11px] text-ink-4">{{ o.hint }}</span>
          </button>
        </div>
      </GlassField>

      <div class="grid grid-cols-2 gap-3">
        <GlassField label="经办人">
          <GlassInput v-model="operator" placeholder="姓名" />
        </GlassField>
        <GlassField label="备注">
          <GlassInput v-model="remark" placeholder="如：北山高地监控点位安装" />
        </GlassField>
      </div>

      <!--
        确认前把「这次会不会动成本」说死：调拨、余料退回只挪仓位，成本必须是 0；
        领用才按均价结转。写金额而不是只写一句话，仓管看一眼就能确认自己点对了按钮。
      -->
      <!-- 调拨 / 余料退回不产生成本，与金额无关：没填物料也要先把「本次成本 0 元」摆出来 -->
      <div
        v-if="mode === 'transfer' || mode === 'return' || (outbound && totalAmount > 0)"
        class="rounded-[14px] px-3 py-2 text-[12px]"
        :class="mode === 'issue' ? 'bg-warn/10 text-ink-2' : 'bg-nv-1 text-ink-2'"
      >
        <template v-if="mode === 'issue'">
          本次成本 <span class="t-num font-semibold text-warn">{{ money(totalAmount) }}</span>
          <span class="text-ink-4"> · 货被用掉，按均价计入项目材料成本</span>
        </template>
        <template v-else-if="mode === 'transfer'">
          本次成本 <span class="t-num font-semibold text-ok">0 元</span>
          <span class="text-ink-4"> · 只移库到大仓/项目仓之间，公司总量和成本都不变</span>
        </template>
        <template v-else-if="mode === 'return'">
          本次成本 <span class="t-num font-semibold text-ok">0 元</span>
          <span class="text-ink-4"> · 余料退回大库，已领用的成本保持不变</span>
        </template>
        <template v-else>
          本次金额 <span class="t-num font-semibold text-ink-1">{{ money(totalAmount) }}</span>
          <span class="text-ink-4"> · 报损出账，计入损失</span>
        </template>
      </div>
    </div>

    <template #footer>
      <div class="flex justify-end gap-2">
        <GlassButton variant="ghost" size="sm" @click="emit('close')">取消</GlassButton>
        <GlassButton variant="primary" size="sm" :loading="busy" @click="submit">
          确认{{ requestId ? '实发' : TITLES[mode].split('（')[0] }}
        </GlassButton>
      </div>
    </template>
  </GlassModal>
</template>