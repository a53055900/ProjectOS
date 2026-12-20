<script setup lang="ts">
/** 项目材料预算：模板导入 / 导出核对 + 计划→到货→安装→验收 四段看板 */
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
import { contractService } from '@/services/contractService'
import { applyBomImport, diffBom, exportBom, exportBomTemplate, parseBomFile, type BomDiff } from '@/services/bomIO'
import { useToast } from '@/composables/useToast'
import { useFormValidation, required, isPositiveNumber } from '@/composables/useFormValidation'
import { BOM_KIND } from '@/constants'
import { money, n2 } from '@/utils'
import type { BomItem, Project } from '@/models'
import { Download, Pencil, Plus, Trash2, Upload } from '@lucide/vue'
import { confirmAction } from '@/composables/useConfirm'

const props = defineProps<{ projectId: string; project: Project }>()
const toast = useToast()

const summary = ref<Awaited<ReturnType<typeof bomService.summary>> | null>(null)
const loading = ref(true)
const open = ref(false)
const form = ref<Partial<BomItem>>({})
const contractAmount = ref(0)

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
  const [s, contracts] = await Promise.all([bomService.summary(props.projectId), contractService.byProject(props.projectId)])
  summary.value = s
  contractAmount.value = contracts.filter((c) => c.status !== 'terminated').reduce((a, c) => a + (c.amount || 0), 0)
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
  const payload = { ...v, planQty: Number(v.planQty), planPrice: Number(v.planPrice ?? 0) } as Omit<BomItem, 'id' | 'createdAt' | 'updatedAt'>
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
  if (!(await confirmAction({
    title: '删除材料清单项',
    message: `「${b.name}」会从材料预算移除，已到货 / 已安装的数量记录一起消失，项目材料成本会重算。`,
    tone: 'danger',
  }))) return
  await bomService.remove(b.id)
  toast.info('已删除')
  await load()
}

const pct = (a: number, b: number) => (b > 0 ? n2((a / b) * 100) : 0)

/** 四段看板：每段给出数量、占比、和下一段的缺口 */
const stages = computed(() => {
  const s = summary.value
  if (!s) return []
  const plan = s.planQty || 0
  return [
    { key: 'plan', label: '① 计划', qty: plan, rate: plan > 0 ? 100 : 0, gap: 0, tip: '清单计划量（导入 / 录入）', color: '#8E8E93' },
    { key: 'arrive', label: '② 到货', qty: s.arrivedQty, rate: s.arrivedRate, gap: Math.max(0, plan - s.arrivedQty), tip: '到货缺口', color: '#40C8E0' },
    { key: 'install', label: '③ 安装', qty: s.installedQty, rate: s.installedRate, gap: Math.max(0, s.arrivedQty - s.installedQty), tip: '到货未安装', color: '#30D158' },
    { key: 'accept', label: '④ 验收', qty: s.acceptedQty, rate: s.acceptedRate, gap: Math.max(0, s.installedQty - s.acceptedQty), tip: '安装未验收', color: '#BF5AF2' },
  ]
})
const planAmount = computed(() => summary.value?.planAmount ?? 0)
const overdue = computed(() => (summary.value?.items ?? []).filter((b) => b.arrivedQty < b.planQty).slice(0, 5))

/* ---------------- 导入 / 导出 ---------------- */
const impOpen = ref(false)
const diff = ref<BomDiff | null>(null)
const impFileName = ref('')
const impBusy = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)

async function downloadTemplate() {
  try {
    const name = await exportBomTemplate(props.project.name)
    toast.ok(`已下载 ${name}`)
  } catch (e) {
    toast.warn(e instanceof Error ? e.message : '模版生成失败')
  }
}
async function exportCurrent() {
  if (!summary.value?.items.length) {
    toast.warn('清单为空，没什么可导出的')
    return
  }
  try {
    const name = await exportBom(props.projectId, props.project.name)
    toast.ok(`已导出 ${name}`)
  } catch (e) {
    toast.warn(e instanceof Error ? e.message : '导出失败')
  }
}
async function onFile(e: Event) {
  const input = e.target as HTMLInputElement
  const f = input.files?.[0]
  if (!f) return
  impBusy.value = true
  try {
    const rows = await parseBomFile(f)
    if (!rows.length) {
      toast.warn('没读到数据，请确认表头用了「名称 / 单位 / 计划数量」等列名')
      return
    }
    diff.value = await diffBom(props.projectId, rows)
    impFileName.value = f.name
    impOpen.value = true
  } catch (err) {
    toast.warn(err instanceof Error ? err.message : '解析失败')
  } finally {
    impBusy.value = false
    input.value = ''
  }
}
async function confirmImport() {
  if (!diff.value) return
  impBusy.value = true
  try {
    const rows = diff.value.rows.filter((r) => r.action === 'new' || r.action === 'update')
    const r = await applyBomImport(props.projectId, rows)
    toast.ok(`导入完成：新增 ${r.created} 条、更新 ${r.updated} 条`)
    impOpen.value = false
    diff.value = null
    await load()
  } catch (e) {
    toast.warn(e instanceof Error ? e.message : '导入失败')
  } finally {
    impBusy.value = false
  }
}
const ACTION_LABEL: Record<string, string> = { new: '新增', update: '更新计划量', same: '无变化', invalid: '跳过' }
</script>

<template>
  <div class="space-y-3">
    <!-- 四段看板 -->
    <GlassCard padding="lg">
      <div class="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="t-display text-[15px] font-semibold text-ink-1">材料预算 · 四段看板</h3>
          <p class="mt-0.5 text-[12px] text-ink-3">计划 → 采购到货 → 安装 → 验收，缺口一眼看清</p>
        </div>
        <div class="flex flex-wrap items-center gap-1.5">
          <GlassButton size="sm" variant="ghost" @click="downloadTemplate"><Download class="h-3.5 w-3.5" />导入模版</GlassButton>
          <label class="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-nv-2 px-3 py-1.5 text-[12px] text-ink-2 hover:bg-nv-3">
            <Upload class="h-3.5 w-3.5" />{{ impBusy ? '读取中…' : '导入 Excel' }}
            <input ref="fileInput" type="file" accept=".xlsx,.xls,.csv" class="hidden" :disabled="impBusy" @change="onFile" />
          </label>
          <GlassButton size="sm" variant="ghost" @click="exportCurrent"><Download class="h-3.5 w-3.5" />导出清单</GlassButton>
          <GlassButton size="sm" variant="primary" @click="openCreate"><Plus class="h-4 w-4" />添加</GlassButton>
        </div>
      </div>

      <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div v-for="s in stages" :key="s.key" class="rounded-[16px] bg-nv-1 p-3">
          <div class="flex items-baseline justify-between">
            <p class="text-[12px] text-ink-3">{{ s.label }}</p>
            <p class="t-num text-[12px]" :style="{ color: s.color }">{{ s.rate }}%</p>
          </div>
          <p class="t-num mt-1 text-[20px] font-semibold leading-none" :style="{ color: s.color }">{{ s.qty }}</p>
          <p class="t-num mt-1 text-[12px] text-ink-4">
            <template v-if="s.gap > 0">缺口 {{ s.gap }} · {{ s.tip }}</template>
            <template v-else>{{ s.tip }}</template>
          </p>
          <GlassProgress class="mt-1.5" :value="s.rate" size="thin" :tone="s.rate >= 100 ? 'ok' : 'accent'" />
        </div>
      </div>

      <div class="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 rounded-[14px] bg-nv-1 px-3 py-2 text-[12px] text-ink-3">
        <span>预算金额 <b class="t-num text-ink-1">{{ money(planAmount) }}</b></span>
        <span>合同额 <b class="t-num text-ink-1">{{ contractAmount ? money(contractAmount) : '未签合同' }}</b></span>
        <span v-if="contractAmount">预算占合同 <b class="t-num" :class="planAmount / contractAmount > 0.6 ? 'text-risk' : 'text-ink-1'">{{ contractAmount ? n2((planAmount / contractAmount) * 100) : 0 }}%</b></span>
        <span class="text-ink-4">四率由设备台账与施工量自动回写，导入不会覆盖</span>
      </div>

      <div v-if="overdue.length" class="mt-2 text-[12px] text-ink-4">
        还没到货：
        <span v-for="(b, i) in overdue" :key="b.id" class="text-ink-2">{{ b.name }}（差 {{ b.planQty - b.arrivedQty }}）<span v-if="i < overdue.length - 1">、</span></span>
      </div>
    </GlassCard>

    <GlassCard padding="none" radius="xl">
      <GlassSkeleton v-if="loading" :lines="5" />
      <GlassEmpty v-else-if="!summary?.items.length" text="暂无材料预算" hint="点「导入模版」下载表格批量填，或右上角逐条添加" />

      <!-- 桌面表格 -->
      <div v-else class="scroll-thin hidden overflow-x-auto sm:block">
        <table class="w-full min-w-[900px] text-[12px]">
          <thead>
            <tr class="border-b border-glass-line text-left text-[12px] text-ink-3">
              <th class="px-4 py-2.5">名称</th>
              <th class="px-4 py-2.5">类型</th>
              <th class="px-4 py-2.5 text-right">计划</th>
              <th class="px-4 py-2.5 text-right">到货</th>
              <th class="px-4 py-2.5 text-right">安装</th>
              <th class="px-4 py-2.5 text-right">调试</th>
              <th class="px-4 py-2.5 text-right">验收</th>
              <th class="w-[160px] px-4 py-2.5">安装进度</th>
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
                <p class="text-[12px] text-ink-4">{{ [b.brand, b.model, b.spec].filter(Boolean).join(' ') || '—' }}</p>
              </td>
              <td class="px-4 py-2.5 text-ink-2">{{ b.kind === 'device' ? '设备' : '材料' }}</td>
              <td class="t-num px-4 py-2.5 text-right text-ink-1">{{ b.planQty }}{{ b.unit }}</td>
              <td class="t-num px-4 py-2.5 text-right" :class="b.arrivedQty < b.planQty ? 'text-warn' : 'text-ink-2'">{{ b.arrivedQty }}</td>
              <td class="t-num px-4 py-2.5 text-right text-ink-2">{{ b.installedQty }}</td>
              <td class="t-num px-4 py-2.5 text-right text-ink-2">{{ b.debuggedQty }}</td>
              <td class="t-num px-4 py-2.5 text-right text-ink-2">{{ b.acceptedQty }}</td>
              <td class="px-4 py-2.5">
                <GlassProgress :value="pct(b.installedQty, b.planQty)" size="thin" :tone="pct(b.installedQty, b.planQty) >= 100 ? 'ok' : 'accent'" />
                <p class="t-num mt-0.5 text-[12px] text-ink-4">{{ pct(b.installedQty, b.planQty) }}%</p>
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

      <!-- 手机卡片 -->
      <div v-if="summary?.items.length" class="divide-y divide-nv-line sm:hidden">
        <div v-for="b in summary.items" :key="b.id" class="px-3.5 py-3">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <p class="truncate text-[13px] text-ink-1">{{ b.name }}<span v-if="b.critical" class="ml-1 text-[12px] text-risk">关键</span></p>
              <p class="text-[12px] text-ink-4">{{ [b.brand, b.model, b.spec].filter(Boolean).join(' ') || (b.kind === 'device' ? '设备' : '材料') }}</p>
            </div>
            <div class="flex shrink-0 gap-1">
              <button class="rounded-full bg-nv-2 px-2 py-1 text-[12px] text-ink-2" @click="openEdit(b)">编辑</button>
              <button class="rounded-full bg-nv-2 px-2 py-1 text-[12px] text-risk" @click="remove(b)">删除</button>
            </div>
          </div>
          <div class="mt-1.5 grid grid-cols-4 gap-1 text-center">
            <div><p class="text-[12px] text-ink-4">计划</p><p class="t-num text-[13px] text-ink-1">{{ b.planQty }}</p></div>
            <div><p class="text-[12px] text-ink-4">到货</p><p class="t-num text-[13px]" :class="b.arrivedQty < b.planQty ? 'text-warn' : 'text-ink-1'">{{ b.arrivedQty }}</p></div>
            <div><p class="text-[12px] text-ink-4">安装</p><p class="t-num text-[13px] text-ink-1">{{ b.installedQty }}</p></div>
            <div><p class="text-[12px] text-ink-4">验收</p><p class="t-num text-[13px] text-ink-1">{{ b.acceptedQty }}</p></div>
          </div>
        </div>
      </div>
    </GlassCard>

    <!-- 单条编辑 -->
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
        <GlassField label="规格" :span="2">
          <GlassInput :model-value="form.spec" @update:model-value="form = { ...form, spec: String($event ?? '') }" />
        </GlassField>
        <GlassField label="计划数量" required :error="bomErr.planQty">
          <GlassInput :model-value="form.planQty" type="number" @update:model-value="form = { ...form, planQty: Number($event ?? 0) }" @blur="bomTouch('planQty')" />
        </GlassField>
        <GlassField label="计划单价（元）">
          <GlassInput :model-value="form.planPrice" type="number" @update:model-value="form = { ...form, planPrice: Number($event ?? 0) }" />
        </GlassField>
        <GlassField label="是否关键设备" :span="2">
          <GlassInput
            :model-value="form.critical ? 'yes' : 'no'"
            :options="[{ value: 'no', label: '否' }, { value: 'yes', label: '是（影响采购风险预警）' }]"
            @update:model-value="form = { ...form, critical: $event === 'yes' }"
          />
        </GlassField>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="open = false">取消</GlassButton>
        <GlassButton variant="primary" @click="save">保存</GlassButton>
      </template>
    </GlassModal>

    <!-- 导入差异预览 -->
    <GlassModal :open="impOpen" title="导入预览" :subtitle="impFileName" width="760px" @close="impOpen = false">
      <div v-if="diff" class="space-y-2.5">
        <div class="flex flex-wrap items-center gap-2 text-[12px]">
          <GlassBadge :label="`新增 ${diff.add}`" tone="ok" size="xs" />
          <GlassBadge :label="`更新 ${diff.update}`" tone="accent" size="xs" />
          <GlassBadge :label="`无变化 ${diff.same}`" tone="idle" size="xs" />
          <GlassBadge v-if="diff.invalid" :label="`跳过 ${diff.invalid}`" tone="risk" size="xs" />
          <span class="text-ink-4">同名 + 同型号 + 同规格视为同一条，只更新计划数量与单价</span>
        </div>
        <div class="scroll-thin max-h-[46vh] overflow-auto rounded-[14px] bg-nv-1">
          <table class="w-full min-w-[620px] text-[12px]">
            <thead class="sticky top-0 bg-nv-2 text-left text-ink-3">
              <tr>
                <th class="px-3 py-2">行</th>
                <th class="px-3 py-2">名称</th>
                <th class="px-3 py-2">型号 / 规格</th>
                <th class="px-3 py-2 text-right">计划量</th>
                <th class="px-3 py-2 text-right">单价</th>
                <th class="px-3 py-2">处理</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in diff.rows" :key="r.line" class="border-t border-nv-line" :class="r.action === 'invalid' ? 'opacity-60' : ''">
                <td class="t-num px-3 py-1.5 text-ink-4">{{ r.line }}</td>
                <td class="px-3 py-1.5 text-ink-1">{{ r.name || '—' }}</td>
                <td class="px-3 py-1.5 text-ink-3">{{ [r.model, r.spec].filter(Boolean).join(' / ') || '—' }}</td>
                <td class="t-num px-3 py-1.5 text-right text-ink-1">
                  {{ r.planQty }}
                  <span v-if="r.action === 'update' && r.current" class="text-[12px] text-ink-4">（原 {{ r.current.planQty }}）</span>
                </td>
                <td class="t-num px-3 py-1.5 text-right text-ink-2">{{ r.planPrice }}</td>
                <td class="px-3 py-1.5">
                  <span :class="r.action === 'new' ? 'text-ok' : r.action === 'update' ? 'text-accent' : r.action === 'invalid' ? 'text-risk' : 'text-ink-4'">
                    {{ ACTION_LABEL[r.action] }}<template v-if="r.reason">（{{ r.reason }}）</template>
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="impOpen = false">取消</GlassButton>
        <GlassButton variant="primary" :disabled="impBusy || !diff || diff.add + diff.update === 0" @click="confirmImport">
          {{ impBusy ? '导入中…' : `确认导入 ${diff ? diff.add + diff.update : 0} 条` }}
        </GlassButton>
      </template>
    </GlassModal>
  </div>
</template>