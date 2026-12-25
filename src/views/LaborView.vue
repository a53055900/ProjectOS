<script setup lang="ts">
/**
 * 分包用工台账
 * 外雇的分包商 / 班组 / 个人工人，按进度报量确认「应付」，按笔登记「已付」，
 * 欠款 = 应付 − 已付，随时能答「还欠他多少、已经给了多少」。
 */
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PageHeader from '@/components/common/PageHeader.vue'
import DemoTag from '@/components/common/DemoTag.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassSkeleton from '@/components/glass/GlassSkeleton.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import GlassStat from '@/components/glass/GlassStat.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import { laborService, computeAccounts } from '@/services/laborService'
import { projectService } from '@/services/projectService'
import { useToast } from '@/composables/useToast'
import { confirmAction } from '@/composables/useConfirm'
import { usePermission } from '@/composables/usePermission'
import { money, n2 } from '@/utils'
import { remoteBlobHeaders, remoteBlobUrl, uploadRemoteBlob } from '@/data/remote'
import { compressImage, kb } from '@/utils/imageCompress'
import {
  LABOR_KINDS,
  LABOR_ENTRY_TYPES,
  PAY_METHODS,
  SETTLE_MODES,
  type LaborAccount,
  type LaborEntry,
  type LaborEntryType,
  type LaborKind,
  type SettleMode,
  type Subcontractor,
} from '@/models'
import { CalendarDays, Plus, Printer, Trash2, Undo2 } from '@lucide/vue'

const route = useRoute()
const router = useRouter()
const { ok, err } = useToast()
const { canEdit, canDo } = usePermission()
const editable = computed(() => canEdit('settlement'))
const canDelete = computed(() => canDo('settlement', 'delete'))

const subs = ref<Subcontractor[]>([])
const entries = ref<LaborEntry[]>([])
const projects = ref<{ id: string; name: string; code?: string }[]>([])
const loading = ref(true)
const loadError = ref('')

const accounts = computed(() => computeAccounts(subs.value, entries.value))
const projName = computed(() => Object.fromEntries(projects.value.map((p) => [p.id, p.name])))

/** 这个人实际有流水的项目 id（跨项目做工时他会有好几个） */
function activeProjectIds(a: LaborAccount): string[] {
  return (a.projects || [])
    .filter((p) => n2(p.payable) !== 0 || n2(p.days) > 0)
    .sort((x, y) => n2(y.payable) - n2(x.payable))
    .map((p) => p.projectId)
}
/** 卡片上项目那一格：跨项目只报一个会误导，明确写「等 N 个项目」 */
function accProjectText(a: LaborAccount): string {
  const ids = activeProjectIds(a)
  if (!ids.length) return (a.sub.projectId && projName.value[a.sub.projectId]) || '未挂项目'
  const first = projName.value[ids[0] ?? ''] ?? '未挂项目'
  return ids.length === 1 ? first : `${first} 等 ${ids.length} 个项目`
}
function accProjectTitle(a: LaborAccount): string {
  const ids = activeProjectIds(a)
  return ids.length < 2 ? '' : ids.map((id) => projName.value[id] ?? '未挂项目').join('、')
}
/** 明细行里的项目标签：名字太长会挤掉金额，截断后用 title 补全 */
function shortPrj(id?: string): string {
  if (!id) return '未挂项目'
  const t = projName.value[id] ?? '未知项目'
  return t.length > 8 ? `${t.slice(0, 8)}…` : t
}

const totals = computed(() => {
  const payable = n2(accounts.value.reduce((a, x) => a + x.payable, 0))
  const paid = n2(accounts.value.reduce((a, x) => a + x.paid, 0))
  const withDue = accounts.value.filter((x) => x.due > 0)
  return {
    payable,
    paid,
    due: n2(payable - paid),
    dueCount: withDue.length,
    active: accounts.value.filter((x) => x.sub.status === '合作中').length,
  }
})

const filter = ref<'all' | 'due' | 'settled'>('all')
const filters = computed(() => [
  { value: 'all', label: '全部', badge: accounts.value.length },
  { value: 'due', label: '欠款中', badge: accounts.value.filter((x) => x.due > 0).length },
  { value: 'settled', label: '已结清', badge: accounts.value.filter((x) => x.due <= 0).length },
])
const keyword = ref('')

const shown = computed(() => {
  const q = keyword.value.trim()
  return accounts.value
    .filter((x) => (filter.value === 'due' ? x.due > 0 : filter.value === 'settled' ? x.due <= 0 : true))
    .filter((x) => !q || `${x.sub.name}${x.sub.trade}${x.sub.contact ?? ''}${x.sub.phone ?? ''}`.includes(q))
    .sort((a, b) => b.due - a.due || b.payable - a.payable)
})

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    const [data, list] = await Promise.all([laborService.loadAll(), projectService.list()])
    subs.value = data.subs
    entries.value = data.entries
    projects.value = list.map((p) => ({ id: p.id, name: p.name, code: p.code }))
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : String(e)
  } finally {
    loading.value = false
  }
}
onMounted(async () => {
  await load()
  // 从成本页点来源跳进来：直接展开对应那一笔的账本
  const entryId = String(route.query.entryId ?? '')
  if (entryId) {
    const hit = entries.value.find((e) => e.id === entryId)
    if (hit) openId.value = hit.subcontractorId
  }
})

/* ---------------- 分包商表单 ---------------- */
const subOpen = ref(false)
const editing = ref<Subcontractor | null>(null)
const saving = ref(false)
const formErr = ref('')
const form = ref({
  name: '',
  kind: '分包商' as LaborKind,
  trade: '',
  contact: '',
  phone: '',
  projectId: '',
  settleMode: '按进度' as SettleMode,
  unitPrice: '' as string | number,
  contractAmount: '' as string | number,
  startDate: new Date().toISOString().slice(0, 10),
  status: '合作中' as '合作中' | '已结束',
  remark: '',
})

const projectOptions = computed(() => projects.value.map((p) => ({ value: p.id, label: p.name })))
const kindOptions = LABOR_KINDS.map((k) => ({ value: k, label: k }))
const modeOptions = SETTLE_MODES.map((m) => ({ value: m, label: m }))
const statusOptions = [
  { value: '合作中', label: '合作中' },
  { value: '已结束', label: '已结束' },
]

function openCreate() {
  editing.value = null
  form.value = {
    name: '',
    kind: '分包商',
    trade: '',
    contact: '',
    phone: '',
    projectId: projects.value[0]?.id ?? '',
    settleMode: '按进度',
    unitPrice: '',
    contractAmount: '',
    startDate: new Date().toISOString().slice(0, 10),
    status: '合作中',
    remark: '',
  }
  formErr.value = ''
  subOpen.value = true
}

function openEdit(sub: Subcontractor) {
  editing.value = sub
  form.value = {
    name: sub.name,
    kind: sub.kind,
    trade: sub.trade,
    contact: sub.contact ?? '',
    phone: sub.phone ?? '',
    projectId: sub.projectId,
    settleMode: sub.settleMode,
    unitPrice: sub.unitPrice || '',
    contractAmount: sub.contractAmount || '',
    startDate: sub.startDate,
    status: sub.status,
    remark: sub.remark ?? '',
  }
  formErr.value = ''
  subOpen.value = true
}

async function saveSub() {
  const f = form.value
  if (!f.name.trim()) return (formErr.value = '请填名称')
  if (!f.projectId) return (formErr.value = '请选项目')
  saving.value = true
  try {
    const payload = {
      name: f.name.trim(),
      kind: f.kind,
      trade: f.trade.trim(),
      contact: f.contact.trim(),
      phone: f.phone.trim(),
      projectId: f.projectId,
      settleMode: f.settleMode,
      unitPrice: n2(Number(f.unitPrice) || 0),
      contractAmount: n2(Number(f.contractAmount) || 0),
      startDate: f.startDate,
      status: f.status,
      remark: f.remark.trim(),
    }
    if (editing.value) {
      await laborService.subs.update(editing.value.id, payload)
      ok('已更新')
    } else {
      await laborService.subs.create(payload)
      ok('已新增，可以开始记应付和付款了')
    }
    subOpen.value = false
    await load()
  } catch (e) {
    err('保存失败：' + (e instanceof Error ? e.message : String(e)))
  } finally {
    saving.value = false
  }
}

async function removeSub(sub: Subcontractor) {
  const rows = entries.value.filter((e) => e.subcontractorId === sub.id)
  const amount = rows.reduce((a, e) => a + (e.amount ?? 0), 0)
  const go = await confirmAction({
    title: `删除分包商「${sub.name}」`,
    message: '这个分包商和它名下的全部流水会一起删掉，账目不可恢复。',
    items: rows.length ? [`流水 ${rows.length} 笔，合计 ${money(amount)}`, '删除后该项目的人工数与应付会立即重算'] : ['名下没有流水'],
    tone: 'danger',
    confirmText: '删除',
  })
  if (!go) return
  await laborService.removeSub(sub.id)
  ok('已删除')
  await load()
}

/* ---------------- 记一笔（应付 / 付款 / 扣款） ---------------- */
const entryOpen = ref(false)
const entrySaving = ref(false)
const entryErr = ref('')
const entry = ref({
  subcontractorId: '',
  /** 这笔流水算在哪个项目上：跨项目的人必须逐笔记，成本才归得对 */
  projectId: '',
  type: '进度确认' as LaborEntryType,
  /** 工日数：日结工按「工日 × 单价」出金额 */
  days: '' as string | number,
  amount: '' as string | number,
  date: new Date().toISOString().slice(0, 10),
  method: '银行转账',
  progress: '',
  voucher: '',
  voucherFileId: '',
  voucherName: '',
  remark: '',
})

const subOptions = computed(() => subs.value.map((s) => ({ value: s.id, label: `${s.name}·${s.trade || s.kind}` })))
/** 流水可以挂到任意项目：一个人今年在 A 项目，明年在 B 项目，一本账不拆开 */
const entryProjectOptions = computed(() => [
  { value: '', label: '— 未挂项目 —' },
  ...projects.value.map((p) => ({ value: p.id, label: p.code ? `${p.name}（${p.code}）` : p.name })),
])
const selectedSub = computed(() => subs.value.find((s) => s.id === entry.value.subcontractorId))
/** 只有「按工日」的人记进度确认时才给工日框；付款、扣款、结算确认都不按工日 */
const useDays = computed(() => selectedSub.value?.settleMode === '按工日' && entry.value.type === '进度确认')
/**
 * 填工日就自动出金额，但用户可以自己改金额（半天工、加班、临时议价）。
 * 用「改哪个字段算哪个」的方式区分，不引入额外的锁定状态。
 */
function onDaysInput(v: string | number | undefined) {
  entry.value.days = v ?? ''
  const price = selectedSub.value?.unitPrice ?? 0
  const d = Number(v) || 0
  if (d > 0 && price > 0) entry.value.amount = n2(d * price)
}
const typeOptions = LABOR_ENTRY_TYPES.map((t) => ({ value: t, label: t }))
const methodOptions = PAY_METHODS.map((m) => ({ value: m, label: m }))
const entryTypeHint = computed(() => {
  switch (entry.value.type) {
    case '进度确认':
      return '这一期实际干了多少活，折成金额记进来，欠款随之增加'
    case '结算确认':
      return '填这个项目干完的累计总价（覆盖此前的进度确认，不是本期新增）'
    case '扣款':
      return '代垫材料、罚款、返工扣款等，会冲减应付'
    default:
      return '真实付出去的钱，欠款随之减少'
  }
})

/**
 * 录「结算确认」时的实时对照。
 * 这个字段填的是项目累计总价（覆盖值），所以必须当场告诉用户：
 * 这个项目此前已经确认了多少、这一笔实际新增多少；如果填得比原来低，是调减。
 */
const settlePreview = computed(() => {
  if (entry.value.type !== '结算确认') return null
  const acc = accounts.value.find((a) => a.sub.id === entry.value.subcontractorId)
  if (!acc) return null
  const pid = entry.value.projectId || acc.sub.projectId || ''
  const g = acc.projects.find((x) => x.projectId === pid)
  const already = n2(g?.confirmed ?? 0)
  const total = n2(Number(entry.value.amount) || 0)
  return { already, total, delta: n2(total - already), hasSettled: g?.settledTotal != null }
})

function openEntry(sub: Subcontractor, type: LaborEntryType = '付款') {
  entry.value = {
    subcontractorId: sub.id,
    // 默认带出档案上的主要项目，跨项目就当场改，不用回档案里翻
    projectId: sub.projectId || '',
    type,
    days: '',
    amount: '',
    date: new Date().toISOString().slice(0, 10),
    method: '银行转账',
    progress: '',
    voucher: '',
    voucherFileId: '',
    voucherName: '',
    remark: '',
  }
  entryUploading.value = false
  previewUrl.value = ''
  entryErr.value = ''
  entryOpen.value = true
}

/** 付款凭证：转账回单 / 收据 / 签字白条，拍张照就能传，限 20MB */
const entryUploading = ref(false)
const proofInput = ref<HTMLInputElement | null>(null)
/** blob 接口要带工作区与 CSRF 头，<img src> 直连会被 401，先取回再转 object URL */
const previewUrl = ref('')

async function objectUrlOf(id: string): Promise<string> {
  const res = await fetch(remoteBlobUrl(id), { headers: remoteBlobHeaders(), credentials: 'same-origin' })
  if (!res.ok) throw new Error(`凭证读取失败（${res.status}）`)
  return URL.createObjectURL(await res.blob())
}

async function openProof(id: string) {
  try {
    const url = await objectUrlOf(id)
    window.open(url, '_blank')
  } catch (e) {
    err(e instanceof Error ? e.message : '凭证打不开')
  }
}

function pickProof() {
  proofInput.value?.click()
}

async function onProofChange(ev: Event) {
  const input = ev.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (file.size > 20 * 1024 * 1024) return (entryErr.value = '凭证文件不能超过 20MB')
  entryUploading.value = true
  entryErr.value = ''
  try {
    // 手机拍的回单常见 3–8MB，先在本地压到 300KB 内再传，弱网也不至于卡住
    const packed = await compressImage(file)
    if (packed.compressed) ok(`已压缩 ${kb(packed.fromBytes)} → ${kb(packed.toBytes)}`)
    const blob = await uploadRemoteBlob(packed.file, packed.file.name)
    entry.value.voucherFileId = blob.id
    entry.value.voucherName = packed.file.name
    ok('凭证已上传')
    if (isImage(packed.file.name)) {
      const url = await objectUrlOf(blob.id).catch(() => '')
      previewUrl.value = url
    }
  } catch (e) {
    entryErr.value = '凭证上传失败：' + (e instanceof Error ? e.message : String(e))
  } finally {
    entryUploading.value = false
  }
}

function isImage(name?: string) {
  return /\.(png|jpe?g|webp|heic|gif)$/i.test(name || '')
}

function openStatement(sub: Subcontractor) {
  const href = router.resolve({ name: 'labor-statement', params: { subId: sub.id } }).href
  window.open(href, '_blank')
}

/** 一次出全部分包商的对账单，挨个签字 */
function openBatchPrint() {
  window.open(router.resolve({ name: 'labor-statements' }).href, '_blank')
}

/**
 * 批量记工日：工地上一班人干一天，一人一条流水太慢。
 * 只列「按工日」结算的在册工人，填天数自动按各自单价出金额，一次生成。
 */
const batchOpen = ref(false)
const batchSaving = ref(false)
const batchErr = ref('')
/** 按工日结算、还在合作的人才有「今天干几天」这回事 */
const dayWorkers = computed(() => subs.value.filter((s) => s.settleMode === '按工日' && s.status !== '已结束'))
const batch = ref({ projectId: '', date: new Date().toISOString().slice(0, 10), progress: '' })
const batchRows = ref<{ sub: Subcontractor; days: string | number }[]>([])

/** 这批人当天在这个项目已经记了多少工日：只做提示，不拦（一天跑两个工地是常事） */
const batchDone = computed(() => {
  const { projectId: pid, date } = batch.value
  const map = new Map<string, number>()
  if (!pid || !date) return map
  for (const e of entries.value) {
    if (e.type !== '进度确认' || e.voidedAt || e.projectId !== pid || e.date !== date) continue
    map.set(e.subcontractorId, n2((map.get(e.subcontractorId) ?? 0) + n2(e.days ?? 0)))
  }
  return map
})

const batchPicked = computed(() => batchRows.value.filter((r) => (Number(r.days) || 0) > 0))
const batchSum = computed(() => {
  let days = 0
  let amount = 0
  for (const r of batchPicked.value) {
    const d = Number(r.days) || 0
    days += d
    amount += d * (Number(r.sub.unitPrice) || 0)
  }
  return { n: batchPicked.value.length, days: n2(days), amount: n2(amount) }
})

function openBatch() {
  batchErr.value = ''
  batch.value = {
    projectId: String(route.query.projectId ?? '') || dayWorkers.value[0]?.projectId || '',
    date: new Date().toISOString().slice(0, 10),
    progress: '',
  }
  batchRows.value = dayWorkers.value.map((sub) => ({ sub, days: '' }))
  batchOpen.value = true
}
/** 一行的钱：工日 × 他自己档案上的日单价 */
function batchAmount(r: { days: string | number; sub: Subcontractor }) {
  return n2((Number(r.days) || 0) * (Number(r.sub.unitPrice) || 0))
}
function fillBatchAll(v: string | number) {
  batchRows.value = batchRows.value.map((r) => ({ ...r, days: v }))
}

async function saveBatch() {
  batchErr.value = ''
  if (!batch.value.projectId) return (batchErr.value = '先选这批工记到哪个项目')
  if (!batch.value.date) return (batchErr.value = '先选日期')
  const picked = batchPicked.value
  if (!picked.length) return (batchErr.value = '一个人都没填工日，填上天数再保存')
  const noPrice = picked.filter((r) => !(n2(r.sub.unitPrice) > 0))
  if (noPrice.length) {
    return (batchErr.value = `${noPrice.map((r) => r.sub.name).join('、')} 没填日单价，先去档案里补上再批量记`)
  }
  batchSaving.value = true
  let done = 0
  const failed: string[] = []
  try {
    for (const r of picked) {
      const d = n2(Number(r.days) || 0)
      try {
        await laborService.record({
          subcontractorId: r.sub.id,
          projectId: batch.value.projectId,
          type: '进度确认',
          date: batch.value.date,
          amount: n2(d * n2(r.sub.unitPrice)),
          days: d,
          method: '',
          // 工日已经单独存了，说明里不再重复一遍；用户填的说明优先
          progress: batch.value.progress.trim(),
          voucher: '',
          voucherFileId: '',
          voucherName: '',
          remark: '批量记工日',
        })
        done += 1
      } catch (e) {
        failed.push(`${r.sub.name}：${e instanceof Error ? e.message : String(e)}`)
      }
    }
    if (done) ok(`已给 ${done} 人记工日，合计 ${batchSum.value.days} 天 · ${money(batchSum.value.amount)}`)
    if (failed.length) err('有几个人没记上', failed.slice(0, 3).join('；'))
    else batchOpen.value = false
    await load()
  } finally {
    batchSaving.value = false
  }
}

async function saveEntry() {
  const e = entry.value
  const amount = Number(e.amount)
  if (!e.subcontractorId) return (entryErr.value = '请选择分包商/工人')
  if (!amount || amount <= 0) return (entryErr.value = '金额要大于 0')
  if (e.type === '付款' && !e.projectId) {
    // 付款不带项目，成本就落不到任何项目上，毛利必然虚高，这条必须拦住
    return (entryErr.value = '付款要选项目：人工成本按付款归集到项目，不选项目这笔钱就进不了成本')
  }
  if (e.type === '付款' && !e.voucherFileId) {
    return (entryErr.value = '付款必须上传凭证：转账回单、收据或签字单，拍张照就行')
  }
  const sub = subs.value.find((s) => s.id === e.subcontractorId)
  const days = Number(e.days) || 0
  entrySaving.value = true
  try {
    await laborService.record({
      subcontractorId: e.subcontractorId,
      // 优先用弹窗里选的项目：跨项目用工靠这一条把成本记到正确的项目上
      projectId: e.projectId || sub?.projectId || '',
      type: e.type,
      date: e.date,
      amount: n2(amount),
      days: useDays.value && days > 0 ? n2(days) : undefined,
      method: e.type === '付款' ? e.method : '',
      progress: e.progress.trim(),
      voucher: e.voucher.trim(),
      voucherFileId: e.type === '付款' ? e.voucherFileId : '',
      voucherName: e.type === '付款' ? e.voucherName : '',
      remark: e.remark.trim(),
    })
    ok(
      e.type === '付款'
        ? `已记付款 ${money(amount)}`
        : `已记${e.type} ${money(amount)}${useDays.value && days > 0 ? `（${days} 工日）` : ''}`,
    )
    entryOpen.value = false
    await load()
  } catch (err0) {
    entryErr.value = '保存失败：' + (err0 instanceof Error ? err0.message : String(err0))
  } finally {
    entrySaving.value = false
  }
}

/** 顶部「记一笔」：有分包商就直接开单，没有就先建账 */
function quickEntry() {
  const first = shown.value[0]?.sub ?? accounts.value[0]?.sub
  if (first) openEntry(first, '付款')
  else openCreate()
}

/* ---------------- 展开明细 ---------------- */
const openId = ref('')
function toggle(id: string) {
  openId.value = openId.value === id ? '' : id
}
const openAccount = computed(() => accounts.value.find((a) => a.sub.id === openId.value) ?? null)

/* ---------------- 作废（不真删，留原单和原因） ---------------- */
const voidOpen = ref(false)
const voidTarget = ref<LaborEntry | null>(null)
const voidReason = ref('')
const voidBusy = ref(false)

/** 作废前把「欠款会怎么变」摆出来，财务点确认之前心里有数 */
const voidImpact = computed(() => {
  const entry = voidTarget.value
  const account = accounts.value.find((a) => a.sub.id === entry?.subcontractorId)
  if (!entry || !account) return null
  const dueAfter = entry.type === '付款' ? n2(account.due + n2(entry.amount)) : account.due
  return { dueBefore: account.due, dueAfter, isPay: entry.type === '付款' }
})

function openVoid(row: LaborEntry) {
  voidTarget.value = row
  voidReason.value = ''
  voidOpen.value = true
}

async function confirmVoid() {
  const entry = voidTarget.value
  if (!entry) return
  if (!voidReason.value.trim()) return
  voidBusy.value = true
  try {
    await laborService.voidEntry(entry.id, voidReason.value.trim())
    voidOpen.value = false
    ok('已作废', '原单保留，可随时查这笔流水')
    await load()
  } catch (error) {
    err('作废失败', error instanceof Error ? error.message : String(error))
  } finally { voidBusy.value = false }
}

const ENTRY_TONE: Record<LaborEntryType, 'accent' | 'ok' | 'warn' | 'violet'> = {
  进度确认: 'accent',
  结算确认: 'ok',
  扣款: 'warn',
  付款: 'violet',
}

function dueTone(a: LaborAccount) {
  if (a.due > 0) return 'text-risk'
  if (a.due < 0) return 'text-accent'
  return 'text-ok'
}
function dueLabel(a: LaborAccount) {
  if (a.due > 0) return '还欠'
  if (a.due < 0) return '多付'
  return '已结清'
}
function percentText(a: LaborAccount) {
  return `${Math.round(a.ratio * 100)}%`
}
</script>

<template>
  <div class="mx-auto max-w-6xl px-4 py-5">
    <PageHeader title="分包用工" subtitle="按确认产值计算应付；当前项目成本只计已付款，归入人工。未付款部分请另行复核。">
      <template #actions>
        <GlassButton v-if="editable" variant="secondary" size="sm" class="max-sm:flex-1" @click="quickEntry">
          <Plus class="h-3.5 w-3.5" />记一笔
        </GlassButton>
        <!-- 有人在按工日结算才出现：没人时这个按钮没有意义，不占位置 -->
        <GlassButton v-if="editable && dayWorkers.length" variant="secondary" size="sm" title="批量记工日" @click="openBatch">
          <CalendarDays class="h-3.5 w-3.5" />
          <!-- 手机上图标认不出来，留两个字；桌面有位置就写全 -->
          <span class="hidden sm:inline">批量记工日</span>
          <span class="sm:hidden">记工</span>
        </GlassButton>
        <!-- 打印是低频次要动作：手机上收成图标，把宽度让给两个主操作 -->
        <GlassButton variant="ghost" size="sm" title="批量对账单" @click="openBatchPrint">
          <Printer class="h-3.5 w-3.5 sm:hidden" />
          <span class="hidden sm:inline">批量对账单</span>
        </GlassButton>
        <GlassButton v-if="editable" variant="primary" size="sm" class="max-sm:flex-1" @click="openCreate">
          <Plus class="h-3.5 w-3.5" />新增分包商
        </GlassButton>
      </template>
    </PageHeader>

    <GlassCard v-if="loadError" padding="md" class="text-center">
      <p class="text-[13px] font-medium text-ink-1">分包台账没能加载出来</p>
      <p class="mt-1 break-words text-[12px] text-ink-3">{{ loadError }}</p>
      <GlassButton size="sm" variant="secondary" class="mt-3" @click="load">重试</GlassButton>
    </GlassCard>
    <GlassSkeleton v-else-if="loading" class="h-28" />
    <template v-else>
      <div class="mb-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <GlassStat label="应结合计" :value="money(totals.payable)" hint="按进度 / 结算确认的产值" dense />
        <GlassStat label="已付合计" :value="money(totals.paid)" tone="ok" hint="转账 / 微信 / 现金累计" dense />
        <GlassStat
          label="还欠他们"
          :value="money(totals.due)"
          :tone="totals.due > 0 ? 'risk' : 'ok'"
          :hint="`${totals.dueCount} 人 / 家未结清`"
          dense
        />
        <GlassStat label="在册" :value="totals.active" unit="个" tone="idle" hint="合作中的分包商 / 工人" dense :quiet="!totals.active" />
      </div>

      <div class="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <GlassSegmented v-model="filter" :options="filters" size="sm" />
        <div class="relative sm:ml-auto sm:w-64">
          <GlassInput v-model="keyword" placeholder="搜名称 / 工种 / 电话" />
        </div>
      </div>

      <GlassEmpty v-if="!shown.length" text="还没有分包用工记录，点右上角「新增分包商」开始建账" />

      <div v-else class="space-y-2">
        <GlassCard v-for="a in shown" :key="a.sub.id" padding="md" hover>
          <div class="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2">
                <GlassBadge :label="a.sub.kind" size="xs" :tone="a.sub.kind === '分包商' ? 'accent' : a.sub.kind === '班组' ? 'teal' : 'idle'" />
                <span class="truncate text-[13px] font-medium text-ink-1">{{ a.sub.name }}</span>
                <DemoTag v-if="a.sub.id.startsWith('demo-')" compact />
                <span v-if="a.sub.trade" class="rounded-full bg-nv-3 px-2 py-[1px] text-[12px] text-ink-3">{{ a.sub.trade }}</span>
                <GlassBadge v-if="a.sub.status === '已结束'" label="已结束" size="xs" tone="idle" />
              </div>
              <p class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-3">
                <span :title="accProjectTitle(a)">{{ accProjectText(a) }}</span>
                <span class="text-ink-4">{{ a.sub.settleMode }}<template v-if="a.sub.unitPrice"> · {{ money(a.sub.unitPrice) }}/{{ a.sub.settleMode === '按工日' ? '工日' : '点位' }}</template></span>
                <span v-if="a.sub.contact" class="text-ink-4">{{ a.sub.contact }}<template v-if="a.sub.phone"> · {{ a.sub.phone }}</template></span>
                <span v-if="a.days > 0" class="text-ink-4">累计 {{ a.days }} 工日</span>
                <span v-if="a.lastDate" class="text-ink-4">最近 {{ a.lastDate }}</span>
              </p>
            </div>

            <div class="grid shrink-0 grid-cols-3 gap-3 sm:flex sm:items-baseline sm:gap-4 sm:text-right">
              <div>
                <div class="t-num text-[12px] text-ink-2">{{ money(a.payable) }}</div>
                <div class="text-[12px] text-ink-4">应付</div>
              </div>
              <div>
                <div class="t-num text-[12px] text-ink-2">{{ money(a.paid) }}</div>
                <div class="text-[12px] text-ink-4">已付</div>
              </div>
              <div class="text-right">
                <div class="t-num text-[17px] font-semibold" :class="dueTone(a)">{{ money(Math.abs(a.due)) }}</div>
                <div class="text-[12px]" :class="dueTone(a)">{{ dueLabel(a) }}</div>
              </div>
            </div>
          </div>

          <div class="mt-2.5 flex items-center gap-2">
            <div class="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-nv-4">
              <div
                class="h-full rounded-full transition-[width] duration-300"
                :class="a.due > 0 ? 'bg-[linear-gradient(90deg,#FF9F0A,#FF453A)]' : 'bg-[linear-gradient(90deg,#0A84FF,#30D158)]'"
                :style="{ width: `${Math.round(a.ratio * 100)}%` }"
              />
            </div>
            <span class="t-num shrink-0 text-[12px] text-ink-4">已付 {{ percentText(a) }}</span>
          </div>

          <div class="mt-2 flex flex-wrap items-center gap-1">
            <GlassButton v-if="editable" size="xs" variant="ghost" @click="openEntry(a.sub, '进度确认')">记应付</GlassButton>
            <GlassButton v-if="editable" size="xs" variant="ghost" @click="openEntry(a.sub, '付款')">记付款</GlassButton>
            <GlassButton size="xs" variant="ghost" @click="toggle(a.sub.id)">
              {{ openId === a.sub.id ? '收起明细' : `明细 ${a.entries.length}` }}
            </GlassButton>
            <GlassButton size="xs" variant="ghost" @click="openStatement(a.sub)">对账单</GlassButton>
            <span class="ml-auto flex items-center gap-1">
              <GlassButton v-if="editable" size="xs" variant="ghost" @click="openEdit(a.sub)">编辑</GlassButton>
              <GlassButton v-if="editable" size="xs" variant="ghost" @click="removeSub(a.sub)">
                <Trash2 class="h-3.5 w-3.5" />
              </GlassButton>
            </span>
          </div>

          <div v-if="openId === a.sub.id && openAccount" class="mt-2.5 border-t border-nv-4 pt-2">
            <p v-if="!openAccount.entries.length" class="py-3 text-center text-[12px] text-ink-4">
              还没有流水。先「记应付」确认这一期干了多少活，付钱时再「记付款」。
            </p>
            <ul v-else class="space-y-1">
              <li
                v-for="e in openAccount.entries"
                :key="e.id"
                class="flex flex-wrap items-center gap-2 rounded-[12px] px-2 py-1.5 hover:bg-nv-2/70"
              >
                <GlassBadge :label="e.type" size="xs" :tone="ENTRY_TONE[e.type]" />
                <span class="t-num text-[13px] text-ink-1">{{ money(e.amount) }}</span>
                <span
                  class="rounded-full bg-nv-3 px-1.5 py-[1px] text-[12px] text-ink-3"
                  :title="e.projectId ? `记在 ${projName[e.projectId] ?? '未知项目'}` : '这笔没挂项目'"
                >{{ shortPrj(e.projectId) }}</span>
                <span v-if="e.days" class="text-[12px] text-ink-4">{{ e.days }} 工日</span>
                <span class="text-[12px] text-ink-4">{{ e.date }}</span>
                <span v-if="e.type === '付款' && e.method" class="text-[12px] text-ink-3">{{ e.method }}</span>
                <span v-if="e.progress" class="min-w-0 flex-1 truncate text-[12px] text-ink-3" :title="e.progress">{{ e.progress }}</span>
                <span v-if="e.voucher" class="text-[12px] text-ink-4">#{{ e.voucher }}</span>
                <button
                  v-if="e.voucherFileId"
                  type="button"
                  class="inline-flex items-center gap-1 rounded-full bg-info/10 px-1.5 py-[1px] text-[12px] text-info hover:underline"
                  :title="e.voucherName || '付款凭证'"
                  @click="openProof(e.voucherFileId)"
                >凭证</button>
                <span v-else-if="e.type === '付款'" class="rounded-full bg-warn/12 px-1.5 py-[1px] text-[12px] text-warn">缺凭证</span>
                <span v-if="e.type === '付款' && e.projectId" class="rounded-full bg-ok/12 px-1.5 py-[1px] text-[12px] text-ok">已入人工成本</span>
                <span v-if="e.type === '结算确认'" class="rounded-full bg-nv-4 px-1.5 py-[1px] text-[12px] text-ink-3">累计终价</span>
                <span v-if="e.voidedAt" class="rounded-full bg-risk/12 px-1.5 py-[1px] text-[12px] text-risk" :title="`${e.voidedBy || ''} ${e.voidReason || ''}`">已作废</span>
                <GlassButton v-if="canDelete && !e.voidedAt" size="xs" variant="ghost" class="ml-auto" title="作废（不删除原单）" @click="openVoid(e)">
                  <Undo2 class="h-3.5 w-3.5" />
                </GlassButton>
              </li>
            </ul>
          </div>
        </GlassCard>
      </div>
    </template>

    <!-- 作废确认：原单不删，只标状态；付款同时冲销人工成本 -->
    <GlassModal
      :open="voidOpen"
      title="作废这笔流水"
      subtitle="原单会保留在明细里，只是不再计入应付与已付"
      width="520px"
      @close="voidOpen = false"
    >
      <div v-if="voidTarget" class="space-y-3">
        <div class="rounded-[14px] border border-glass-line bg-nv-1 px-3 py-2.5 text-[13px] text-ink-2">
          <p class="text-ink-1"><b>{{ voidTarget.type }}</b> · {{ money(voidTarget.amount) }} · {{ voidTarget.date }}</p>
          <p v-if="voidTarget.progress" class="mt-1 text-[12px] text-ink-3">{{ voidTarget.progress }}</p>
          <p v-if="voidImpact" class="mt-2 text-[12px]">
            <span class="text-ink-3">欠款</span>
            <span class="t-num text-ink-1">{{ money(voidImpact.dueBefore) }}</span>
            <span class="text-ink-3"> → </span>
            <span class="t-num" :class="voidImpact.dueAfter > voidImpact.dueBefore ? 'text-warn' : 'text-ok'">{{ money(voidImpact.dueAfter) }}</span>
            <span v-if="voidImpact.isPay" class="ml-1 text-ink-4">（这笔人工成本会一并冲销）</span>
          </p>
        </div>
        <GlassField label="作废原因" required hint="写清为什么作废，日后对账就靠这句话">
          <GlassInput v-model="voidReason" placeholder="如：付款重复录入 / 金额填错 / 对方退款" />
        </GlassField>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="voidOpen = false">取消</GlassButton>
        <GlassButton variant="primary" :loading="voidBusy" :disabled="voidBusy || !voidReason.trim()" @click="confirmVoid">确认作废</GlassButton>
      </template>
    </GlassModal>

    <GlassModal
      :open="subOpen"
      :title="editing ? '编辑分包商' : '新增分包商 / 工人'"
      subtitle="建一次账，之后的应付和付款都记在这个人身上"
      width="600px"
      @close="subOpen = false"
    >
      <div class="grid gap-3 sm:grid-cols-2">
        <GlassField label="名称" required hint="公司名 / 班组长姓名">
          <GlassInput v-model="form.name" placeholder="如 王强（布线班组）" />
        </GlassField>
        <GlassField label="类型" required>
          <GlassInput v-model="form.kind" :options="kindOptions" />
        </GlassField>
        <GlassField label="工种 / 承包范围">
          <GlassInput v-model="form.trade" placeholder="如 综合布线、桥架安装" />
        </GlassField>
        <GlassField label="归属项目" required>
          <GlassInput v-model="form.projectId" :options="projectOptions" />
        </GlassField>
        <GlassField label="结款方式" required>
          <GlassInput v-model="form.settleMode" :options="modeOptions" />
        </GlassField>
        <GlassField label="单价（元）" :hint="form.settleMode === '按工日' ? '元 / 工日' : form.settleMode === '包干' ? '可留空' : '元 / 点位'">
          <GlassInput v-model="form.unitPrice" type="number" placeholder="0.00" />
        </GlassField>
        <GlassField label="包干总额（元）" hint="选填，只做参考，不参与欠款计算">
          <GlassInput v-model="form.contractAmount" type="number" placeholder="0.00" />
        </GlassField>
        <GlassField label="开始合作日期">
          <GlassInput v-model="form.startDate" type="date" />
        </GlassField>
        <GlassField label="联系人">
          <GlassInput v-model="form.contact" placeholder="如 王强" />
        </GlassField>
        <GlassField label="电话">
          <GlassInput v-model="form.phone" placeholder="如 13800000000" />
        </GlassField>
        <GlassField label="状态">
          <GlassInput v-model="form.status" :options="statusOptions" />
        </GlassField>
        <GlassField label="备注">
          <GlassInput v-model="form.remark" placeholder="选填" />
        </GlassField>
      </div>
      <p v-if="formErr" class="mt-2 text-[12px] text-risk">{{ formErr }}</p>
      <template #footer>
        <GlassButton variant="ghost" @click="subOpen = false">取消</GlassButton>
        <GlassButton variant="primary" :loading="saving" @click="saveSub">保存</GlassButton>
      </template>
    </GlassModal>

    <GlassModal
      :open="entryOpen"
      title="记一笔"
      :subtitle="entryTypeHint"
      width="560px"
      @close="entryOpen = false"
    >
      <div class="grid gap-3 sm:grid-cols-2">
        <GlassField label="分包商 / 工人" required :span="2">
          <GlassInput v-model="entry.subcontractorId" :options="subOptions" />
        </GlassField>
        <GlassField
          label="挂到哪个项目"
          :required="entry.type === '付款'"
          :span="2"
          :hint="entry.type === '付款' ? '付款按项目归集人工成本，必选' : '这个人这次在哪个项目干的活，成本就记到哪'"
        >
          <GlassInput v-model="entry.projectId" :options="entryProjectOptions" />
        </GlassField>
        <GlassField label="类型" required>
          <GlassInput v-model="entry.type" :options="typeOptions" />
        </GlassField>
        <GlassField v-if="useDays" label="工日数" :hint="`按 ${money(selectedSub?.unitPrice ?? 0)}/工日自动算金额，可再改`">
          <GlassInput
            :model-value="entry.days"
            type="number"
            placeholder="如 1 或 1.5"
            @update:model-value="onDaysInput"
          />
        </GlassField>
        <GlassField label="金额（元）" required>
          <GlassInput v-model="entry.amount" type="number" placeholder="0.00" />
        </GlassField>
        <GlassField label="日期" required>
          <GlassInput v-model="entry.date" type="date" />
        </GlassField>
        <div v-if="settlePreview" class="sm:col-span-2 rounded-[12px] border border-nv-line bg-nv-2/60 px-3 py-2 text-[12px] leading-relaxed">
          <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span class="text-ink-3">这个项目此前已确认 <b class="t-num text-ink-1">{{ money(settlePreview.already) }}</b></span>
            <span class="text-ink-3">本次实际<b :class="settlePreview.delta < 0 ? 'text-risk' : 'text-ok'" class="t-num">{{ settlePreview.delta < 0 ? '调减' : '新增' }} {{ money(Math.abs(settlePreview.delta)) }}</b></span>
          </div>
          <p class="mt-1 text-ink-4">
            结算确认填的是<b class="text-ink-2">累计总价</b>，系统用「终价 − 已确认」算本次增量，不会和进度重复相加。
            <template v-if="settlePreview.delta < 0">这次填的比已确认少，差额会作为调减记下来。</template>
            <template v-else-if="settlePreview.hasSettled">这是第二次结算，上一次终价会被这次覆盖。</template>
          </p>
        </div>
        <GlassField v-if="entry.type === '付款'" label="付款方式">
          <GlassInput v-model="entry.method" :options="methodOptions" />
        </GlassField>
        <GlassField label="凭证号 / 流水号" hint="选填，方便对账">
          <GlassInput v-model="entry.voucher" placeholder="选填" />
        </GlassField>
        <GlassField
          v-if="entry.type === '付款'"
          label="付款凭证"
          required
          :span="2"
          hint="转账回单、收据或签字单，图片/PDF 均可，20MB 内"
        >
          <div class="flex flex-wrap items-center gap-2">
            <input ref="proofInput" type="file" accept="image/*,application/pdf" class="hidden" @change="onProofChange" />
            <GlassButton size="sm" variant="ghost" :loading="entryUploading" @click="pickProof">
              {{ entry.voucherFileId ? '重新上传' : '上传凭证' }}
            </GlassButton>
            <template v-if="entry.voucherFileId">
              <button
                v-if="previewUrl"
                type="button"
                class="h-12 w-12 shrink-0 overflow-hidden rounded-[8px] border border-nv-4"
                @click="openProof(entry.voucherFileId)"
              >
                <img :src="previewUrl" alt="付款凭证" class="h-full w-full object-cover object-top" />
              </button>
              <button
                type="button"
                class="max-w-[200px] truncate text-[12px] text-info hover:underline"
                @click="openProof(entry.voucherFileId)"
              >{{ entry.voucherName || '已上传凭证' }}</button>
              <span class="rounded-full bg-ok/12 px-1.5 py-[1px] text-[12px] text-ok">已上传</span>
            </template>
            <span v-else class="text-[12px] text-warn">未上传凭证不能保存付款</span>
          </div>
        </GlassField>
        <GlassField label="进度说明" :span="2" hint="如「完成 2 层桥架 60%、监控点位 40 个」">
          <GlassInput v-model="entry.progress" placeholder="选填，写清这一期干到哪" />
        </GlassField>
        <GlassField label="备注" :span="2">
          <GlassInput v-model="entry.remark" placeholder="选填" />
        </GlassField>
      </div>
      <p v-if="entryErr" class="mt-2 text-[12px] text-risk">{{ entryErr }}</p>
      <template #footer>
        <GlassButton variant="ghost" @click="entryOpen = false">取消</GlassButton>
        <GlassButton variant="primary" :loading="entrySaving" @click="saveEntry">保存</GlassButton>
      </template>
    </GlassModal>

    <!-- 批量记工日：一班人一天，填天数就出钱，省掉一人一单 -->
    <GlassModal
      :open="batchOpen"
      title="批量记工日"
      subtitle="一班人干一天，一次录完；只列按工日结算的在册工人"
      width="620px"
      @close="batchOpen = false"
    >
      <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <GlassField label="记到哪个项目" required hint="这批人这次在哪个项目干的活">
          <GlassInput v-model="batch.projectId" :options="entryProjectOptions.filter((o) => o.value)" />
        </GlassField>
        <GlassField label="日期" required>
          <GlassInput v-model="batch.date" type="date" />
        </GlassField>
      </div>

      <div class="mt-3 flex items-center justify-between gap-2">
        <span class="text-[12px] text-ink-3">{{ dayWorkers.length }} 个按工日结算的人，没来的留空</span>
        <span class="flex shrink-0 gap-1">
          <GlassButton size="xs" variant="ghost" @click="fillBatchAll(1)">全填 1 天</GlassButton>
          <GlassButton size="xs" variant="ghost" @click="fillBatchAll('')">清零</GlassButton>
        </span>
      </div>

      <div v-if="!dayWorkers.length" class="mt-2 rounded-[14px] border border-nv-line px-3 py-6 text-center text-[12px] text-ink-4">
        还没有按工日结算的工人。先把工人的结算方式改成「按工日」并填上日单价。
      </div>
      <div v-else class="mt-2 max-h-[42vh] overflow-y-auto rounded-[14px] border border-nv-line">
        <div
          v-for="r in batchRows"
          :key="r.sub.id"
          class="flex items-center gap-2 border-b border-nv-4 px-3 py-2 last:border-b-0"
          :class="batchAmount(r) > 0 ? 'bg-accent/[0.04]' : ''"
        >
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-1.5">
              <span class="truncate text-[13px] font-medium text-ink-1">{{ r.sub.name }}</span>
              <span class="shrink-0 rounded-full bg-nv-3 px-1.5 py-[1px] text-[12px] text-ink-3">{{ r.sub.trade || r.sub.kind }}</span>
            </div>
            <p class="mt-0.5 text-[12px] text-ink-4">
              {{ money(r.sub.unitPrice ?? 0) }}/工日
              <template v-if="batchDone.get(r.sub.id)"> · 今天已记 {{ batchDone.get(r.sub.id) }} 天</template>
            </p>
          </div>
          <div class="w-[72px] shrink-0">
            <GlassInput v-model="r.days" type="number" placeholder="0" />
          </div>
          <div class="w-[64px] shrink-0 text-right">
            <span class="t-num text-[13px]" :class="batchAmount(r) > 0 ? 'text-ink-1' : 'text-ink-4'">
              {{ batchAmount(r) > 0 ? money(batchAmount(r)) : '—' }}
            </span>
          </div>
        </div>
      </div>

      <div class="mt-2.5 flex items-center justify-between gap-2 rounded-[12px] bg-nv-2/60 px-3 py-2 text-[12px]">
        <span class="text-ink-3">共 <b class="t-num text-ink-1">{{ batchSum.n }}</b> 人 · <b class="t-num text-ink-1">{{ batchSum.days }}</b> 工日</span>
        <span class="text-ink-3">合计应付 <b class="t-num text-[14px] text-ink-1">{{ money(batchSum.amount) }}</b></span>
      </div>
      <p v-if="batchErr" class="mt-2 text-[12px] text-risk">{{ batchErr }}</p>
      <template #footer>
        <GlassButton variant="ghost" @click="batchOpen = false">取消</GlassButton>
        <GlassButton variant="primary" :loading="batchSaving" :disabled="!batchSum.n" @click="saveBatch">
          {{ batchSum.n ? `记这 ${batchSum.n} 人` : '记工日' }}
        </GlassButton>
      </template>
    </GlassModal>
  </div>
</template>