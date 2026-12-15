<script setup lang="ts">
/** 项目 BOM：计划量 → 到货 / 安装 / 调试 / 验收 四率（P0-5） */
import { computed, onMounted, ref } from 'vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassProgress from '@/components/glass/GlassProgress.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassSkeleton from '@/components/glass/GlassSkeleton.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import { bomService } from '@/services/bomService'
import { useToast } from '@/composables/useToast'
import { useFormValidation, required, isPositiveNumber } from '@/composables/useFormValidation'
import { BOM_KIND } from '@/constants'
import { money, n2 } from '@/utils'
import type { BomItem, Project } from '@/models'
import { Pencil, Plus, Trash2 } from '@lucide/vue'

const props = defineProps<{ projectId: string; project: Project }>()
const toast = useToast()

const summary = ref<Awaited<ReturnType<typeof bomService.summary>> | null>(null)
const loading = ref(true)
const open = ref(false)
const form = ref<Partial<BomItem>>({})

const { errors: bomErr, markTouched: bomTouch, validate: validateBom } = useFormValidation(
  (k) => (form.value as Record<string, unknown>)?.[k],
  { name: [required('名称')], planQty: [isPositiveNumber('计划数量')] },
)

const blank = (): Partial<BomItem> => ({
  projectId: props.projectId,
  kind: 'device',
  unit: '台',
  planQty: 0,
  planPrice: 0,
  arrivedQty: 0,
  installedQty: 0,
  debuggedQty: 0,
  acceptedQty: 0,
  critical: false,
})

async function load() {
  loading.value = true
  summary.value = await bomService.summary(props.projectId)
  loading.value = false
}
onMounted(load)

function openCreate() {
  form.value = blank()
  open.value = true
}
function openEdit(b: BomItem) {
  form.value = { ...b }
  open.value = true
}

async function save() {
  const v = form.value
  if (!validateBom()) {
    toast.warn('请完善必填项')
    return
  }
  const payload = {
    ...v,
    planQty: Number(v.planQty),
    planPrice: Number(v.planPrice ?? 0),
  } as Omit<BomItem, 'id' | 'createdAt' | 'updatedAt'>
  if (v.id) {
    const { id, ...rest } = v as BomItem
    await bomService.update(id, rest)
    toast.ok('已更新')
  } else {
    await bomService.create(payload)
    toast.ok('已添加')
  }
  open.value = false
  await load()
}

async function remove(b: BomItem) {
  await bomService.remove(b.id)
  toast.info('已删除')
  await load()
}

const pct = (a: number, b: number) => (b > 0 ? n2((a / b) * 100) : 0)

const cards = computed(() => {
  const s = summary.value
  if (!s) return []
  return [
    { label: '到货率', qty: s.arrivedQty, rate: s.arrivedRate, color: '#40C8E0' },
    { label: '安装率', qty: s.installedQty, rate: s.installedRate, color: '#30D158' },
    { label: '调试率', qty: s.debuggedQty, rate: s.debuggedRate, color: '#0A84FF' },
    { label: '验收率', qty: s.acceptedQty, rate: s.acceptedRate, color: '#BF5AF2' },
  ]
})
</script>

<template>
  <div class="space-y-3">
    <GlassCard padding="lg">
      <div class="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="t-display text-[15px] font-semibold text-ink-1">设备 / 材料计划清单</h3>
          <p class="mt-0.5 text-[12.5px] text-ink-3">
            计划 {{ summary?.planQty ?? 0 }} · 计划金额 {{ money(summary?.planAmount ?? 0) }} · 四率由设备台账与施工量自动回写
          </p>
        </div>
        <GlassButton variant="primary" size="sm" @click="openCreate"><Plus class="h-4 w-4" />添加清单项</GlassButton>
      </div>

      <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div v-for="c in cards" :key="c.label" class="rounded-[16px] bg-nv-1 p-3">
          <p class="text-[11.5px] text-ink-3">{{ c.label }}</p>
          <p class="t-num mt-1 text-[20px] font-semibold leading-none" :style="{ color: c.color }">{{ c.rate }}%</p>
          <p class="t-num mt-1 text-[11px] text-ink-4">{{ c.qty }} / {{ summary?.planQty ?? 0 }}</p>
        </div>
      </div>
    </GlassCard>

    <GlassCard padding="none" radius="xl">
      <GlassSkeleton v-if="loading" :lines="5" />
      <GlassEmpty v-else-if="!summary?.items.length" text="暂无清单" hint="添加设备/材料计划数量后，四率会自动计算" />
      <div v-else class="scroll-thin overflow-x-auto">
        <table class="w-full min-w-[860px] text-[12.5px]">
          <thead>
            <tr class="border-b border-glass-line text-left text-[11.5px] text-ink-3">
              <th class="px-4 py-2.5">名称</th>
              <th class="px-4 py-2.5">类型</th>
              <th class="px-4 py-2.5 text-right">计划</th>
              <th class="px-4 py-2.5 text-right">到货</th>
              <th class="px-4 py-2.5 text-right">安装</th>
              <th class="px-4 py-2.5 text-right">调试</th>
              <th class="px-4 py-2.5 text-right">验收</th>
              <th class="w-[180px] px-4 py-2.5">安装进度</th>
              <th class="w-[64px] px-4 py-2.5"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="b in summary?.items" :key="b.id" class="border-b border-nv-line last:border-0 hover:bg-nv-1">
              <td class="px-4 py-2.5">
                <div class="flex items-center gap-1.5">
                  <span class="text-ink-1">{{ b.name }}</span>
                  <GlassBadge v-if="b.critical" label="关键" tone="risk" size="xs" />
                </div>
                <p class="text-[11px] text-ink-4">{{ [b.brand, b.model].filter(Boolean).join(' ') || '—' }}</p>
              </td>
              <td class="px-4 py-2.5 text-ink-2">{{ b.kind === 'device' ? '设备' : '材料' }}</td>
              <td class="t-num px-4 py-2.5 text-right text-ink-1">{{ b.planQty }}{{ b.unit }}</td>
              <td class="t-num px-4 py-2.5 text-right text-ink-2">{{ b.arrivedQty }}</td>
              <td class="t-num px-4 py-2.5 text-right text-ink-2">{{ b.installedQty }}</td>
              <td class="t-num px-4 py-2.5 text-right text-ink-2">{{ b.debuggedQty }}</td>
              <td class="t-num px-4 py-2.5 text-right text-ink-2">{{ b.acceptedQty }}</td>
              <td class="px-4 py-2.5">
                <GlassProgress :value="pct(b.installedQty, b.planQty)" size="thin" :tone="pct(b.installedQty, b.planQty) >= 100 ? 'ok' : 'accent'" />
                <p class="t-num mt-0.5 text-[10.5px] text-ink-4">{{ pct(b.installedQty, b.planQty) }}%</p>
              </td>
              <td class="px-4 py-2.5 text-right">
                <button class="rounded-full p-1.5 text-ink-3 transition-colors hover:bg-nv-3 hover:text-ink-1" @click="openEdit(b)">
                  <Pencil class="h-3.5 w-3.5" />
                </button>
                <button class="rounded-full p-1.5 text-ink-3 transition-colors hover:bg-risk/10 hover:text-risk" @click="remove(b)">
                  <Trash2 class="h-3.5 w-3.5" />
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </GlassCard>

    <GlassModal :open="open" :title="form.id ? '编辑清单项' : '添加清单项'" subtitle="计划数量是四率的分母" @close="open = false">
      <div class="grid gap-3 sm:grid-cols-2">
        <GlassField label="名称" required :span="2" :error="bomErr.name">
          <GlassInput :model-value="form.name" placeholder="例如：网络球型摄像机" @update:model-value="form = { ...form, name: String($event ?? '') }" @blur="bomTouch('name')" />
        </GlassField>
        <GlassField label="类型">
          <GlassInput :model-value="form.kind" :options="BOM_KIND" @update:model-value="form = { ...form, kind: $event as BomItem['kind'] }" />
        </GlassField>
        <GlassField label="单位">
          <GlassInput :model-value="form.unit" placeholder="台/个/米" @update:model-value="form = { ...form, unit: String($event ?? '') }" />
        </GlassField>
        <GlassField label="品牌">
          <GlassInput :model-value="form.brand" @update:model-value="form = { ...form, brand: String($event ?? '') }" />
        </GlassField>
        <GlassField label="型号">
          <GlassInput :model-value="form.model" @update:model-value="form = { ...form, model: String($event ?? '') }" />
        </GlassField>
        <GlassField label="计划数量" required :error="bomErr.planQty">
          <GlassInput :model-value="form.planQty" type="number" @update:model-value="form = { ...form, planQty: Number($event ?? 0) }" @blur="bomTouch('planQty')" />
        </GlassField>
        <GlassField label="计划单价（元）">
          <GlassInput :model-value="form.planPrice" type="number" @update:model-value="form = { ...form, planPrice: Number($event ?? 0) }" />
        </GlassField>
        <GlassField label="是否关键设备" :span="2">
          <GlassInput :model-value="form.critical ? 'yes' : 'no'"
            :options="[{ value: 'no', label: '否' }, { value: 'yes', label: '是（影响采购风险预警）' }]"
            @update:model-value="form = { ...form, critical: $event === 'yes' }" />
        </GlassField>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="open = false">取消</GlassButton>
        <GlassButton variant="primary" @click="save">保存</GlassButton>
      </template>
    </GlassModal>
  </div>
</template>
