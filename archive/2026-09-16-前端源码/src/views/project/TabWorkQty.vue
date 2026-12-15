<script setup lang="ts">
/** 施工量台账（P0-9）：日报里录的数量全在这里汇总，并直接驱动 BOM 已安装数量 */
import { computed, onMounted, ref } from 'vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import { workQtyService } from '@/services/workQtyService'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { useFormValidation, required, isPositiveNumber } from '@/composables/useFormValidation'
import { db } from '@/database'
import { TODAY, n2 } from '@/utils'
import type { BomItem, Project, WorkQuantity } from '@/models'
import { Plus, Trash2 } from '@lucide/vue'

const props = defineProps<{ projectId: string; project: Project }>()
const toast = useToast()
const { empOptions } = useLookups()

const list = ref<WorkQuantity[]>([])
const boms = ref<BomItem[]>([])
const loading = ref(true)
const open = ref(false)
const form = ref<Partial<WorkQuantity>>({})

const { errors: wqErr, markTouched: wqTouch, validate: validateWq } = useFormValidation(
  (k) => (form.value as Record<string, unknown>)?.[k],
  { target: [required('施工对象')], quantity: [isPositiveNumber('数量')] },
)

async function load() {
  loading.value = true
  const [l, b] = await Promise.all([workQtyService.byProject(props.projectId), db.bomItems.where('projectId').equals(props.projectId).toArray()])
  list.value = l
  boms.value = b
  loading.value = false
}
onMounted(load)

const month = TODAY().slice(0, 7)
const monthQty = computed(() => n2(list.value.filter((r) => (r.date ?? '').slice(0, 7) === month).reduce((a, r) => a + r.quantity, 0)))
const totalQty = computed(() => n2(list.value.reduce((a, r) => a + r.quantity, 0)))

/** 按施工对象汇总，直观看到「摄像机累计装了多少」 */
const grouped = computed(() => {
  const m = new Map<string, { name: string; unit: string; qty: number; planQty: number }>()
  for (const r of list.value) {
    const b = r.bomItemId ? boms.value.find((x) => x.id === r.bomItemId) : undefined
    const key = r.bomItemId ?? `t:${r.target}`
    const cur = m.get(key) ?? { name: r.target, unit: r.unit, qty: 0, planQty: b?.planQty ?? 0 }
    cur.qty += r.quantity
    m.set(key, cur)
  }
  return [...m.values()].sort((a, b) => b.qty - a.qty)
})

const bomOptions = computed(() => boms.value.map((b) => ({ value: b.id, label: `${b.name}${b.model ? ' ' + b.model : ''}（计划 ${b.planQty}${b.unit}）` })))

function openCreate() {
  form.value = { projectId: props.projectId, date: TODAY(), quantity: 1, unit: '台' }
  open.value = true
}

function pickBom(id: string) {
  const b = boms.value.find((x) => x.id === id)
  form.value = { ...form.value, bomItemId: id, target: b?.name, unit: b?.unit }
}

async function save() {
  const v = form.value
  if (!validateWq()) {
    toast.warn('请完善必填项')
    return
  }
  await workQtyService.create({
    projectId: props.projectId,
    employeeId: v.employeeId ?? '',
    date: v.date ?? TODAY(),
    bomItemId: v.bomItemId,
    target: v.target ?? '',
    unit: v.unit ?? '台',
    quantity: Number(v.quantity),
    location: v.location,
    remark: v.remark,
  })
  toast.ok('已记录，已自动累加到完成量')
  open.value = false
  await load()
}

async function remove(r: WorkQuantity) {
  await workQtyService.remove(r.id)
  toast.info('已删除，完成量已同步')
  await load()
}
</script>

<template>
  <div class="space-y-3">
    <GlassCard padding="lg">
      <div class="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="t-display text-[15px] font-semibold text-ink-1">施工量汇总</h3>
          <p class="mt-0.5 text-[12.5px] text-ink-3">
            累计 {{ totalQty }} · 本月 {{ monthQty }} · 共 {{ list.length }} 条（日报录入的施工量自动汇总到这里）
          </p>
        </div>
        <GlassButton variant="primary" size="sm" @click="openCreate"><Plus class="h-4 w-4" />补录施工量</GlassButton>
      </div>

      <GlassEmpty v-if="loading || !grouped.length" text="暂无施工量" hint="在日报里填写「安装了 20 台摄像机」，这里会自动出现" />

      <div v-else class="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        <div v-for="g in grouped" :key="g.name" class="rounded-[16px] bg-nv-1 px-3.5 py-3">
          <div class="flex items-baseline justify-between gap-2">
            <span class="truncate text-[13px] font-medium text-ink-1">{{ g.name }}</span>
            <span class="t-num shrink-0 text-[15px] font-semibold text-accent">{{ g.qty }}<span class="ml-0.5 text-[11px] text-ink-3">{{ g.unit }}</span></span>
          </div>
          <div v-if="g.planQty" class="mt-1.5 h-1.5 overflow-hidden rounded-full bg-nv-3">
            <div class="h-full rounded-full bg-accent" :style="{ width: `${Math.min(100, (g.qty / g.planQty) * 100)}%` }" />
          </div>
          <p v-if="g.planQty" class="t-num mt-1 text-[11px] text-ink-4">计划 {{ g.planQty }}{{ g.unit }} · 完成 {{ Math.round((g.qty / g.planQty) * 100) }}%</p>
        </div>
      </div>
    </GlassCard>

    <GlassCard padding="lg">
      <h3 class="mb-3 text-[14px] font-medium text-ink-1">施工量明细</h3>
      <GlassEmpty v-if="!list.length" text="暂无明细" />
      <div v-else class="overflow-x-auto">
        <table class="w-full min-w-[680px] text-[12.5px]">
          <thead>
            <tr class="text-left text-[11.5px] text-ink-3">
              <th class="pb-2 font-normal">日期</th>
              <th class="pb-2 font-normal">人员</th>
              <th class="pb-2 font-normal">施工对象</th>
              <th class="pb-2 text-right font-normal">数量</th>
              <th class="pb-2 font-normal">部位</th>
              <th class="pb-2 font-normal">来源</th>
              <th class="pb-2" />
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in list" :key="r.id" class="border-t border-glass-line/60">
              <td class="t-num py-2 text-ink-2">{{ r.date }}</td>
              <td class="py-2 text-ink-2">{{ empOptions().find((e) => e.value === r.employeeId)?.label ?? '—' }}</td>
              <td class="py-2 text-ink-1">{{ r.target }}</td>
              <td class="t-num py-2 text-right font-medium text-ink-1">{{ r.quantity }} {{ r.unit }}</td>
              <td class="py-2 text-ink-3">{{ r.location || '—' }}</td>
              <td class="py-2 text-ink-3">{{ r.reportId ? '日报' : '补录' }}</td>
              <td class="py-2 text-right">
                <button class="rounded-full p-1.5 text-ink-3 hover:bg-risk/10 hover:text-risk" @click="remove(r)">
                  <Trash2 class="h-3.5 w-3.5" />
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </GlassCard>
  </div>

  <GlassModal :open="open" title="补录施工量" width="560px" @close="open = false">
    <div class="grid gap-3 sm:grid-cols-2">
      <GlassField label="清单项" :span="2" hint="选中后自动带出名称与单位">
        <GlassInput :model-value="form.bomItemId" :options="bomOptions" @update:model-value="pickBom(String($event ?? ''))" />
      </GlassField>
      <GlassField label="施工对象" required :error="wqErr.target">
        <GlassInput :model-value="form.target" placeholder="如：摄像机" @update:model-value="form = { ...form, target: String($event ?? '') }" @blur="wqTouch('target')" />
      </GlassField>
      <GlassField label="数量" required :error="wqErr.quantity">
        <GlassInput type="number" :model-value="form.quantity" @update:model-value="form = { ...form, quantity: Number($event) || 0 }" @blur="wqTouch('quantity')" />
      </GlassField>
      <GlassField label="单位">
        <GlassInput :model-value="form.unit" @update:model-value="form = { ...form, unit: String($event ?? '') }" />
      </GlassField>
      <GlassField label="日期">
        <GlassInput type="date" :model-value="form.date" @update:model-value="form = { ...form, date: String($event ?? '') }" />
      </GlassField>
      <GlassField label="施工人员">
        <GlassInput :model-value="form.employeeId" :options="empOptions()" @update:model-value="form = { ...form, employeeId: String($event ?? '') }" />
      </GlassField>
      <GlassField label="施工部位">
        <GlassInput :model-value="form.location" @update:model-value="form = { ...form, location: String($event ?? '') }" />
      </GlassField>
    </div>
    <template #footer>
      <GlassButton variant="ghost" @click="open = false">取消</GlassButton>
      <GlassButton variant="primary" @click="save">保存</GlassButton>
    </template>
  </GlassModal>
</template>
