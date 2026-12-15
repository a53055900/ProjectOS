<script setup lang="ts">
/**
 * 库存动作弹窗：入库 / 调拨 / 领用 / 退库 / 报损 / 盘点 共用一套表单。
 *
 * 为什么要一个通用弹窗：六种动作的区别只有"从哪个仓到哪个仓、要不要计成本"，
 * 拆成六个弹窗会立刻出现六份校验逻辑，改一处漏五处。
 */
import { computed, ref, watch } from 'vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import { db } from '@/database'
import { cmpText } from '@/utils/sort'
import { inventoryService, type MoveMode } from '@/services/inventoryService'
import { useAppStore } from '@/stores/app'
import { useToast } from '@/composables/useToast'
import { money, n2 } from '@/utils'
import { WAREHOUSE_MAIN, projectWarehouse, type Material } from '@/models'

const props = withDefaults(
  defineProps<{
    open: boolean
    mode: MoveMode
    /** 预置项目（项目页进来时必填） */
    projectId?: string
  }>(),
  { projectId: '' },
)
const emit = defineEmits<{ close: []; saved: [] }>()

const app = useAppStore()
const toast = useToast()

const TITLES: Record<MoveMode, string> = {
  receive: '采购入库（→ 中心大库）',
  transfer: '调拨到项目（大库 → 项目仓）',
  issue: '项目领用（项目仓 → 消耗，结转成本）',
  return: '余料退回（项目仓 → 大库，冲减成本）',
  scrap: '报损出账（→ 报废）',
  stocktake: '盘点（按实盘数调平）',
}
const HINTS: Record<MoveMode, string> = {
  receive: '入库会重算移动加权平均价，后续领用按均价结转成本',
  transfer: '只换仓，不产生成本；公司总库存不变',
  issue: '货真正被用掉，按均价结转项目材料成本',
  return: '退回大库，同时冲减项目材料成本',
  scrap: '货出账不回流，计入损失',
  stocktake: '按实盘数调平账面，差额生成盘盈/盘亏流水',
}

const materials = ref<Material[]>([])
const projectId = ref(props.projectId)
const materialId = ref('')
const quantity = ref<number | string>('')
const realQty = ref<number | string>('')
const price = ref<number | string>('')
const remark = ref('')
const operator = ref('')
const busy = ref(false)

const projectOptions = computed(() => app.projects.map((p) => ({ value: p.id, label: p.name })))
const needProject = computed(() => ['transfer', 'issue', 'return', 'scrap'].includes(props.mode) && props.mode !== 'receive')
const warehouseId = computed(() => {
  if (props.mode === 'receive') return WAREHOUSE_MAIN
  if (props.mode === 'transfer') return WAREHOUSE_MAIN
  return projectId.value ? projectWarehouse(projectId.value) : ''
})

const material = computed(() => materials.value.find((m) => m.id === materialId.value))
const materialOptions = computed(() =>
  materials.value.map((m) => ({ value: m.id, label: `${m.name}${m.spec ? ` · ${m.spec}` : ''}（${m.unit}）` })),
)

/** 当前仓可用量：出库类动作不能超过它 */
const available = ref<number | null>(null)

watch(
  () => [props.open, props.mode],
  async () => {
    if (!props.open) return
    materials.value = (await db.materials.toArray()).sort((a, b) => cmpText(a.name, b.name))
    projectId.value = props.projectId || projectId.value || (app.currentProject?.id ?? '') || ''
    materialId.value = ''
    quantity.value = ''
    realQty.value = ''
    remark.value = ''
    operator.value = app.settings.operatorName || '库管'
    available.value = null
  },
  { immediate: true },
)

watch([materialId, warehouseId], async () => {
  if (!materialId.value || !warehouseId.value) {
    available.value = null
    return
  }
  available.value = await inventoryService.qtyIn(warehouseId.value, materialId.value)
  if (!price.value && material.value) price.value = material.value.unitPrice
})

const outbound = computed(() => ['issue', 'return', 'scrap'].includes(props.mode))
const amount = computed(() => {
  const q = Number(quantity.value) || 0
  const p = Number(price.value) || material.value?.unitPrice || 0
  return n2(q * p)
})

async function submit() {
  if (busy.value) return
  busy.value = true
  try {
    const qty = Number(quantity.value)
    if (props.mode === 'stocktake') {
      const r = await inventoryService.stocktake({
        warehouseId: warehouseId.value,
        materialId: materialId.value,
        realQty: Number(realQty.value),
        operator: operator.value,
        remark: remark.value,
      })
      toast.ok(r.diff === 0 ? '账实一致，无需调整' : `盘点完成，${r.diff > 0 ? '盘盈' : '盘亏'} ${Math.abs(r.diff)}`)
    } else {
      const lines = [{ materialId: materialId.value, quantity: qty, unitPrice: Number(price.value) || undefined }]
      if (props.mode === 'receive') await inventoryService.receive({ lines, operator: operator.value, remark: remark.value })
      else if (props.mode === 'transfer') await inventoryService.transfer({ projectId: projectId.value, lines, operator: operator.value, remark: remark.value })
      else if (props.mode === 'issue') await inventoryService.issue({ projectId: projectId.value, lines, operator: operator.value, remark: remark.value })
      else if (props.mode === 'return') await inventoryService.returnToMain({ projectId: projectId.value, lines, operator: operator.value, remark: remark.value })
      else await inventoryService.scrap({ projectId: projectId.value, lines, operator: operator.value, remark: remark.value })
      toast.ok(`${TITLES[props.mode].split('（')[0]} 已完成`)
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
  <GlassModal :open="open" :title="TITLES[mode]" :subtitle="HINTS[mode]" width="560px" @close="emit('close')">
    <div class="space-y-3">
      <GlassField v-if="needProject && !props.projectId" label="项目" required>
        <GlassInput :model-value="projectId" :options="[{ value: '', label: '请选择项目' }, ...projectOptions]" @update:model-value="(v) => (projectId = String(v ?? ''))" />
      </GlassField>

      <GlassField label="物料" required>
        <GlassInput :model-value="materialId" :options="[{ value: '', label: '请选择物料' }, ...materialOptions]" @update:model-value="(v) => (materialId = String(v ?? ''))" />
      </GlassField>

      <div v-if="material && available !== null" class="flex items-center gap-2 text-[12px] text-ink-3">
        <GlassBadge :label="`当前仓可用 ${available}${material.unit}`" tone="accent" size="xs" />
        <span v-if="material.serialized">按台管理：台账条数应与库存数量一致</span>
      </div>

      <div class="grid grid-cols-2 gap-3">
        <GlassField v-if="mode === 'stocktake'" label="实盘数量" required>
          <GlassInput v-model="realQty" type="number" placeholder="0" />
        </GlassField>
        <GlassField v-else :label="`数量${material ? `（${material.unit}）` : ''}`" required>
          <GlassInput v-model="quantity" type="number" placeholder="0" />
        </GlassField>
        <GlassField v-if="mode === 'receive'" label="采购单价" required>
          <GlassInput v-model="price" type="number" placeholder="0.00" />
        </GlassField>
        <GlassField v-else-if="mode !== 'stocktake'" label="单价（均价快照）">
          <GlassInput v-model="price" type="number" placeholder="自动取均价" />
        </GlassField>
        <GlassField label="经办人">
          <GlassInput v-model="operator" placeholder="姓名" />
        </GlassField>
      </div>

      <GlassField label="备注">
        <GlassInput v-model="remark" type="textarea" :rows="2" placeholder="如：北山高地监控点位安装" />
      </GlassField>

      <div v-if="outbound && amount > 0" class="rounded-[14px] bg-nv-1 px-3 py-2 text-[12px] text-ink-2">
        本次金额 <span class="t-num font-semibold text-ink-1">{{ money(amount) }}</span>
        <span class="text-ink-4"> · {{ mode === 'return' ? '将从项目材料成本中冲减' : '将计入项目材料成本' }}</span>
      </div>
    </div>

    <template #footer>
      <div class="flex justify-end gap-2">
        <GlassButton variant="ghost" size="sm" @click="emit('close')">取消</GlassButton>
        <GlassButton variant="primary" size="sm" :loading="busy" @click="submit">确认{{ TITLES[mode].split('（')[0] }}</GlassButton>
      </div>
    </template>
  </GlassModal>
</template>