<script setup lang="ts">
/**
 * 新建采购单（共用弹窗）：项目 / 到货日 / 供应商 + 扫码加明细 + 手工加行。
 * 扫码：命中物料后自动填名称、规格、单位、参考单价，数量取「每码件数」；
 * 同一物料再扫，数量自动累加；所有数量、单价都能直接手改。
 */
import { computed, ref, watch } from 'vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import { purchaseService } from '@/services/purchaseService'
import { materialService } from '@/services/materialService'
import { bomService } from '@/services/bomService'
import { barcodeService } from '@/services/barcodeService'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { TODAY } from '@/utils'
import type { BomItem, Material, PurchaseOrderItem } from '@/models'

const props = defineProps<{ open: boolean; defaultProjectId?: string }>()
const emit = defineEmits<{ close: []; saved: [] }>()

const { projOptions } = useLookups()
const toast = useToast()

const projectId = ref('')
const expectDate = ref('')
const supplierName = ref('')
const rows = ref<Partial<PurchaseOrderItem>[]>([])
const scan = ref('')
const scanning = ref(false)
const saving = ref(false)
const materials = ref<Material[]>([])
const bomMap = ref<Record<string, BomItem[]>>({})

const matOptions = computed(() => materials.value.map((m) => ({ value: m.id, label: `${m.name}${m.spec ? ' ' + m.spec : ''}` })))
const bomOptions = computed(() => (bomMap.value[projectId.value] ?? []).map((b) => ({ value: b.id, label: b.name })))

function blankRow(): Partial<PurchaseOrderItem> {
  return { name: '', spec: '', unit: '台', quantity: 1, unitPrice: 0, receivedQty: 0 }
}

async function reset() {
  projectId.value = props.defaultProjectId || ''
  expectDate.value = ''
  supplierName.value = ''
  rows.value = [blankRow()]
  scan.value = ''
  materials.value = await materialService.list()
}

watch(
  () => props.open,
  (v) => {
    if (v) void reset()
  },
  { immediate: true },
)

watch(projectId, async (v) => {
  if (!v || bomMap.value[v]) return
  bomMap.value[v] = await bomService.byProject(v)
})

function patchRow(i: number, key: keyof PurchaseOrderItem, value: unknown) {
  rows.value = rows.value.map((r, idx) => (idx === i ? { ...r, [key]: value } : r))
}

function pickBom(i: number, bomId: string) {
  const b = (bomMap.value[projectId.value] ?? []).find((x) => x.id === bomId)
  if (!b) return
  rows.value = rows.value.map((r, idx) =>
    idx === i ? { ...r, bomItemId: b.id, name: b.name, spec: b.spec || '', unit: b.unit, quantity: b.planQty, unitPrice: b.planPrice } : r,
  )
}

function pickMaterial(i: number, materialId: string) {
  const m = materials.value.find((x) => x.id === materialId)
  if (!m) {
    patchRow(i, 'materialId', '')
    return
  }
  rows.value = rows.value.map((r, idx) =>
    idx === i
      ? { ...r, materialId: m.id, name: m.name, spec: m.spec ?? '', unit: m.unit || '台', unitPrice: Number(r.unitPrice || 0) || (m.refPrice ?? 0) }
      : r,
  )
}

async function scanAdd() {
  const key = scan.value.trim()
  if (!key || scanning.value) return
  scanning.value = true
  try {
    const hit = await barcodeService.resolve(key)
    if (!hit) {
      toast.warn(`没找到条码「${key}」`, '到 库存中心 → 物料档案 → 条码 里登记')
      scan.value = ''
      return
    }
    const m = hit.material
    const idx = rows.value.findIndex((r) => r.materialId === m.id)
    if (idx >= 0) {
      const row = rows.value[idx]!
      patchRow(idx, 'quantity', Number(row.quantity ?? 0) + hit.qty)
    } else {
      const filled: Partial<PurchaseOrderItem> = {
        materialId: m.id,
        name: m.name,
        spec: m.spec ?? '',
        unit: m.unit || '台',
        quantity: hit.qty,
        unitPrice: m.refPrice ?? 0,
        receivedQty: 0,
      }
      const emptyIdx = rows.value.findIndex((r) => !r.name?.trim() && !r.materialId)
      if (emptyIdx >= 0) rows.value = rows.value.map((r, i) => (i === emptyIdx ? { ...r, ...filled } : r))
      else rows.value = [...rows.value, filled]
    }
    toast.ok('已加入明细', `${m.name}${hit.qty !== 1 ? ` ×${hit.qty}` : ''}`)
    scan.value = ''
  } finally {
    scanning.value = false
  }
}

async function save() {
  if (!projectId.value) return toast.warn('请选择项目')
  if (!supplierName.value.trim()) return toast.warn('请填写供应商')
  const valid = rows.value.filter((r) => r.name?.trim())
  if (!valid.length) return toast.warn('请至少添加一条明细')
  saving.value = true
  try {
    await purchaseService.createWithItems(
      {
        projectId: projectId.value,
        supplierId: '',
        supplierName: supplierName.value.trim(),
        status: 'pending',
        orderDate: TODAY(),
        expectDate: expectDate.value || undefined,
        remark: '',
        code: '',
      },
      valid.map((r) => ({
        bomItemId: r.bomItemId,
        name: r.name!.trim(),
        spec: r.spec,
        unit: r.unit || '台',
        quantity: Number(r.quantity ?? 0),
        unitPrice: Number(r.unitPrice ?? 0),
        receivedQty: Number(r.receivedQty ?? 0),
        remark: r.remark,
      })),
    )
    toast.ok('采购单已创建')
    emit('saved')
    emit('close')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <GlassModal :open="open" title="新建采购单" subtitle="扫码加明细，到货后自动回写设备清单到货率" width="860px" @close="emit('close')">
    <div class="grid gap-3 sm:grid-cols-3">
      <GlassField label="项目" required>
        <GlassInput :model-value="projectId" :options="projOptions()" @update:model-value="projectId = String($event ?? '')" />
      </GlassField>
      <GlassField label="要求到货日">
        <GlassInput v-model="expectDate" type="date" />
      </GlassField>
      <GlassField label="供应商" required>
        <GlassInput v-model="supplierName" placeholder="供应商名称" />
      </GlassField>
    </div>

    <div class="mt-4">
      <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p class="text-[13px] font-medium text-ink-1">采购明细</p>
        <GlassButton size="sm" variant="secondary" @click="rows.push(blankRow())">添加行</GlassButton>
      </div>

      <div class="mb-2">
        <GlassInput
          v-model="scan"
          type="search"
          size="sm"
          placeholder="扫码枪扫条码 / 输物料编码后回车，自动加一行"
          @enter="scanAdd"
        />
        <p class="mt-1 text-[11.5px] text-ink-4">
          扫箱码按整箱数量带入；同一物料重复扫数量自动累加；觉得多了直接在下面改数量
        </p>
      </div>

      <div class="space-y-2">
        <div v-for="(r, i) in rows" :key="i" class="space-y-2 rounded-[16px] bg-nv-1 p-2.5">
          <div class="grid grid-cols-12 gap-2">
            <div class="col-span-12 sm:col-span-4">
              <GlassInput
                :model-value="r.bomItemId"
                :options="[{ value: '', label: '从清单选择…' }, ...bomOptions]"
                size="sm"
                @update:model-value="pickBom(i, String($event ?? ''))"
              />
            </div>
            <div class="col-span-12 sm:col-span-4">
              <GlassInput
                :model-value="r.materialId"
                :options="[{ value: '', label: '关联库存物料…' }, ...matOptions]"
                size="sm"
                placeholder="关联物料"
                @update:model-value="pickMaterial(i, String($event ?? ''))"
              />
            </div>
            <div class="col-span-12 sm:col-span-4">
              <GlassInput :model-value="r.name" size="sm" placeholder="名称" @update:model-value="patchRow(i, 'name', $event)" />
            </div>
          </div>
          <div class="grid grid-cols-12 gap-2">
            <div class="col-span-4 sm:col-span-3">
              <GlassInput :model-value="r.quantity" size="sm" type="number" placeholder="数量" @update:model-value="patchRow(i, 'quantity', Number($event ?? 0))" />
            </div>
            <div class="col-span-4 sm:col-span-3">
              <GlassInput :model-value="r.unitPrice" size="sm" type="number" placeholder="单价" @update:model-value="patchRow(i, 'unitPrice', Number($event ?? 0))" />
            </div>
            <div class="col-span-4 sm:col-span-3">
              <GlassInput :model-value="r.unit" size="sm" placeholder="单位" @update:model-value="patchRow(i, 'unit', $event)" />
            </div>
            <div class="col-span-12 sm:col-span-3">
              <GlassInput :model-value="r.spec" size="sm" placeholder="规格" @update:model-value="patchRow(i, 'spec', $event)" />
            </div>
          </div>
        </div>
      </div>
    </div>

    <template #footer>
      <div class="flex justify-end gap-2">
        <GlassButton size="sm" variant="ghost" @click="emit('close')">取消</GlassButton>
        <GlassButton size="sm" variant="primary" :loading="saving" @click="save">创建采购单</GlassButton>
      </div>
    </template>
  </GlassModal>
</template>
