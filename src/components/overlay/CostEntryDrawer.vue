<script setup lang="ts">
/**
 * 成本补录（覆盖层 → Vue 组件）
 * 三件事：补一笔 / 批量粘贴或 CSV 导入 / 按项目看预算执行率与成本结构。
 * 材料成本也能由库存出库流水自动生成（服务端 patches/cost.cjs 负责），这里只补手工支出。
 */
import { computed, onMounted, ref, watch } from 'vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassProgress from '@/components/glass/GlassProgress.vue'
import { useToast } from '@/composables/useToast'
import { useLookups } from '@/composables/useLookups'
import { costService } from '@/services/costService'
import { connectionState } from '@/data/connection'
import { enqueueCost } from '@/data/fieldQueue'
import { db } from '@/database'
import { COST_CATEGORY } from '@/constants'
import { money, n2, todayISO } from '@/utils'
import type { CostCategory, Project, ProjectCost } from '@/models'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const { ok, err } = useToast()
const { projOptions } = useLookups()

const tab = ref('one')
const tabs = [
  { value: 'one', label: '补一笔' },
  { value: 'bulk', label: '批量 / 导入' },
  { value: 'overview', label: '成本概览' },
]

const projectId = ref('')
const projects = ref<Project[]>([])
const costs = ref<ProjectCost[]>([])
const loading = ref(false)

const projectOptions = computed(() => projOptions())

async function reload() {
  loading.value = true
  const [ps, cs] = await Promise.all([db.projects.toArray(), db.costs.toArray()])
  projects.value = ps
  costs.value = cs
  if (!projectId.value) projectId.value = ps[0]?.id ?? ''
  loading.value = false
}

onMounted(() => void reload())
watch(() => props.open, (v) => { if (v) void reload() })

/* ---------------- 补一笔 ---------------- */
const form = ref({
  category: 'material' as CostCategory,
  amount: '' as string | number,
  date: todayISO(),
  title: '',
  remark: '',
})
const saving = ref(false)
/** 大额二次确认：单笔 ≥ 10 万元先弹一次，确认后才落库 */
const bigConfirm = ref<{ amount: number; category: CostCategory } | null>(null)
const BIG_AMOUNT = 100000

const categoryOptions = COST_CATEGORY.map((c) => ({ value: c.value, label: c.label }))

async function saveOne() {
  if (saving.value) return
  const amount = Number(form.value.amount)
  if (!projectId.value) return err('请选择项目')
  if (!(amount > 0)) return err('金额需大于 0')
  if (amount >= BIG_AMOUNT) {
    bigConfirm.value = { amount, category: form.value.category }
    return
  }
  await commitOne(amount)
}

async function commitOne(amount: number) {
  if (saving.value) return
  saving.value = true
  try {
    await costService.create({
      projectId: projectId.value,
      category: form.value.category,
      amount: n2(amount),
      date: form.value.date || todayISO(),
      title: form.value.title.trim() || `${COST_CATEGORY.find((c) => c.value === form.value.category)?.label ?? '成本'}补录`,
      remark: form.value.remark.trim(),
      origin: 'manual',
    } as never)
    ok('已记入成本：' + money(amount) + ' 元')
    form.value.amount = ''
    form.value.title = ''
    form.value.remark = ''
    await reload()
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    /* 断网/弱网：先存本机队列，联网后由快捷坞自动补传 */
    if (connectionState.value !== 'online' || /network|failed to fetch|fetch failed|timeout|超时|网络/i.test(msg)) {
      try {
        await enqueueCost({
          projectId: projectId.value,
          category: form.value.category,
          amount: n2(amount),
          date: form.value.date || todayISO(),
          title: form.value.title.trim() || `${COST_CATEGORY.find((c) => c.value === form.value.category)?.label ?? '成本'}补录`,
          remark: form.value.remark.trim(),
          origin: 'manual',
        })
        ok('当前离线，这笔成本已存本机，联网后自动上传')
        form.value.amount = ''
        form.value.title = ''
        form.value.remark = ''
        return
      } catch {
        /* 落本地也失败，继续走下面的报错 */
      }
    }
    err('保存失败：' + msg)
  } finally {
    saving.value = false
  }
}

/* ---------------- 批量 / CSV ---------------- */
const bulkText = ref('')
const bulkFileName = ref('')
const bulkBusy = ref(false)

const ALIAS: Record<string, CostCategory> = {
  材料: 'material', 材料费: 'material', 主材: 'material', 辅材: 'material',
  人工: 'labor', 人工费: 'labor', 工资: 'labor', 班组: 'labor',
  设备: 'device', 设备费: 'device',
  工具: 'tool', 工具费: 'tool',
  分包: 'subcontract', 外包: 'subcontract', 分包费: 'subcontract',
  交通: 'travel', 差旅: 'travel',
  住宿: 'lodging',
  运输: 'transport', 运费: 'transport', 搬运: 'transport',
  其他: 'other', 杂费: 'other',
}

function parseLine(line: string): { date: string; category?: CostCategory; amount: number; title: string } {
  const parts = line.split(/[,，\t;；|]+/).map((s) => s.trim()).filter(Boolean)
  let date = ''
  let category: CostCategory | undefined
  let amount = 0
  const texts: string[] = []
  for (const p of parts) {
    if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(p)) date = p.replace(/\//g, '-')
    else if (/^\d+(\.\d+)?$/.test(p.replace(/[¥,，\s]/g, ''))) amount = Number(p.replace(/[¥,，\s]/g, ''))
    else if (ALIAS[p]) category = ALIAS[p]
    else if (COST_CATEGORY.some((c) => c.label === p || c.value === p)) {
      category = (COST_CATEGORY.find((c) => c.label === p || c.value === p)?.value ?? 'other') as CostCategory
    } else texts.push(p)
  }
  return { date, category, amount, title: texts.join(' ') }
}

function decodeText(buf: ArrayBuffer): string {
  const u8 = new TextDecoder('utf-8').decode(buf)
  if (!u8.includes('\ufffd')) return u8
  try { return new TextDecoder('gbk').decode(buf) } catch { return u8 }
}

async function onPickFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  if (file.size > 2 * 1024 * 1024) return err('文件超过 2MB，请拆分成多个文件导入')
  const text = decodeText(await file.arrayBuffer()).replace(/^\ufeff/, '')
  let lines: string[] = text.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)
  const head = lines[0] ?? ''
  if (head && /日期|类别|金额|摘要|amount|date/i.test(head) && !/\d/.test(head)) lines = lines.slice(1)
  if (!lines.length) return err('文件里没有读到数据行')
  bulkText.value = lines.slice(0, 500).join('\n')
  bulkFileName.value = `${file.name} · ${Math.min(lines.length, 500)} 行`
  ok('已读入数据，确认无误后点「批量导入」')
  input.value = ''
}

async function saveBulk() {
  if (bulkBusy.value) return
  const lines = bulkText.value.split('\n').map((s) => s.trim()).filter(Boolean)
  if (!lines.length) return err('先把要补的行粘进来')
  if (lines.length > 500) return err('一次最多 500 行，请分批导')
  if (!projectId.value) return err('请选择这些行归属的项目')

  const rows: { projectId: string; category: CostCategory; amount: number; date: string; title: string; origin: string }[] = []
  const bad: string[] = []
  lines.forEach((line, i) => {
    const p = parseLine(line)
    if (!p.category) return bad.push(`第 ${i + 1} 行认不出类别`)
    if (!(p.amount > 0)) return bad.push(`第 ${i + 1} 行金额不合法`)
    rows.push({
      projectId: projectId.value,
      category: p.category,
      amount: n2(p.amount),
      date: p.date || todayISO(),
      title: p.title.slice(0, 60) || '历史成本补录',
      origin: 'manual',
    })
  })
  if (!rows.length) return err(bad.slice(0, 3).join('；'))

  bulkBusy.value = true
  try {
    await costService.bulkCreate(rows as never)
    ok(`导入成功 ${rows.length} 条${bad.length ? `；跳过 ${bad.length} 行` : ''}`)
    bulkText.value = ''
    bulkFileName.value = ''
    await reload()
  } catch (e) {
    err('导入失败：' + (e instanceof Error ? e.message : String(e)))
  } finally {
    bulkBusy.value = false
  }
}

/* ---------------- 概览 ---------------- */
interface Card {
  id: string
  name: string
  contract: number
  budget: number
  cost: number
  usage: number
  margin: number
}

const cards = computed<Card[]>(() =>
  projects.value.map((p) => {
    const total = costs.value.filter((c) => c.projectId === p.id).reduce((a, c) => a + c.amount, 0)
    const usage = p.budgetCost ? Math.round((total / p.budgetCost) * 1000) / 10 : 0
    const margin = p.contractAmount ? Math.round(((p.contractAmount - total) / p.contractAmount) * 1000) / 10 : 0
    return { id: p.id, name: p.name, contract: p.contractAmount ?? 0, budget: p.budgetCost ?? 0, cost: total, usage, margin }
  }),
)

const cur = computed(() => cards.value.find((c) => c.id === projectId.value))
const byCategory = computed(() => {
  const map = new Map<CostCategory, { amount: number; count: number }>()
  costs.value
    .filter((c) => !projectId.value || c.projectId === projectId.value)
    .forEach((c) => {
      const cur2 = map.get(c.category) ?? { amount: 0, count: 0 }
      map.set(c.category, { amount: cur2.amount + c.amount, count: cur2.count + 1 })
    })
  return COST_CATEGORY.filter((c) => map.has(c.value)).map((c) => ({
    label: c.label,
    color: c.color,
    amount: map.get(c.value)?.amount ?? 0,
    count: map.get(c.value)?.count ?? 0,
  }))
})
</script>

<template>
  <GlassModal :open="open" title="成本补录" subtitle="材料出库会自动记料费，这里补人工、机械、运输等实际支出" width="620px" @close="emit('close')">
    <GlassSegmented v-model="tab" :options="tabs" size="sm" class="mb-3" />

    <template v-if="tab === 'one'">
      <div class="grid gap-3 sm:grid-cols-2">
        <GlassField label="项目" required>
          <GlassInput v-model="projectId" :options="projectOptions" />
        </GlassField>
        <GlassField label="成本类别" required>
          <GlassInput v-model="form.category" :options="categoryOptions" />
        </GlassField>
        <GlassField label="金额（元）" required>
          <GlassInput v-model="form.amount" type="number" placeholder="例如 12000" />
        </GlassField>
        <GlassField label="发生日期">
          <GlassInput v-model="form.date" type="date" />
        </GlassField>
        <GlassField label="摘要" :span="2">
          <GlassInput v-model="form.title" placeholder="例如 3 号楼弱电桥架安装人工" />
        </GlassField>
        <GlassField label="备注" :span="2">
          <GlassInput v-model="form.remark" placeholder="供应商、单据号等" />
        </GlassField>
      </div>
    </template>

    <template v-else-if="tab === 'bulk'">
      <div class="grid gap-3">
        <GlassField label="这些行都属于哪个项目" required>
          <GlassInput v-model="projectId" :options="projectOptions" />
        </GlassField>
        <GlassField label="每行一条：日期 · 类别 · 金额 · 摘要" hint="逗号 / 空格 / Tab 分隔，可直接从 Excel 粘贴">
          <GlassInput
            v-model="bulkText"
            type="textarea"
            :rows="7"
            placeholder="2026-11-03,人工费,8600,机房弱电配管人工&#10;2026-11-04,运输费,1200,设备二次搬运"
          />
        </GlassField>
        <div class="flex flex-wrap items-center gap-2">
          <label class="cursor-pointer rounded-[12px] bg-nv-3 px-3 py-2 text-[12.5px] text-ink-2 hover:text-ink-1">
            选择 CSV 文件
            <input type="file" accept=".csv,.txt,.tsv,text/csv" class="hidden" @change="onPickFile" />
          </label>
          <span class="text-[11.5px] text-ink-4">{{ bulkFileName || 'Excel 里「另存为 CSV」即可，自动识别 GBK' }}</span>
        </div>
      </div>
    </template>

    <template v-else>
      <div class="grid gap-2 sm:grid-cols-2">
        <div
          v-for="c in cards"
          :key="c.id"
          class="cursor-pointer rounded-[16px] border p-3 transition-colors"
          :class="c.id === projectId ? 'border-accent/50 bg-accent/5' : 'border-glass-line-2/60 bg-nv-2/50'"
          @click="projectId = c.id"
        >
          <div class="text-[12.5px] font-medium text-ink-1">{{ c.name }}</div>
          <div class="t-num mt-1 text-[11.5px] text-ink-4">合同 {{ money(c.contract) }}</div>
          <div class="t-num text-[11.5px] text-ink-4">已发生 {{ money(c.cost) }}</div>
          <div class="mt-1.5">
            <GlassProgress :value="Math.min(100, c.usage)" :tone="c.usage >= 100 ? 'risk' : c.usage >= 80 ? 'warn' : 'accent'" size="thin" />
          </div>
          <div class="t-num mt-1 flex justify-between text-[11px] text-ink-4">
            <span>预算 {{ money(c.budget) }}</span>
            <span>执行 {{ c.usage }}%</span>
          </div>
        </div>
      </div>

      <div class="mt-3 rounded-[14px] bg-nv-2/50 p-3">
        <div class="mb-1.5 flex items-baseline justify-between">
          <b class="text-[12.5px] text-ink-1">当前项目成本结构</b>
          <span class="text-[11.5px] text-ink-4">毛利 {{ money((cur?.contract ?? 0) - (cur?.cost ?? 0)) }} · 毛利率 {{ cur?.margin ?? 0 }}%</span>
        </div>
        <div v-if="!byCategory.length" class="text-[12px] text-ink-4">还没有成本记录</div>
        <div v-for="c in byCategory" :key="c.label" class="flex items-center gap-2 py-1 text-[12px] text-ink-3">
          <span class="h-2 w-2 rounded-full" :style="{ background: c.color }" />
          <span>{{ c.label }}</span>
          <span class="text-ink-4">{{ c.count }} 笔</span>
          <b class="t-num ml-auto text-ink-1">{{ money(c.amount) }} 元</b>
        </div>
      </div>

      <p
        v-if="cur && cur.budget > 0 && cur.usage < 30"
        class="mt-2 rounded-[12px] bg-warn/10 p-2.5 text-[11.5px] leading-relaxed text-warn"
      >
        预算执行率只有 {{ cur.usage }}%（预算 {{ money(cur.budget) }}，已录 {{ money(cur.cost) }}）。大概率是实际支出没录全，
        这样算出的毛利率会虚高。建议先把材料、人工、分包票据用「批量 / 导入」补齐。
      </p>

    </template>

    <template #footer>
      <GlassButton v-if="tab === 'overview'" variant="ghost" @click="tab = 'one'">去补一笔</GlassButton>
      <GlassButton variant="ghost" @click="emit('close')">{{ tab === 'bulk' ? '取消' : '关闭' }}</GlassButton>
      <GlassButton v-if="tab === 'one'" variant="primary" :loading="saving" @click="saveOne">保存</GlassButton>
      <GlassButton v-else-if="tab === 'bulk'" variant="primary" :loading="bulkBusy" @click="saveBulk">批量导入</GlassButton>
      <GlassButton v-else variant="primary" @click="emit('close')">完成</GlassButton>
    </template>
  </GlassModal>

  <GlassModal
    :open="Boolean(bigConfirm)"
    title="确认金额"
    subtitle="这一笔金额超过 10 万元，多写一个零会导致成本与毛利整体失真，请再核对一遍"
    width="440px"
    @close="bigConfirm = null"
  >
    <p v-if="bigConfirm" class="text-[13px] leading-relaxed text-ink-2">
      即将记入
      <b class="text-ink-1">{{ COST_CATEGORY.find((c) => c.value === bigConfirm!.category)?.label ?? '成本' }}</b>
      <b class="t-num text-ink-1"> {{ money(bigConfirm.amount) }} 元</b>
      （{{ (bigConfirm.amount / 10000).toFixed(2) }} 万元）。金额对不对？
    </p>
    <template #footer>
      <GlassButton variant="ghost" @click="bigConfirm = null">返回修改</GlassButton>
      <GlassButton
        variant="primary"
        :loading="saving"
        @click="async () => { const a = bigConfirm!.amount; bigConfirm = null; await commitOne(a) }"
      >
        金额正确，保存
      </GlassButton>
    </template>
  </GlassModal>
</template>