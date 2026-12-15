<script setup lang="ts">
/** 项目成本：汇总 + 构成 + 明细台账 */
import { computed, onMounted, ref } from 'vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassStat from '@/components/glass/GlassStat.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassProgress from '@/components/glass/GlassProgress.vue'
import GlassTable from '@/components/glass/GlassTable.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import { Pencil, Plus, Trash2 } from '@lucide/vue'
import { costService, type CostSummary } from '@/services/costService'
import { useToast } from '@/composables/useToast'
import { useFormValidation, required } from '@/composables/useFormValidation'
import { COST_CATEGORY, labelOf, colorOf } from '@/constants'
import type { CostCategory, Project, ProjectCost } from '@/models'
import { money, TODAY } from '@/utils'

const props = defineProps<{ projectId: string; project: Project }>()
const toast = useToast()

const costs = ref<ProjectCost[]>([])
const summary = ref<CostSummary>({ byCategory: {} as Record<CostCategory, number>, total: 0, income: 0, profit: 0, margin: 0 })
const loading = ref(true)
const error = ref<string | null>(null)
const sheetOpen = ref(false)
const editing = ref<Partial<ProjectCost> | null>(null)

const { errors: costErr, markTouched: costTouch, validate: validateCost } = useFormValidation(
  (k) => (editing.value as Record<string, unknown>)?.[k],
  { title: [required('费用名称')] },
)

const profitTone = computed(() => (summary.value.profit >= 0 ? 'ok' : 'risk'))

const composition = computed(() =>
  COST_CATEGORY.map((c) => {
    const value = (summary.value.byCategory as Record<string, number>)[c.value] ?? 0
    const pct = summary.value.total > 0 ? (value / summary.value.total) * 100 : 0
    return { cat: c.value as CostCategory, label: c.label, value, pct }
  }).filter((x) => x.value > 0),
)

async function load() {
  loading.value = true
  error.value = null
  try {
  const [s, list] = await Promise.all([
    costService.summary(props.projectId),
    costService.byProject(props.projectId),
  ])
  summary.value = s
  costs.value = list
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    error.value = msg
    toast.error('加载失败：' + msg)
  } finally {
    loading.value = false
  }
}
onMounted(load)

function openCreate() {
  editing.value = { projectId: props.projectId, category: 'material', amount: 0, date: TODAY() }
  sheetOpen.value = true
}
function openEdit(c: ProjectCost) {
  editing.value = { ...c }
  sheetOpen.value = true
}

async function save() {
  const v = editing.value
  if (!v) return
  validateCost()
  if (!v.title?.trim()) {
    toast.warn('请填写费用名称')
    return
  }
  if (v.id) {
    const { id, ...rest } = v as ProjectCost
    await costService.update(id, rest)
    toast.ok('成本已更新')
  } else {
    await costService.create({
      projectId: props.projectId,
      category: v.category ?? 'material',
      amount: Number(v.amount ?? 0),
      date: v.date ?? TODAY(),
      title: v.title,
      remark: v.remark,
    })
    toast.ok('成本已登记')
  }
  sheetOpen.value = false
  await load()
}

async function remove(c: ProjectCost) {
  await costService.remove(c.id)
  toast.ok('成本已删除')
  await load()
}

const columns = [
  { key: 'title', label: '名称' },
  { key: 'category', label: '类别' },
  { key: 'amount', label: '金额', align: 'right' as const },
  { key: 'date', label: '日期', align: 'right' as const },
]
</script>

<template>
  <div class="space-y-3">
    <div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <GlassStat label="合同收入" :value="money(project.contractAmount)" hint="合同金额" tone="accent" />
      <GlassStat label="总成本" :value="money(summary.total)" hint="已归集成本" tone="risk" />
      <GlassStat
        label="毛利润"
        :value="money(summary.profit)"
        hint="收入 − 成本"
        :tone="profitTone"
      />
      <GlassStat label="毛利率" :value="`${summary.margin}%`" hint="毛利 / 收入" :tone="profitTone" />
    </div>

    <GlassCard title="成本构成" padding="lg">
      <GlassEmpty v-if="!composition.length" text="暂无成本归集" hint="登记成本后自动统计构成" />
      <ul v-else class="space-y-3">
        <li v-for="x in composition" :key="x.cat">
          <div class="mb-1.5 flex items-center justify-between text-[12.5px]">
            <span class="text-ink-2">{{ x.label }}</span>
            <span class="t-num text-ink-1">{{ money(x.value) }}</span>
          </div>
          <GlassProgress :value="Math.round(x.pct)" :color="colorOf(COST_CATEGORY, x.cat)" show-value :label="`${Math.round(x.pct)}%`" />
        </li>
      </ul>
    </GlassCard>

    <GlassCard padding="lg">
      <template #header>
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 class="t-display text-[15px] font-semibold text-ink-1">成本台账</h3>
            <p class="mt-0.5 text-[12.5px] text-ink-3">{{ costs.length }} 条成本明细</p>
          </div>
          <GlassButton variant="primary" size="sm" @click="openCreate">
            <Plus class="h-4 w-4" :stroke-width="2.4" />新增成本
          </GlassButton>
        </div>
      </template>

      <GlassTable :columns="columns" :rows="costs" :loading="loading" empty-text="暂无成本明细" row-key="id">
        <template #row="{ row }">
          <td class="px-4 py-3 font-medium text-ink-1">{{ row.title }}</td>
          <td class="px-4 py-3">
            <GlassBadge :label="labelOf(COST_CATEGORY, row.category)" tone="idle" size="xs" />
          </td>
          <td class="t-num px-4 py-3 text-right text-ink-1">{{ money(row.amount) }}</td>
          <td class="t-num px-4 py-3 text-right text-ink-3">{{ row.date }}</td>
        </template>
        <template #card="{ row }">
          <div class="glass flex items-center justify-between gap-3 rounded-[18px] p-3.5">
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <span class="truncate text-[13.5px] font-medium text-ink-1">{{ row.title }}</span>
                <GlassBadge :label="labelOf(COST_CATEGORY, row.category)" tone="idle" size="xs" />
              </div>
              <p class="t-num mt-1 text-[11.5px] text-ink-4">{{ row.date }}</p>
            </div>
            <div class="flex shrink-0 items-center gap-1.5">
              <span class="t-num text-[13.5px] text-ink-1">{{ money(row.amount) }}</span>
              <button
                type="button"
                class="grid h-8 w-8 place-items-center rounded-[11px] text-ink-3 transition-colors hover:bg-nv-5 hover:text-ink-1"
                @click="openEdit(row)"
              >
                <Pencil class="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                class="grid h-8 w-8 place-items-center rounded-[11px] text-ink-3 transition-colors hover:bg-risk/15 hover:text-risk"
                @click="remove(row)"
              >
                <Trash2 class="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </template>
      </GlassTable>
    </GlassCard>
  </div>

  <GlassSheet
    :open="sheetOpen"
    :title="editing?.id ? '编辑成本' : '新增成本'"
    :subtitle="project.name"
    size="auto"
    @close="sheetOpen = false"
  >
    <div v-if="editing" class="space-y-3">
      <GlassField label="费用名称" required :error="costErr.title">
        <GlassInput v-model="editing.title" placeholder="费用名称" @blur="costTouch('title')" />
      </GlassField>
      <GlassInput v-model="editing.category" type="text" :options="COST_CATEGORY" placeholder="成本类别" />
      <div class="grid grid-cols-2 gap-3">
        <GlassInput v-model="editing.amount" type="number" placeholder="金额（元）" />
        <GlassInput v-model="editing.date" type="date" placeholder="日期" />
      </div>
    </div>
    <template #footer>
      <GlassButton variant="ghost" @click="sheetOpen = false">取消</GlassButton>
      <GlassButton variant="primary" @click="save">保存</GlassButton>
    </template>
  </GlassSheet>
</template>
