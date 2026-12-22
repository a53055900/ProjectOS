<script setup lang="ts">
/**
 * 报价单 + 计件标准
 *
 * 为什么这两块放一页：报价的安装费本来就该按计件标准给，分开两个入口，
 * 业务员报价时就得凭记忆填安装费——这是竞品那套里最实用的一条经验。
 *
 * 金额口径见 services/quoteService.ts，页面只负责展示，不自己算。
 */
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassStat from '@/components/glass/GlassStat.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassSwitch from '@/components/glass/GlassSwitch.vue'
import { quoteService, rateService, quoteTemplateService, calcLine, calcQuote, calcTemplate, type QuoteTotals } from '@/services/quoteService'
import { contractService } from '@/services/contractService'
import { customerService } from '@/services/customerService'
import { materialService } from '@/services/materialService'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { usePermission } from '@/composables/usePermission'
import { TODAY, money, uid } from '@/utils'
import { cmpText } from '@/utils/sort'
import type { Quote, QuoteItem, QuoteStatus, QuoteTemplate, RateItem } from '@/models'
import {
  BadgeCheck,
  Calculator,
  Check,
  Copy,
  FileSignature,
  FileText,
  Pencil,
  Plus,
  RotateCcw,
  Ruler,
  Send,
  Trash2,
  X,
  XCircle,
} from '@lucide/vue'
import { confirmAction } from '@/composables/useConfirm'
import { friendlyRemoteError } from '@/utils/remoteError'

const router = useRouter()
const toast = useToast()
const { canEdit } = usePermission()
const { empName, projects, load: loadLookups } = useLookups()

const tab = ref<'quotes' | 'rates' | 'labor'>('quotes')
const loading = ref(true)
const quotes = ref<Quote[]>([])
const itemsByQuote = ref<Record<string, QuoteItem[]>>({})
const customers = ref<{ id: string; name: string }[]>([])
const materials = ref<{ id: string; name: string; spec?: string; unit?: string; price?: number; brand?: string }[]>([])
const rates = ref<RateItem[]>([])
const laborTpl = ref<QuoteTemplate | null>(null)
const summary = ref({ count: 0, amount: 0, won: 0, wonAmount: 0, winRate: 0 })
const keyword = ref('')
const statusFilter = ref<'all' | QuoteStatus>('all')

/* ------------------------------ 加载 ------------------------------ */
async function load() {
  loading.value = true
  await Promise.all([rateService.ensureSeed(), quoteTemplateService.ensureSeed()])
  const [qs, items, cs, ms, rs, sum, tpl] = await Promise.all([
    quoteService.list(),
    quoteService.allItems(),
    customerService.list(),
    materialService.list(),
    rateService.listSorted(),
    quoteService.summary(),
    quoteTemplateService.main(),
  ])
  quotes.value = qs.sort((a, b) => cmpText(b.date, a.date))
  const map: Record<string, QuoteItem[]> = {}
  for (const it of items) (map[it.quoteId] ??= []).push(it)
  itemsByQuote.value = map
  customers.value = cs.map((c) => ({ id: c.id, name: c.name }))
  materials.value = ms.map((m) => ({ id: m.id, name: m.name, spec: m.spec, unit: m.unit, price: m.unitPrice, brand: m.brand }))
  rates.value = rs
  summary.value = sum
  laborTpl.value = tpl
  loading.value = false
}
onMounted(load)

const STATUS: { value: QuoteStatus; label: string; tone: 'idle' | 'accent' | 'ok' | 'risk' | 'warn' }[] = [
  { value: 'draft', label: '草稿', tone: 'idle' },
  { value: 'sent', label: '已发出', tone: 'accent' },
  { value: 'accepted', label: '已成交', tone: 'ok' },
  { value: 'rejected', label: '未成交', tone: 'risk' },
  { value: 'expired', label: '已过期', tone: 'warn' },
]
const statusOf = (s: QuoteStatus) => STATUS.find((x) => x.value === s) ?? STATUS[0]!

const shown = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  return quotes.value.filter((q) => {
    if (statusFilter.value !== 'all' && q.status !== statusFilter.value) return false
    if (!kw) return true
    return [q.code, q.customerName, q.projectName].some((v) => (v ?? '').toLowerCase().includes(kw))
  })
})

const totalsOf = (q: Quote) => calcQuote(itemsByQuote.value[q.id] ?? [], q.taxFree)

/* ------------------------------ 编辑器 ------------------------------ */
const editing = ref<Quote | null>(null)
const sheetOpen = ref(false)
const draftItems = ref<QuoteItem[]>([])
const pickerOpen = ref(false)
const pickerMode = ref<'rate' | 'material'>('rate')
const contractOpen = ref(false)
const contractProjectId = ref('')
/** 合同甲方：从客户档案选，不再让人手打（手打的客户名落进合同就成了孤儿数据） */
const contractCustomer = ref('')

/** 项目只能从已有档案里选：以前这个字段漏了括号，退化成自由输入，手打项目名必然保存失败。
 *  标签带上项目编码，同名项目（不同年份重复立项目很常见）在下拉里能分得清。 */
const contractProjectOpts = computed(() => [
  { value: '', label: '— 选择一个项目 —' },
  ...projects.value.map((p) => ({ value: p.id, label: p.code ? `${p.name}（${p.code}）` : p.name })),
])
const contractCustomerOpts = computed(() => {
  const opts: { value: string; label: string }[] = []
  const seen = new Set<string>()
  const cur = (editing.value?.customerName ?? '').trim()
  if (cur) {
    const archived = customers.value.some((c) => c.name === cur)
    opts.push({ value: cur, label: archived ? cur : `${cur}（未建档，合同里只留名称）` })
    seen.add(cur)
  }
  for (const c of customers.value) {
    if (seen.has(c.name)) continue
    opts.push({ value: c.name, label: c.name })
    seen.add(c.name)
  }
  return [{ value: '', label: '— 选择一个客户 —' }, ...opts]
})

function blankItem(kind: QuoteItem['kind'] = 'device'): QuoteItem {
  return {
    id: uid('qti'),
    quoteId: editing.value?.id ?? '',
    kind,
    name: '',
    unit: kind === 'labor' ? '点' : '台',
    qty: 1,
    price: 0,
    installFee: 0,
    cost: 0,
    discount: 1,
    taxRate: 0.13,
    createdAt: '',
    updatedAt: '',
  } as QuoteItem
}

async function openNew() {
  const code = await quoteService.nextCode()
  editing.value = {
    id: '',
    code,
    customerName: '',
    projectName: '',
    date: TODAY(),
    status: 'draft',
    taxFree: false,
    totalAmount: 0,
    costAmount: 0,
    createdAt: '',
    updatedAt: '',
  } as Quote
  draftItems.value = [blankItem('device')]
  sheetOpen.value = true
}

function openEdit(q: Quote) {
  editing.value = { ...q }
  draftItems.value = (itemsByQuote.value[q.id] ?? []).map((it) => ({ ...it }))
  sheetOpen.value = true
}

const draftTotals = computed<QuoteTotals>(() => calcQuote(draftItems.value, editing.value?.taxFree ?? false))

function addRow(kind: QuoteItem['kind']) {
  draftItems.value.push(blankItem(kind))
}
function removeRow(idx: number) {
  draftItems.value.splice(idx, 1)
}

function fromRate(r: RateItem) {
  draftItems.value.push({
    ...blankItem('labor'),
    rateItemId: r.id,
    name: r.name,
    unit: r.unit,
    qty: 1,
    price: 0,
    installFee: r.price,
    cost: r.price * 0.7,
    remark: `标准工时 ${r.hours}h`,
  } as QuoteItem)
  pickerOpen.value = false
}

function fromMaterial(m: { id: string; name: string; spec?: string; unit?: string; price?: number; brand?: string }) {
  draftItems.value.push({
    ...blankItem('device'),
    materialId: m.id,
    name: m.name,
    spec: m.spec,
    brand: m.brand,
    unit: m.unit || '台',
    price: m.price ?? 0,
    cost: m.price ?? 0,
  } as QuoteItem)
  pickerOpen.value = false
}

async function saveQuote() {
  if (!editing.value) return
  if (!editing.value.customerName.trim() || !editing.value.projectName.trim()) {
    toast.warn?.('客户和项目名称要填一下')
    return
  }
  const rows = draftItems.value.filter((it) => it.name.trim())
  await quoteService.save({ ...editing.value, id: editing.value.id || undefined }, rows)
  toast.ok?.(editing.value.id ? '报价已更新' : `已保存 ${editing.value.code}`)
  sheetOpen.value = false
  await load()
}

async function duplicate(q: Quote) {
  const copy = await quoteService.duplicate(q.id)
  toast.ok?.(`已复制为 ${copy.code}`)
  await load()
  openEdit(copy)
}

async function removeQuote(q: Quote) {
  if (!(await confirmAction({
    title: '删除报价',
    message: `报价 ${q.code} 与其明细会一起删除，已据此生成的合同不受影响。`,
    tone: 'danger',
  }))) return
  await quoteService.remove(q.id)
  toast.ok?.('已删除')
  await load()
}

async function setStatus(q: Quote, s: QuoteStatus) {
  await quoteService.setStatus(q.id, s)
  toast.ok?.(`已标记为「${statusOf(s).label}」`)
  await load()
}

/* ------------------------------ 转合同 ------------------------------ */
async function openContract() {
  const q = editing.value
  // 项目和客户可能刚在别的页面建好，字典是全局缓存，开弹窗前强制刷一次，免得下拉是空的历史值
  await loadLookups(true)
  customers.value = (await customerService.list()).map((c) => ({ id: c.id, name: c.name }))
  contractProjectId.value = q?.projectId ?? ''
  // 报价阶段项目多半还没建档，但若名字恰好对得上，先替用户选好
  if (!contractProjectId.value && q?.projectName) {
    const hit = projects.value.find((p) => p.name.trim() === q.projectName.trim())
    if (hit) contractProjectId.value = hit.id
  }
  contractCustomer.value = (q?.customerName ?? '').trim()
  contractOpen.value = true
}

async function toContract() {
  const q = editing.value
  if (!q) return
  if (!projects.value.length) {
    toast.warn?.('还没有项目档案，先去「项目」页新建一个再转合同')
    return
  }
  // 按表单顺序校验：客户在前，先把甲方确定下来
  const customerName = contractCustomer.value.trim()
  if (!customerName) {
    toast.warn?.('先选客户，合同要写甲方')
    return
  }
  const proj = projects.value.find((p) => p.id === contractProjectId.value)
  if (!proj) {
    toast.warn?.('再选项目，合同要挂在项目上')
    return
  }
  const code = await contractService.nextCode()
  const totals = draftTotals.value
  try {
    const created = await contractService.create({
      projectId: proj.id,
      code,
      name: proj.name,
      customerId: customers.value.find((c) => c.name === customerName)?.id,
      customerName,
      amount: totals.total,
      signDate: TODAY(),
      status: 'draft',
      attachmentIds: [],
      remark: `由报价 ${q.code} 转入`,
    })
    await quoteService.save({ ...q, status: 'accepted', contractId: created.id }, draftItems.value.filter((it) => it.name.trim()))
    toast.ok?.(`已生成合同 ${code}`)
    contractOpen.value = false
    sheetOpen.value = false
    await load()
    router.push('/contracts')
  } catch (e) {
    // 只弹「重试」等于没说：把服务端给的原因原样告诉用户
    toast.err?.('生成合同失败', friendlyRemoteError(e))
  }
}

/* ------------------------------ 计件标准维护 ------------------------------ */
async function saveRate(r: RateItem, patch: Partial<RateItem>) {
  await rateService.update(r.id, { ...patch, builtin: r.builtin } as Partial<RateItem>)
  await load()
}

const rateGroups = computed(() => {
  const map = new Map<string, RateItem[]>()
  for (const r of rates.value) {
    const arr = map.get(r.category) ?? []
    arr.push(r)
    map.set(r.category, arr)
  }
  return [...map.entries()].map(([category, items]) => ({ category, items }))
})

/* ------------------------------ 施工工费模板（防爆工费表） ------------------------------ */
const laborEditing = ref(false)
/** 编辑副本：始终是对象，模板里可以直接 v-model，只有点保存才写库 */
const laborDraft = ref<QuoteTemplate>(emptyTpl())
const laborBusy = ref(false)

function emptyTpl(): QuoteTemplate {
  return {
    id: '', name: '', kind: 'labor', company: '',
    lines: [], fees: [], taxRate: 0.09, terms: [],
    createdAt: '', updatedAt: '',
  }
}

/** 展示用数据：编辑态看草稿，只读态看已存版本（都保证非空，模板不必到处判空） */
const laborView = computed<QuoteTemplate>(() => (laborEditing.value ? laborDraft.value : laborTpl.value ?? emptyTpl()))
const laborTotals = computed(() => calcTemplate(laborView.value))
/** 单价按元显示，不带「万」，带千分位 */
const fmtPrice = (v: unknown) => (Number(v) || 0).toLocaleString('zh-CN', { maximumFractionDigits: 2 })
/** 费率显示：0.05 → 5 */
const pctOf = (v: unknown) => Math.round((Number(v) || 0) * 10000) / 100
/** 百分比输入回写：5 → 0.05 */
function setPct(target: { rate: number }, v: unknown) { target.rate = (Number(v) || 0) / 100 }
function setTaxPct(v: unknown) { laborDraft.value.taxRate = (Number(v) || 0) / 100 }

function cloneTpl(t: QuoteTemplate): QuoteTemplate {
  return JSON.parse(JSON.stringify(t)) as QuoteTemplate
}

function startEditLabor() {
  if (!laborTpl.value) return
  laborDraft.value = cloneTpl(laborTpl.value)
  laborEditing.value = true
}

function cancelEditLabor() {
  laborEditing.value = false
}

async function saveLabor() {
  const t = laborDraft.value
  if (!t.id) return
  if (!t.name.trim()) {
    toast.warn?.('模板名称不能为空')
    return
  }
  const bad = t.lines.find((l) => !l.name.trim() || Number(l.price) < 0 || !Number.isFinite(Number(l.price)))
  if (bad) {
    toast.warn?.(`「${bad.name || '未命名分项'}」名称或单价不对`)
    return
  }
  laborBusy.value = true
  try {
    await quoteTemplateService.saveTemplate(t)
    laborEditing.value = false
    await load()
    toast.ok?.('工费表已保存')
  } finally {
    laborBusy.value = false
  }
}

async function restoreLabor() {
  const t = laborTpl.value
  if (!t) return
  if (
    !(await confirmAction({
      title: '还原为标准表',
      message: `会把「${t.name}」的分项、取费、税金、条款全部恢复成内置标准，你改过的内容不保留。`,
      tone: 'danger',
    }))
  ) return
  laborBusy.value = true
  try {
    await quoteTemplateService.restoreBuiltin(t.id)
    laborEditing.value = false
    await load()
    toast.ok?.('已还原为标准表')
  } finally {
    laborBusy.value = false
  }
}

function addLaborLine() {
  laborDraft.value.lines.push({ name: '', unit: '项', price: 0, content: '' })
}
function removeLaborLine(i: number) {
  laborDraft.value.lines.splice(i, 1)
}
function addLaborFee() {
  laborDraft.value.fees.push({ name: '', rate: 0 })
}
function removeLaborFee(i: number) {
  laborDraft.value.fees.splice(i, 1)
}
function setTerm(i: number, v: unknown) {
  laborDraft.value.terms[i] = String(v)
}
function addTerm() {
  laborDraft.value.terms.push('')
}
function removeTerm(i: number) {
  laborDraft.value.terms.splice(i, 1)
}

/** 把整张工费表摊成一份新报价单：单价进「安装费/件」，业务员只需填客户和数量 */
async function laborToQuote() {
  const t = laborTpl.value
  if (!t) return
  const code = await quoteService.nextCode()
  editing.value = {
    id: '',
    code,
    customerName: '',
    projectName: t.name.replace(/分项报价表$/, '').trim() || t.name,
    date: TODAY(),
    status: 'draft',
    taxFree: false,
    totalAmount: 0,
    costAmount: 0,
    createdAt: '',
    updatedAt: '',
  } as Quote
  draftItems.value = quoteTemplateService.toQuoteItems(t, '', { uid })
  sheetOpen.value = true
  toast.ok?.('已按工费表带入明细，填上客户和数量就能存')
}

const DISCOUNT_OPTS = [
  { value: '1', label: '100%' },
  { value: '0.95', label: '95%' },
  { value: '0.9', label: '90%' },
  { value: '0.85', label: '85%' },
  { value: '0.8', label: '80%' },
]
const TAX_OPTS = [
  { value: '0.13', label: '13%' },
  { value: '0.09', label: '9%' },
  { value: '0.06', label: '6%' },
  { value: '0.03', label: '3%' },
  { value: '0', label: '0%' },
]
</script>

<template>
  <div class="page-surface anim-in">
    <PageHeader title="报价与计件" subtitle="先报价、再签合同；安装费按计件标准走" :icon="FileText" />

    <div class="mb-3 flex flex-wrap items-center gap-2">
      <div class="flex w-fit items-center gap-1 rounded-full bg-nv-2/70 p-1">
        <button
          v-for="t in [{ id: 'quotes', label: '报价单' }, { id: 'rates', label: '计件标准' }, { id: 'labor', label: '防爆工费' }]"
          :key="t.id"
          type="button"
          class="rounded-full px-3.5 py-2 text-[12px] transition-all"
          :class="tab === t.id ? 'tab-pill-active font-medium text-ink-1' : 'text-ink-3 hover:text-ink-1'"
          @click="tab = t.id as 'quotes' | 'rates' | 'labor'"
        >
          {{ t.label }}
        </button>
      </div>
      <GlassButton v-if="canEdit('contract') && tab === 'quotes'" tone="accent" size="sm" @click="openNew">
        <Plus class="mr-1 h-4 w-4" />新建报价
      </GlassButton>
    </div>

    <template v-if="tab === 'quotes'">
      <div class="mb-3 grid grid-cols-2 gap-3 xl:grid-cols-4">
        <GlassStat label="报价单" :value="summary.count" unit="份" tone="accent" :icon="FileText" />
        <GlassStat label="报价总额" :value="money(summary.amount, true)" tone="teal" :icon="Calculator" />
        <GlassStat label="已成交额" :value="money(summary.wonAmount, true)" tone="ok" :icon="BadgeCheck" hint="按已成交报价累计" />
        <GlassStat label="成交率" :value="summary.winRate" unit="%" tone="violet" :icon="Ruler" hint="已成交 ÷ 已表态" />
      </div>

      <GlassCard padding="md">
        <div class="mb-2 flex flex-wrap items-center gap-2">
          <GlassInput v-model="keyword" type="search" placeholder="搜客户 / 项目 / 单号" size="sm" class="w-52" />
          <div class="flex flex-wrap gap-1">
            <button
              v-for="s in [{ value: 'all', label: '全部' }, ...STATUS]"
              :key="s.value"
              type="button"
              class="rounded-full px-2.5 py-1.5 text-[12px] transition-colors"
              :class="statusFilter === s.value ? 'bg-accent/15 text-accent' : 'text-ink-3 hover:bg-nv-3'"
              @click="statusFilter = s.value as 'all' | QuoteStatus"
            >
              {{ s.label }}
            </button>
          </div>
        </div>

        <div v-if="loading" class="py-8 text-center text-[12px] text-ink-3">加载中…</div>
        <GlassEmpty v-else-if="!shown.length" compact text="还没有报价单，点右上角「新建报价」开始" />
        <ul v-else class="grid gap-1.5">
          <li v-for="q in shown" :key="q.id">
            <div class="flex flex-wrap items-center gap-2 rounded-[12px] px-2 py-2 transition-colors hover:bg-nv-3">
              <button type="button" class="min-w-0 flex-1 text-left" @click="openEdit(q)">
                <span class="flex items-center gap-2">
                  <span class="t-num text-[12px] text-ink-4">{{ q.code }}</span>
                  <GlassBadge :label="statusOf(q.status).label" :tone="statusOf(q.status).tone" size="xs" :dot="false" />
                  <span class="truncate text-[13px] font-medium text-ink-1">{{ q.customerName }} · {{ q.projectName }}</span>
                </span>
                <span class="mt-0.5 block text-[12px] text-ink-4">
                  {{ q.date }} 报价 · {{ empName(q.ownerId) || '未填报价人' }} · 成本 {{ money(totalsOf(q).costTotal, true) }} · 毛利 {{ totalsOf(q).profitRate }}%
                </span>
              </button>
              <span class="t-num shrink-0 text-[14px] font-semibold text-ink-1">{{ money(totalsOf(q).total, true) }}</span>
              <div v-if="canEdit('contract')" class="flex shrink-0 items-center gap-1">
                <button v-if="q.status === 'draft'" type="button" class="rounded-full px-2 py-1 text-[12px] text-accent hover:bg-accent/10" @click="setStatus(q, 'sent')">
                  <Send class="mr-0.5 inline h-3 w-3" />发出
                </button>
                <button v-if="q.status === 'sent'" type="button" class="rounded-full px-2 py-1 text-[12px] text-ok hover:bg-ok/10" @click="setStatus(q, 'accepted')">
                  <BadgeCheck class="mr-0.5 inline h-3 w-3" />成交
                </button>
                <button v-if="q.status === 'sent'" type="button" class="rounded-full px-2 py-1 text-[12px] text-risk hover:bg-risk/10" @click="setStatus(q, 'rejected')">
                  <XCircle class="mr-0.5 inline h-3 w-3" />未成交
                </button>
                <button type="button" class="rounded-full p-1 text-ink-3 hover:bg-nv-4" title="复制" @click="duplicate(q)">
                  <Copy class="h-3.5 w-3.5" />
                </button>
                <button type="button" class="rounded-full p-1 text-ink-3 hover:bg-risk/10 hover:text-risk" title="删除" @click="removeQuote(q)">
                  <Trash2 class="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </li>
        </ul>
      </GlassCard>
    </template>

    <!-- 计件标准 -->
    <template v-else-if="tab === 'rates'">
      <GlassCard padding="md" subtitle="行业参考标准，可改；报价时按点位带入安装费">
        <div class="grid gap-4 lg:grid-cols-2">
          <div v-for="g in rateGroups" :key="g.category">
            <p class="mb-1.5 text-[12px] font-medium text-ink-2">{{ g.category }}</p>
            <div class="grid gap-1">
              <div
                v-for="r in g.items"
                :key="r.id"
                class="grid grid-cols-2 items-center gap-x-2 gap-y-1.5 rounded-[12px] px-1.5 py-2 hover:bg-nv-3 sm:grid-cols-[minmax(0,1fr)_auto_84px_104px] sm:gap-y-1 sm:py-1"
              >
                <span class="col-span-2 min-w-0 truncate text-[12px] text-ink-1 sm:col-span-1">
                  {{ r.name }}<span class="ml-1 text-[12px] text-ink-4">/{{ r.unit }}</span>
                </span>
                <div class="min-w-0">
                  <GlassInput
                    :model-value="r.hours"
                    type="number"
                    size="sm"
                    suffix="h"
                    @update:model-value="(v) => saveRate(r, { hours: Number(v) || 0 })"
                  />
                </div>
                <div class="min-w-0">
                  <GlassInput
                    :model-value="r.price"
                    type="number"
                    size="sm"
                    suffix="元"
                    @update:model-value="(v) => saveRate(r, { price: Number(v) || 0 })"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </GlassCard>
    </template>

    <!-- 防爆工费表：整张表默认只读，点「编辑」才进可改状态 -->
    <template v-else>
      <GlassCard v-if="!laborTpl && !laborEditing" padding="md">
        <GlassEmpty compact text="工费表还没初始化，刷新页面会写入内置的防爆工费标准" />
      </GlassCard>

      <GlassCard v-else padding="md">
        <div class="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div class="min-w-0 flex-1">
            <div v-if="laborEditing" class="grid gap-2 sm:max-w-lg">
              <GlassInput v-model="laborDraft.name" size="sm" placeholder="表名，如：防爆监控项目施工工费分项报价表" />
              <GlassInput v-model="laborDraft.company" size="sm" placeholder="报价单位" />
            </div>
            <template v-else>
              <p class="break-words text-[14px] font-semibold leading-snug text-ink-1">{{ laborView.name }}</p>
              <p class="mt-0.5 text-[12px] text-ink-4">
                {{ laborView.company || '未填报价单位' }} · 金额单位：人民币元 · {{ TODAY() }}
              </p>
            </template>
          </div>
          <div class="flex flex-wrap items-center gap-1.5 sm:shrink-0 sm:justify-end">
            <template v-if="laborEditing">
              <GlassButton size="sm" :disabled="laborBusy" @click="cancelEditLabor">
                <X class="mr-1 h-3.5 w-3.5" />取消
              </GlassButton>
              <GlassButton tone="accent" size="sm" :disabled="laborBusy" @click="saveLabor">
                <Check class="mr-1 h-3.5 w-3.5" />保存
              </GlassButton>
            </template>
            <template v-else-if="canEdit('contract')">
              <GlassButton size="sm" @click="laborToQuote">
                <FileText class="mr-1 h-3.5 w-3.5" />带入报价单
              </GlassButton>
              <GlassButton size="sm" :disabled="laborBusy" @click="restoreLabor">
                <RotateCcw class="mr-1 h-3.5 w-3.5" />还原标准
              </GlassButton>
              <GlassButton tone="accent" size="sm" @click="startEditLabor">
                <Pencil class="mr-1 h-3.5 w-3.5" />编辑
              </GlassButton>
            </template>
          </div>
        </div>

        <!-- 分项工费 -->
        <div class="mt-3 border-t border-glass-line-2/50 pt-3">
          <div
            v-if="!laborEditing"
            class="mb-1 hidden items-center gap-2 px-1.5 text-[11px] text-ink-4 sm:grid sm:grid-cols-[28px_minmax(0,1.5fr)_52px_92px_minmax(0,1.6fr)]"
          >
            <span>序号</span><span>施工分项</span><span>单位</span><span>综合单价</span><span>工作内容与说明</span>
          </div>
          <ul class="grid gap-0.5">
            <template v-if="laborEditing">
              <li v-for="(l, i) in laborDraft.lines" :key="'ed' + i" class="grid gap-1.5 rounded-[10px] bg-nv-1 p-2">
                <div class="flex items-start gap-1.5">
                  <span class="t-num w-5 shrink-0 pt-2 text-[11px] text-ink-4">{{ i + 1 }}</span>
                  <GlassInput v-model="l.name" size="sm" placeholder="分项名称" class="min-w-0 flex-1" />
                  <button
                    type="button"
                    class="mt-1.5 shrink-0 rounded-full p-1 text-ink-4 hover:bg-risk/10 hover:text-risk"
                    title="删除这一行"
                    @click="removeLaborLine(i)"
                  >
                    <Trash2 class="h-3.5 w-3.5" />
                  </button>
                </div>
                <div class="grid grid-cols-[88px_minmax(0,1fr)] gap-1.5 pl-6 sm:grid-cols-[96px_180px]">
                  <GlassInput v-model="l.unit" size="sm" placeholder="单位" />
                  <GlassInput v-model="l.price" type="number" size="sm" suffix="元" placeholder="综合单价" />
                </div>
                <div class="pl-6">
                  <GlassInput v-model="l.content" size="sm" placeholder="工作内容与计费说明" />
                </div>
              </li>
            </template>
            <template v-else>
              <li
                v-for="(l, i) in laborView.lines"
                :key="'rd' + i"
                class="grid grid-cols-[20px_minmax(0,1fr)_auto] items-baseline gap-x-2 px-1.5 py-2 hover:bg-nv-3/40 sm:grid-cols-[28px_minmax(0,1.5fr)_52px_92px_minmax(0,1.6fr)] sm:items-center"
              >
                <span class="t-num text-[11px] text-ink-4">{{ i + 1 }}</span>
                <span class="min-w-0 text-[12.5px] leading-snug text-ink-1">
                  {{ l.name }}<span class="text-[11px] text-ink-4 sm:hidden"> /{{ l.unit }}</span>
                </span>
                <span class="hidden text-[12px] text-ink-3 sm:block">{{ l.unit }}</span>
                <span class="t-num text-right text-[13px] font-semibold text-ink-1 sm:text-left">{{ fmtPrice(l.price) }}</span>
                <p class="col-span-3 mt-0.5 text-[11.5px] leading-relaxed text-ink-4 sm:col-span-1 sm:mt-0">{{ l.content }}</p>
              </li>
            </template>
          </ul>
          <div v-if="laborEditing" class="mt-1.5">
            <GlassButton size="sm" @click="addLaborLine"><Plus class="mr-1 h-3.5 w-3.5" />加分项</GlassButton>
          </div>
        </div>

        <!-- 取费 + 税金 + 合计 -->
        <div class="mt-3 rounded-[14px] bg-nv-1 p-3">
          <p class="mb-1.5 text-[12px] font-medium text-ink-2">取费（基数＝分项工费小计）</p>
          <div class="grid gap-1">
            <template v-if="laborEditing">
              <div v-for="(f, i) in laborDraft.fees" :key="'fe' + i" class="flex items-center gap-2">
                <GlassInput v-model="f.name" size="sm" placeholder="取费项名称" class="min-w-0 flex-1" />
                <div class="w-24 shrink-0">
                  <GlassInput
                    :model-value="pctOf(f.rate)"
                    type="number"
                    size="sm"
                    suffix="%"
                    @update:model-value="(v) => setPct(f, v)"
                  />
                </div>
                <button
                  type="button"
                  class="shrink-0 rounded-full p-1 text-ink-4 hover:bg-risk/10 hover:text-risk"
                  title="删除这个取费项"
                  @click="removeLaborFee(i)"
                >
                  <Trash2 class="h-3.5 w-3.5" />
                </button>
              </div>
            </template>
            <template v-else>
              <div v-for="(f, i) in laborView.fees" :key="'fr' + i" class="flex items-center gap-2">
                <span class="min-w-0 flex-1 text-[12px] text-ink-2">{{ f.name }}</span>
                <span class="t-num w-14 shrink-0 text-right text-[12px] text-ink-3">{{ pctOf(f.rate) }}%</span>
                <span class="t-num w-24 shrink-0 text-right text-[12px] text-ink-1">{{ money(laborTotals.feeRows[i]?.amount ?? 0) }}</span>
              </div>
            </template>
          </div>
          <div v-if="laborEditing" class="mt-1.5 flex items-center gap-1.5">
            <GlassButton size="sm" @click="addLaborFee"><Plus class="mr-1 h-3.5 w-3.5" />加取费项</GlassButton>
            <span class="ml-1 text-[11px] text-ink-4">增值税</span>
            <div class="w-24">
              <GlassInput :model-value="pctOf(laborDraft.taxRate)" type="number" size="sm" suffix="%" @update:model-value="setTaxPct" />
            </div>
          </div>

          <div class="mt-2 grid gap-1 border-t border-glass-line-2/50 pt-2">
            <div class="flex items-center justify-between text-[12px]">
              <span class="text-ink-4">分项工费小计</span>
              <span class="t-num text-ink-1">{{ money(laborTotals.lineTotal) }}</span>
            </div>
            <div class="flex items-center justify-between text-[12px]">
              <span class="text-ink-4">取费合计</span>
              <span class="t-num text-ink-1">{{ money(laborTotals.feeTotal) }}</span>
            </div>
            <div class="flex items-center justify-between text-[12px]">
              <span class="text-ink-4">不含税合计</span>
              <span class="t-num text-ink-1">{{ money(laborTotals.netTotal) }}</span>
            </div>
            <div class="flex items-center justify-between text-[12px]">
              <span class="text-ink-4">增值税（{{ pctOf(laborView.taxRate) }}%）</span>
              <span class="t-num text-warn">{{ money(laborTotals.tax) }}</span>
            </div>
            <div class="flex items-center justify-between">
              <span class="text-[12px] font-medium text-ink-2">含税总计</span>
              <span class="t-num text-[16px] font-semibold text-accent">{{ money(laborTotals.gross) }}</span>
            </div>
          </div>
          <p class="mt-1.5 text-[11px] leading-relaxed text-ink-4">
            按每项 1 个单位测算。实际结算：实测数量 × 上表单价 = 分项小计，再按上表费率取费、计税。
          </p>
        </div>

        <!-- 条款 -->
        <div class="mt-3 border-t border-glass-line-2/50 pt-3">
          <p class="mb-1.5 text-[12px] font-medium text-ink-2">报价说明与条款</p>
          <ol class="grid gap-1">
            <template v-if="laborEditing">
              <li v-for="(t, i) in laborDraft.terms" :key="'te' + i" class="flex items-start gap-1.5 text-[11.5px] leading-relaxed text-ink-3">
                <span class="t-num w-4 shrink-0">{{ i + 1 }}.</span>
                <GlassInput
                  :model-value="t"
                  size="sm"
                  placeholder="条款内容"
                  class="min-w-0 flex-1"
                  @update:model-value="(v) => setTerm(i, v)"
                />
                <button
                  type="button"
                  class="shrink-0 rounded-full p-1 text-ink-4 hover:bg-risk/10 hover:text-risk"
                  title="删除这条"
                  @click="removeTerm(i)"
                >
                  <Trash2 class="h-3.5 w-3.5" />
                </button>
              </li>
            </template>
            <template v-else>
              <li v-for="(t, i) in laborView.terms" :key="'tr' + i" class="flex items-start gap-1.5 text-[11.5px] leading-relaxed text-ink-3">
                <span class="t-num w-4 shrink-0">{{ i + 1 }}.</span>
                <span class="min-w-0 flex-1">{{ t }}</span>
              </li>
            </template>
          </ol>
          <div v-if="laborEditing" class="mt-1.5">
            <GlassButton size="sm" @click="addTerm"><Plus class="mr-1 h-3.5 w-3.5" />加条款</GlassButton>
          </div>
        </div>
      </GlassCard>
    </template>

    <!-- 报价编辑 -->
    <GlassSheet :open="sheetOpen" :title="editing?.id ? `编辑 ${editing?.code}` : `新建报价 ${editing?.code ?? ''}`" size="full" @close="sheetOpen = false">
      <div v-if="editing" class="grid gap-3">
        <div class="grid gap-3 sm:grid-cols-2">
          <GlassField label="客户" required>
            <GlassInput v-model="editing.customerName" placeholder="直接输入，或点下面的客户快速填入" />
            <div v-if="customers.length" class="mt-1 flex flex-wrap gap-1">
              <button
                v-for="c in customers"
                :key="c.id"
                type="button"
                class="rounded-full bg-nv-2 px-2 py-0.5 text-[12px] text-ink-3 hover:bg-nv-4 hover:text-ink-1"
                @click="editing.customerName = c.name"
              >
                {{ c.name }}
              </button>
            </div>
          </GlassField>
          <GlassField label="项目名称" required>
            <GlassInput v-model="editing.projectName" placeholder="如：XX 园区弱电工程" />
          </GlassField>
          <GlassField label="报价日期">
            <GlassInput v-model="editing.date" type="date" />
          </GlassField>
          <GlassField label="有效期至">
            <GlassInput v-model="editing.validUntil" type="date" />
          </GlassField>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 rounded-[14px] bg-nv-1 px-3 py-2">
          <label class="flex items-center gap-2 text-[12px] text-ink-2">
            <GlassSwitch v-model="editing.taxFree" />
            不含税报价（整单税额为 0）
          </label>
          <div class="flex gap-1.5">
            <GlassButton size="sm" @click="addRow('device')">+ 设备行</GlassButton>
            <GlassButton size="sm" @click="(pickerMode = 'rate'), (pickerOpen = true)">+ 计件行</GlassButton>
            <GlassButton size="sm" @click="(pickerMode = 'material'), (pickerOpen = true)">+ 从物料选</GlassButton>
          </div>
        </div>

        <!-- 明细行：一张卡一行，抽屉窄也能填 -->
        <div class="grid gap-2">
          <div v-for="(it, idx) in draftItems" :key="it.id" class="rounded-[14px] border border-glass-line-2/60 bg-nv-1 p-2.5">
            <div class="flex items-start gap-1.5">
              <div class="min-w-0 flex-1">
                <GlassInput v-model="it.name" size="sm" placeholder="名称（设备型号 / 施工点位）" />
              </div>
              <span class="t-num shrink-0 pt-2 text-[13px] font-medium text-ink-1">{{ money(calcLine(it, editing.taxFree).total, true) }}</span>
              <button type="button" class="mt-1 shrink-0 rounded-full p-1 text-ink-4 hover:bg-risk/10 hover:text-risk" @click="removeRow(idx)">
                <Trash2 class="h-3.5 w-3.5" />
              </button>
            </div>
            <div class="mt-1.5 grid grid-cols-2 gap-1.5 min-[400px]:grid-cols-3 sm:grid-cols-4">
              <div>
                <p class="mb-0.5 pl-1 text-[12px] text-ink-4">单位</p>
                <GlassInput v-model="it.unit" size="sm" />
              </div>
              <div>
                <p class="mb-0.5 pl-1 text-[12px] text-ink-4">数量</p>
                <GlassInput v-model="it.qty" type="number" size="sm" />
              </div>
              <div>
                <p class="mb-0.5 pl-1 text-[12px] text-ink-4">报价单价</p>
                <GlassInput v-model="it.price" type="number" size="sm" />
              </div>
              <div>
                <p class="mb-0.5 pl-1 text-[12px] text-ink-4">安装费/件</p>
                <GlassInput v-model="it.installFee" type="number" size="sm" />
              </div>
              <div>
                <p class="mb-0.5 pl-1 text-[12px] text-ink-4">成本单价</p>
                <GlassInput v-model="it.cost" type="number" size="sm" />
              </div>
              <div>
                <p class="mb-0.5 pl-1 text-[12px] text-ink-4">折扣</p>
                <GlassInput :model-value="String(it.discount ?? 1)" :options="DISCOUNT_OPTS" size="sm" @update:model-value="(v) => (it.discount = Number(v) || 1)" />
              </div>
              <div>
                <p class="mb-0.5 pl-1 text-[12px] text-ink-4">税率</p>
                <GlassInput :model-value="String(it.taxRate ?? 0)" :options="TAX_OPTS" size="sm" @update:model-value="(v) => (it.taxRate = Number(v) || 0)" />
              </div>
              <div v-if="it.remark">
                <p class="mb-0.5 pl-1 text-[12px] text-ink-4">备注</p>
                <p class="truncate pt-2 text-[12px] text-ink-3">{{ it.remark }}</p>
              </div>
            </div>
          </div>
          <GlassEmpty v-if="!draftItems.length" compact text="还没有明细行，用上面的按钮加一行" />
        </div>

        <!-- 合计 -->
        <div class="grid gap-2 rounded-[14px] bg-nv-1 p-3 sm:grid-cols-3">
          <div>
            <p class="text-[12px] text-ink-4">设备合计</p>
            <p class="t-num text-[14px] text-ink-1">{{ money(draftTotals.deviceTotal, true) }}</p>
          </div>
          <div>
            <p class="text-[12px] text-ink-4">折扣金额</p>
            <p class="t-num text-[14px] text-warn">{{ money(draftTotals.discountAmount, true) }}</p>
          </div>
          <div>
            <p class="text-[12px] text-ink-4">税额合计</p>
            <p class="t-num text-[14px] text-ink-1">{{ money(draftTotals.taxTotal, true) }}</p>
          </div>
          <div>
            <p class="text-[12px] text-ink-4">报价总额</p>
            <p class="t-num text-[18px] font-semibold text-accent">{{ money(draftTotals.total, true) }}</p>
          </div>
          <div>
            <p class="text-[12px] text-ink-4">成本合计</p>
            <p class="t-num text-[14px] text-ink-2">{{ money(draftTotals.costTotal, true) }}</p>
          </div>
          <div>
            <p class="text-[12px] text-ink-4">毛利 / 利润率</p>
            <p class="t-num text-[14px]" :class="draftTotals.profit >= 0 ? 'text-ok' : 'text-risk'">
              {{ money(draftTotals.profit, true) }} · {{ draftTotals.profitRate }}%
            </p>
          </div>
        </div>
      </div>

      <template #footer>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <GlassButton v-if="editing?.id && canEdit('contract')" size="sm" @click="openContract">
            <FileSignature class="mr-1 h-4 w-4" />转合同
          </GlassButton>
          <div class="ml-auto flex gap-2">
            <GlassButton size="sm" @click="sheetOpen = false">取消</GlassButton>
            <GlassButton v-if="canEdit('contract')" tone="accent" size="sm" @click="saveQuote">保存</GlassButton>
          </div>
        </div>
      </template>
    </GlassSheet>

    <!-- 选计件标准 / 选物料 -->
    <GlassSheet :open="pickerOpen" :title="pickerMode === 'rate' ? '选计件标准' : '选物料'" size="half" @close="pickerOpen = false">
      <div v-if="pickerMode === 'rate'" class="grid gap-3">
        <div v-for="g in rateGroups" :key="g.category">
          <p class="mb-1 text-[12px] font-medium text-ink-3">{{ g.category }}</p>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="r in g.items"
              :key="r.id"
              type="button"
              class="rounded-full border border-glass-line-2 bg-nv-2 px-2.5 py-1 text-[12px] text-ink-2 hover:border-accent/40 hover:text-accent"
              @click="fromRate(r)"
            >
              {{ r.name }} <span class="text-ink-4">¥{{ r.price }}/{{ r.unit }}</span>
            </button>
          </div>
        </div>
      </div>
      <div v-else class="grid gap-1">
        <button
          v-for="m in materials"
          :key="m.id"
          type="button"
          class="flex items-center justify-between gap-2 rounded-[12px] px-2 py-1.5 text-left hover:bg-nv-3"
          @click="fromMaterial(m)"
        >
          <span class="min-w-0 flex-1 truncate text-[12px] text-ink-1">{{ m.name }} <span class="text-ink-4">{{ m.spec }}</span></span>
          <span class="t-num shrink-0 text-[12px] text-ink-3">{{ money(m.price ?? 0, true) }}</span>
        </button>
        <GlassEmpty v-if="!materials.length" compact text="物料档案还是空的" />
      </div>
    </GlassSheet>

    <!-- 转合同 -->
    <GlassSheet :open="contractOpen" title="转成合同" size="auto" @close="contractOpen = false">
      <div class="grid gap-3">
        <p class="text-[12px] leading-relaxed text-ink-3">
          合同金额取当前报价总额 {{ money(draftTotals.total, true) }}，状态先落草稿，签订信息到合同页补。
        </p>
        <GlassField label="客户（甲方）" required>
          <GlassInput v-model="contractCustomer" :options="contractCustomerOpts" placeholder="选择客户" />
        </GlassField>
        <GlassField label="挂到哪个项目" required>
          <GlassInput v-model="contractProjectId" :options="contractProjectOpts" placeholder="选择项目" />
        </GlassField>
        <p class="text-[11.5px] leading-relaxed text-ink-4">
          两项都只能从已有档案里选，避免合同挂在不存在的人或项目上。列表里没有？先去「客户管理」或「项目」建档。
        </p>
      </div>
      <template #footer>
        <div class="flex justify-end gap-2">
          <GlassButton size="sm" @click="contractOpen = false">取消</GlassButton>
          <GlassButton tone="accent" size="sm" @click="toContract">生成合同</GlassButton>
        </div>
      </template>
    </GlassSheet>
  </div>
</template>