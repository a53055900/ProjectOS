<script setup lang="ts">
/**
 * 库存中心：把「物资 + 设备」的两套库存并成一套进销存账。
 *
 * 流程固定：采购入库 → 调拨到项目 → 项目领用（结转成本）→ 余料退回 → 项目仓归零。
 * 余额不是存出来的，是流水算出来的；因此这里只负责展示和对账，不直接改数字。
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import StockMoveModal from '@/components/stock/StockMoveModal.vue'
import TabMaterials from './inventory/TabMaterials.vue'
import TabDevices from './inventory/TabDevices.vue'
import TabPurchases from './inventory/TabPurchases.vue'
import StockDocListPanel from '@/components/stock/StockDocListPanel.vue'
import StockDocDetail from '@/components/stock/StockDocDetail.vue'
import {
  inventoryService,
  type BalanceRow,
  type MaterialRequestRow,
  type MoveMode,
  type WarehouseInfo,
} from '@/services/inventoryService'
import { stockDocService } from '@/services/stockDocService'
import { reconSummary, type ReconRow } from '@/metrics/stockRecon'
import { materialService } from '@/services/materialService'
import { purchaseService } from '@/services/purchaseService'
import { useAppStore } from '@/stores/app'
import { useToast } from '@/composables/useToast'
import { confirmAction } from '@/composables/useConfirm'
import { money } from '@/utils'
import { WAREHOUSE_MAIN, projectIdOfWarehouse, type StockDoc, type Material } from '@/models'

import { Truck, ClipboardList, PackagePlus, Undo2, TriangleAlert, ListChecks } from '@lucide/vue'
import { usePermission } from '@/composables/usePermission'
import { useNewIntent } from '@/composables/useNewIntent'
const { canEdit, canDo } = usePermission()
const moves = [
  {mode:'request',title:'材料申请',icon:ClipboardList}, {mode:'transfer',title:'调拨到项目',icon:Truck},
  {mode:'issue',title:'项目领用',icon:PackagePlus}, {mode:'return',title:'余料退回',icon:Undo2},
  {mode:'stocktake',title:'库存盘点',icon:ListChecks}, {mode:'scrap',title:'物料报损',icon:TriangleAlert},
] as const
const app = useAppStore()
const toast = useToast()
const route = useRoute()
const router = useRouter()

/** 原「库存管理 / 物料档案」与「设备管理 / 设备台账」已并入本页，不再单独占菜单 */
const tab = ref<'stock' | 'request' | 'docs' | 'summary' | 'aging' | 'materials' | 'devices' | 'purchases'>('stock')
const TAB_OPTIONS = [
  { value: 'stock', label: '仓库与余额' },
  { value: 'request', label: '材料申请' },
  { value: 'docs', label: '单据流水' },
  { value: 'summary', label: '收发存汇总' },
  { value: 'aging', label: '库龄与台账' },
  { value: 'materials', label: '物料档案' },
  { value: 'devices', label: '设备台账' },
  { value: 'purchases', label: '采购与应付' },
]
/** 纯台账页签不需要「入库/调拨/领用」这些动作按钮，避免误操作 */
const showMoveActions = computed(() => ['stock', 'request', 'docs'].includes(tab.value))

/** 页签可深链：/inventory?tab=materials（旧 /materials、/devices 入口会 redirect 到这里） */
const TAB_VALUES = new Set(TAB_OPTIONS.map((o) => o.value))
function tabFromQuery() {
  const q = String(route.query.tab ?? '')
  if (TAB_VALUES.has(q)) tab.value = q as typeof tab.value
}
watch(() => route.query.tab, tabFromQuery, { immediate: true })
watch(tab, (v) => {
  if (route.query.tab === v) return
  void router.replace({ path: route.path, query: { ...route.query, tab: v } })
})

const warehouses = ref<WarehouseInfo[]>([])
const activeWh = ref<string>(WAREHOUSE_MAIN)
const rows = ref<BalanceRow[]>([])
const docs = ref<StockDoc[]>([])
const summary = ref<Awaited<ReturnType<typeof inventoryService.summary>>>([])
const aging = ref<Awaited<ReturnType<typeof inventoryService.aging>>>([])
/** 账实对账结果（档案 vs 流水），summary 页与 stock 页提示共用 */
const recon = ref<ReconRow[]>([])
const reconStat = computed(() => reconSummary(recon.value))
const reconOpen = ref(false)
const reconHead = computed(() => (reconOpen.value ? recon.value : recon.value.slice(0, 6)))
const deviceDiff = ref<Awaited<ReturnType<typeof inventoryService.deviceDiff>>>([])
const quarantine = ref<Awaited<ReturnType<typeof inventoryService.quarantineBalances>>>([])
const requests = ref<MaterialRequestRow[]>([])
const busy = ref(false)


const modal = ref<{
  open: boolean
  mode: MoveMode
  projectId: string
  requestId: string
  materialId: string
  maxQty: number
}>({ open: false, mode: 'receive', projectId: '', requestId: '', materialId: '', maxQty: 0 })

const docDetailOpen = ref(false)
const docDetail = ref<StockDoc | null>(null)
const projectNameOf = (id?: string) => app.projects.find((p) => p.id === id)?.name ?? ''

function showDoc(doc: StockDoc) {
  docDetail.value = doc
  docDetailOpen.value = true
}

/** 作废不是删除：生成反向流水冲平库存，原单据留痕 */
async function voidDoc(doc: StockDoc) {
  try {
    const updated = await stockDocService.voidDoc(doc.id, { operator: app.settings.operatorName || '系统' })
    await reload()
    toast.ok('已作废', `${doc.code} 已生成冲账流水，库存已回滚`)
    if (docDetail.value?.id === doc.id) docDetail.value = updated
  } catch (e) {
    toast.error('作废失败', e instanceof Error ? e.message : '请稍后重试')
  }
}

async function voidFromDetail() {
  const doc = docDetail.value
  if (!doc) return
  docDetailOpen.value = false
  await voidDoc(doc)
}

/* ---------------- 安全库存 → 一键补货 ---------------- */

/**
 * 为什么放在库存中心而不是采购页：缺料是「看见余额才知道要买」，
 * 让仓库在一屏里从"看到少"直接走到"生成申请单"，少一次手工抄写。
 * 生成的单是 draft，仍需到「采购与应付」确认供应商与价格再提交，
 * 所以不会绕过审批，也不会在没确认价格的情况下把账做进去。
 */
const restockMaterials = ref<Material[]>([])
const restockPid = ref('')
const restockBusy = ref(false)

const restockRows = computed(() =>
  restockMaterials.value
    .filter((m) => m.enabled !== false && Number(m.safeStock) > 0 && Number(m.stock) < Number(m.safeStock))
    .map((m) => ({ ...m, shortage: Math.max(1, Math.ceil(Number(m.safeStock) - Number(m.stock))) }))
    .sort((a, b) => b.shortage * (b.unitPrice || 0) - a.shortage * (a.unitPrice || 0)),
)
const restockTotal = computed(() => restockRows.value.reduce((a, m) => a + m.shortage * (m.unitPrice || 0), 0))
const restockProjects = computed(() =>
  app.projects.filter((p) => p.status !== 'archived' && p.status !== 'completed'),
)

async function createRestockOrder() {
  if (!restockPid.value) {
    toast.warn('先选归属项目', '采购单要落到项目上，成本才能归集')
    return
  }
  const rows = restockRows.value
  if (!rows.length) return
  restockBusy.value = true
  try {
    const order = await purchaseService.createWithItems(
      {
        code: '',
        projectId: restockPid.value,
        supplierName: '待定',
        status: 'draft',
        orderDate: new Date().toISOString().slice(0, 10),
        remark: `安全库存自动补货建议（${rows.length} 项）`,
      },
      rows.map((m) => ({
        materialId: m.id,
        name: m.name,
        spec: m.spec ?? '',
        unit: m.unit,
        quantity: m.shortage,
        receivedQty: 0,
        unitPrice: m.unitPrice || m.refPrice || 0,
      })),
    )
    toast.ok(`已生成采购申请 ${order.code}`, `${rows.length} 项 · 草稿状态，确认供应商与价格后再提交`)
    tab.value = 'purchases'
  } catch (e) {
    toast.err('生成采购申请失败', e instanceof Error ? e.message : '请稍后重试')
  } finally {
    restockBusy.value = false
  }
}

const activeInfo = computed(() => warehouses.value.find((w) => w.id === activeWh.value))
const activeProjectId = computed(() => projectIdOfWarehouse(activeWh.value))

const main = computed(() => warehouses.value.find((w) => w.id === WAREHOUSE_MAIN))
const projectTotal = computed(() => ({
  qty: warehouses.value.filter((w) => w.type === 'project').reduce((a, w) => a + w.qty, 0),
  amount: warehouses.value.filter((w) => w.type === 'project').reduce((a, w) => a + w.amount, 0),
  skus: warehouses.value.filter((w) => w.type === 'project').reduce((a, w) => a + w.skus, 0),
}))

async function reload() {
  busy.value = true
  try {
    warehouses.value = await inventoryService.warehouses()
    if (!warehouses.value.some((w) => w.id === activeWh.value)) activeWh.value = WAREHOUSE_MAIN
    if (activeWh.value === WAREHOUSE_MAIN) rows.value = await inventoryService.mainBalances()
    else rows.value = await inventoryService.projectBalances(activeProjectId.value)
    docs.value = (await stockDocService.list()).slice(0, 60)
    summary.value = await inventoryService.summary()
    aging.value = await inventoryService.aging()
    deviceDiff.value = await inventoryService.deviceDiff()
    try {
      recon.value = await inventoryService.reconcile()
    } catch {
      recon.value = []
    }
    quarantine.value = await inventoryService.quarantineBalances()
    requests.value = await inventoryService.materialRequests()
    restockMaterials.value = await materialService.list()
  } finally {
    busy.value = false
  }
}
onMounted(reload)
useNewIntent({ in: () => canEdit('material') && open('receive'), out: () => canEdit('material') && open('issue'), transfer: () => canEdit('material') && open('transfer') })

async function pickWh(id: string) {
  activeWh.value = id
  rows.value = id === WAREHOUSE_MAIN ? await inventoryService.mainBalances() : await inventoryService.projectBalances(projectIdOfWarehouse(id))
}

function open(mode: MoveMode, projectId = '') {
  const pid = mode === 'stocktake' ? activeProjectId.value || '' : projectId || activeProjectId.value || (app.currentProject?.id ?? '') || ''
  modal.value = { open: true, mode, projectId: pid, requestId: '', materialId: '', maxQty: 0 }
}

/** 从账实差异直接开盘点单：把物料带进去，实盘数仍由人填 */
function openStocktakeFor(row: ReconRow) {
  if (!canEdit('material')) return
  modal.value = { open: true, mode: 'stocktake', projectId: '', requestId: '', materialId: row.materialId, maxQty: 0 }
}

/** 按申请单实发：把剩余待发数量带进弹窗，避免多发 */
function openDispatch(row: MaterialRequestRow) {
  const line = row.doc.lines[0]
  modal.value = {
    open: true,
    mode: 'issue',
    projectId: row.doc.projectId ?? '',
    requestId: row.doc.id,
    materialId: line?.materialId ?? '',
    maxQty: row.remaining,
  }
}

const pendingRequests = computed(() => requests.value.filter((r) => r.status === 'pending' || r.status === 'partial'))
const REQ_STATUS: Record<MaterialRequestRow['status'], { label: string; tone: 'warn' | 'accent' | 'ok' | 'risk' }> = {
  pending: { label: '待处理', tone: 'warn' },
  partial: { label: '部分已发', tone: 'accent' },
  done: { label: '已完成', tone: 'ok' },
  voided: { label: '已作废', tone: 'risk' },
}

async function liquidateCurrent() {
  const pid = activeProjectId.value
  if (!pid) return
  const go = await confirmAction({
    title: '项目仓余料退回大库',
    message: `把「${projectNameOf(pid)}」项目仓的在库物料全部退回中心大库，项目仓余额归零。`,
    items: [`退料后项目仓记为 0，之后领用要重新调拨`, '会生成一张退料单据，可在「单据流水」里回查'],
    confirmText: '退回大库',
  })
  if (!go) return
  busy.value = true
  try {
    const r = await inventoryService.liquidate(pid, { mode: 'return', operator: app.settings.operatorName || '清算' })
    toast.ok(r.rows.length ? `已退回 ${r.rows.length} 种余料，项目仓余额归零` : '项目仓已经是 0，无需清算')
    await reload()
  } catch (e) {
    toast.warn(e instanceof Error ? e.message : '清算失败')
  } finally {
    busy.value = false
  }
}

/** 隔离库存报废出账：第二步，仓库核对后核销 */
async function scrapQuarantine(q: (typeof quarantine.value)[number]) {
  const go = await confirmAction({
    title: '报废出账',
    message: `把隔离仓的「${q.name}」按 ${q.qty}${q.unit} 核销出账，库存和账面同时减少。`,
    items: [`隔离仓：${q.warehouse}`, '出账后不可撤回，需要补回只能重新采购入库'],
    tone: 'danger',
    confirmText: '报废出账',
  })
  if (!go) return
  const sn = ['台','套'].includes(q.unit) ? window.prompt('已登记设备请输入厂家 SN，多个用空格分隔。未登记可留空。','') : ''
  if(sn===null) return
  busy.value = true
  try {
    const doc = await inventoryService.scrapFromQuarantine({
      materialId: q.materialId,
      quantity: q.qty, serials:sn.trim()?sn.trim().split(/[\s,，、;；]+/):undefined,
      from: q.warehouse,
      operator: app.settings.operatorName || '库管',
    })
    toast.ok(`已报废出账 ${doc.code} · ${q.name} ${q.qty}${q.unit}`)
    await reload()
  } catch (e) {
    toast.warn(e instanceof Error ? e.message : '报废失败')
  } finally {
    busy.value = false
  }
}

/** 存量补台账：把有实物没建档的按台设备一次性补齐 */
async function backfillLedger(materialId?: string) {
  busy.value = true
  try {
    const res = await inventoryService.backfillDevices(materialId)
    const created = res.reduce((a, r) => a + r.created, 0)
    const linked = res.reduce((a, r) => a + r.linked, 0)
    toast.ok(
      created || linked
        ? `补建 ${created} 条台账${linked ? `，回填 ${linked} 条历史关联` : ''}，共 ${res.length} 种物料`
        : '台账已经设备数量相符，无需补建',
    )
    await reload()
  } catch (e) {
    toast.warn(e instanceof Error ? e.message : '补建失败')
  } finally {
    busy.value = false
  }
}

</script>

<template>
  <div class="page-surface anim-in">
    <PageHeader title="库存中心" :subtitle="`大库 ${money(main?.amount ?? 0)} · 项目在途 ${money(projectTotal.amount)}`">
      <template #actions>
        <GlassButton variant="secondary" size="sm" :loading="busy" @click="reload">刷新</GlassButton>
        <GlassButton v-if="canEdit('material')" variant="primary" size="sm" @click="open('receive')">采购入库</GlassButton>
      </template>
    </PageHeader>

    <nav v-if="showMoveActions && canEdit('material')" class="field-actions mb-3" aria-label="库存操作">
      <button v-for="item in moves" type="button" :key="item.mode" @click="open(item.mode)">
        <component :is="item.icon" class="text-accent" :size="19" />{{ item.title }}
      </button>
    </nav>
    <div class="mb-3 min-w-0 overflow-x-auto">
      <label class="directory lg:hidden"><span>库存目录</span><select v-model="tab" aria-label="库存目录"><option v-for="item in TAB_OPTIONS" :key="item.value" :value="item.value">{{item.label}}</option></select></label>
      <div class="hidden lg:block"><GlassSegmented v-model="tab" :options="TAB_OPTIONS" /></div>
    </div>
    <div v-if="recon.length && tab === 'stock'" class="mb-3 rounded-xl bg-warn/10 px-4 py-3 text-sm text-ink-1">
      <p class="font-medium">{{ reconStat.count }} 种物料账实不符 · 打开「收发存汇总」看逐项建议</p>
      <p class="mt-1 text-ink-2">档案数与流水结存对不上，不要直接改数字：先核原单，再走盘点单（调档案）或补单（补流水）。</p>
      <button type="button" class="mt-2 underline underline-offset-2" @click="tab = 'summary'">去看差异明细</button>
    </div>
    <div v-if="tab === 'stock'" class="stock-summary mb-3 grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-5">
      <GlassCard padding="md">
        <p class="text-[12px] text-ink-3">中心大库</p>
        <p class="t-num mt-1 text-[20px] font-semibold text-ink-1">{{ money(main?.amount ?? 0) }}</p>
        <p class="mt-0.5 text-[12px] text-ink-4">{{ main?.skus ?? 0 }} 种物料</p>
      </GlassCard>
      <GlassCard padding="md">
        <p class="text-[12px] text-ink-3">项目仓（在途）</p>
        <p class="t-num mt-1 text-[20px] font-semibold text-ink-1">{{ money(projectTotal.amount) }}</p>
        <p class="mt-0.5 text-[12px] text-ink-4">{{ projectTotal.skus }} 种物料（分仓统计）</p>
      </GlassCard>
      <GlassCard padding="md">
        <p class="text-[12px] text-ink-3">待处理材料申请</p>
        <p class="t-num mt-1 text-[20px] font-semibold" :class="pendingRequests.length ? 'text-warn' : 'text-ink-1'">
          {{ pendingRequests.length }} 张
        </p>
        <p class="mt-0.5 text-[12px] text-ink-4">{{ pendingRequests.length ? '仓库还没发完，点「材料申请」处理' : '没有积压申请' }}</p>
      </GlassCard>
      <GlassCard padding="md">
        <p class="text-[12px] text-ink-3">累计出库金额</p>
        <p class="t-num mt-1 text-[20px] font-semibold text-ink-1">
          {{ money(summary.reduce((a, r) => a + r.outAmount, 0)) }}
        </p>
        <p class="mt-0.5 text-[12px] text-ink-4">按出库流水汇总</p>
      </GlassCard>
      <GlassCard padding="md">
        <p class="text-[12px] text-ink-3">设备台账与余额差异</p>
        <p class="t-num mt-1 text-[20px] font-semibold" :class="deviceDiff.length ? 'text-risk' : 'text-ok'">
          {{ deviceDiff.length }} 项
        </p>
        <p class="mt-0.5 text-[12px] text-ink-4">{{ deviceDiff.length ? '台账条数与库存数量不一致' : '设备数量相符' }}</p>
      </GlassCard>
    </div>

    <!-- 安全库存 → 一键补货 -->
    <GlassCard v-if="tab === 'stock' && restockRows.length" class="mb-3" padding="lg">
      <template #header>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p class="text-[13px] font-semibold text-ink-1">补货建议 · {{ restockRows.length }} 种物料低于安全库存</p>
            <p class="mt-0.5 text-[12px] text-ink-3">按缺口生成采购申请草稿，约 {{ money(restockTotal) }}；价格与供应商到采购页再确认</p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <select v-model="restockPid" class="focus-ring h-9 rounded-[10px] border border-glass-line bg-nv-2 px-2.5 text-[12px] text-ink-1" aria-label="补货归属项目">
              <option value="">选择归属项目</option>
              <option v-for="p in restockProjects" :key="p.id" :value="p.id">{{ p.name }}</option>
            </select>
            <GlassButton size="sm" :disabled="restockBusy || !restockPid" @click="createRestockOrder">
              {{ restockBusy ? '生成中…' : '一键生成采购申请' }}
            </GlassButton>
          </div>
        </div>
      </template>
      <ul class="grid gap-1.5 sm:grid-cols-2">
        <li v-for="m in restockRows.slice(0, 8)" :key="m.id" class="flex items-center justify-between gap-2 rounded-[10px] bg-nv-2/60 px-2.5 py-1.5 text-[12px]">
          <span class="min-w-0 truncate text-ink-2">{{ m.name }}<span v-if="m.spec" class="text-ink-4"> · {{ m.spec }}</span></span>
          <span class="t-num shrink-0 text-ink-3">现 {{ m.stock }}/安全 {{ m.safeStock }} {{ m.unit }} · 建议 <b class="text-ink-1">{{ m.shortage }}</b></span>
        </li>
      </ul>
      <p v-if="restockRows.length > 8" class="mt-1.5 text-[12px] text-ink-4">另有 {{ restockRows.length - 8 }} 种，生成时会一并带入</p>
    </GlassCard>

    <!-- 仓库与余额 -->
    <template v-if="tab === 'stock'">
      <div class="mb-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        <button
          v-for="w in warehouses"
          :key="w.id"
          type="button"
          class="focus-ring rounded-[16px] border px-3.5 py-3 text-left transition-colors"
          :class="w.id === activeWh ? 'border-accent/60 bg-accent/8' : 'border-glass-line bg-nv-1 hover:bg-nv-2'"
          @click="pickWh(w.id)"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="truncate text-[13px] font-medium text-ink-1">{{ w.name }}</span>
            <GlassBadge :label="w.type === 'main' ? '实体仓' : '虚拟仓'" :tone="w.type === 'main' ? 'accent' : 'violet'" size="xs" />
          </div>
          <p class="t-num mt-1 text-[12px] text-ink-3">{{ money(w.amount) }} · <template v-if="w.quantityLabel">{{ w.quantityLabel }} · </template>{{ w.skus }} 种物料</p>
        </button>
      </div>

      <div v-if="quarantine.length" class="mb-3 rounded-[16px] border border-warn/40 bg-warn/8 px-3.5 py-3">
        <p class="text-[13px] font-medium text-ink-1">隔离库存（不占可用库存）</p>
        <ul class="mt-1.5 space-y-1">
          <li v-for="q in quarantine" :key="q.warehouse + q.materialId" class="flex items-center justify-between gap-2 text-[12px]">
            <span class="min-w-0 truncate text-ink-2">{{ q.warehouseName }} · {{ q.name }}</span>
            <span class="flex shrink-0 items-center gap-2">
              <span class="t-num text-ink-3">{{ q.qty }} {{ q.unit }} · {{ money(q.amount) }}</span>
              <GlassButton size="xs" variant="ghost" @click="scrapQuarantine(q)">报废出账</GlassButton>
            </span>
          </li>
        </ul>
        <p class="mt-1 text-[12px] text-ink-4">待维修/已损坏/待报废的货还在公司账上，但不能再发给项目；报废分两步，这里核对无误后再「报废出账」</p>
      </div>

      <GlassCard :title="activeInfo?.name ?? '余额'" padding="lg">
        <template #header>
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 class="text-[14px] font-semibold text-ink-1">{{ activeInfo?.name ?? '余额' }}</h3>
              <p class="mt-0.5 text-[12px] text-ink-4">
                {{ activeWh === WAREHOUSE_MAIN ? '大库余额 = 公司总库存 − 各项目仓，货离开大库但没领用时挂在项目仓' : '项目仓只进不出会一直挂账，完工前必须退库或报损清零' }}
              </p>
            </div>
            <div class="flex gap-2">
              <GlassButton v-if="activeProjectId" size="xs" variant="ghost" @click="liquidateCurrent">一键清算（退库）</GlassButton>
              <GlassButton v-if="activeWh !== WAREHOUSE_MAIN" size="xs" variant="secondary" @click="open('issue', activeProjectId)">从这里领用</GlassButton>
            </div>
          </div>
        </template>

        <GlassEmpty v-if="!rows.length" text="这个仓还没有结存" />
        <!-- 手机端：六列余额表横拖会丢掉金额，改成卡片 -->
        <div v-if="rows.length" class="divide-y divide-glass-line sm:hidden">
          <div v-for="r in rows" :key="'bal-' + r.materialId" class="flex items-start justify-between gap-3 py-3">
            <div class="min-w-0 flex-1">
              <p class="truncate text-[13px] text-ink-1">{{ r.name }}</p>
              <p class="mt-1 truncate text-[12px] text-ink-4">
                {{ r.spec || '—' }} · 均价 <span class="t-num">{{ money(r.avgCost) }}</span>
              </p>
              <p class="mt-1 text-[12px] text-ink-4">
                <GlassBadge :label="r.serialized ? '按台（序列号）' : '按数量'" :tone="r.serialized ? 'violet' : 'accent'" size="xs" />
              </p>
            </div>
            <div class="shrink-0 text-right">
              <p class="t-num text-[15px] font-semibold text-ink-1">{{ r.qty }}</p>
              <p class="text-[12px] text-ink-4">{{ r.unit }} · {{ money(r.amount) }}</p>
            </div>
          </div>
        </div>
        <div v-if="rows.length" class="hidden overflow-x-auto sm:block">
          <table class="w-full text-[13px]">
            <thead>
              <tr class="border-b border-glass-line text-left text-[12px] text-ink-3">
                <th class="py-2 pr-3 font-medium">物料</th>
                <th class="py-2 pr-3 font-medium">规格</th>
                <th class="py-2 pr-3 text-right font-medium">数量</th>
                <th class="py-2 pr-3 text-right font-medium">均价</th>
                <th class="py-2 pr-3 text-right font-medium">金额</th>
                <th class="py-2 font-medium">管理方式</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in rows" :key="r.materialId" class="border-b border-glass-line/60">
                <td class="py-2 pr-3 text-ink-1">{{ r.name }}</td>
                <td class="py-2 pr-3 text-ink-3">{{ r.spec || '—' }}</td>
                <td class="t-num py-2 pr-3 text-right text-ink-1">{{ r.qty }} {{ r.unit }}</td>
                <td class="t-num py-2 pr-3 text-right text-ink-3">{{ money(r.avgCost) }}</td>
                <td class="t-num py-2 pr-3 text-right text-ink-1">{{ money(r.amount) }}</td>
                <td class="py-2">
                  <GlassBadge :label="r.serialized ? '按台（序列号）' : '按数量'" :tone="r.serialized ? 'violet' : 'accent'" size="xs" />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </GlassCard>
    </template>

    <!-- 材料申请 -->
    <template v-else-if="tab === 'request'">
      <GlassCard title="项目材料申请" padding="lg">
        <p class="mb-2 text-[12px] text-ink-4">
          申请只是需求，不动库存；仓库按实际发放数量出库（大库 → 项目仓），未发部分继续留在这里
        </p>
        <div v-if="requests.length" class="overflow-x-auto">
          <table class="w-full text-[13px]">
            <thead>
              <tr class="border-b border-glass-line text-left text-[12px] text-ink-3">
                <th class="py-2 pr-3 font-medium">申请单</th>
                <th class="py-2 pr-3 font-medium">项目</th>
                <th class="py-2 pr-3 font-medium">物料</th>
                <th class="py-2 pr-3 text-right font-medium">申请</th>
                <th class="py-2 pr-3 text-right font-medium">已发</th>
                <th class="py-2 pr-3 text-right font-medium">待发</th>
                <th class="py-2 pr-3 font-medium">状态</th>
                <th class="py-2 font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in requests" :key="r.doc.id" class="border-b border-glass-line/60">
                <td class="t-num py-2 pr-3 text-ink-1">{{ r.doc.code }}</td>
                <td class="py-2 pr-3 text-ink-2">
                  {{ app.projects.find((p) => p.id === r.doc.projectId)?.name ?? r.doc.projectId }}
                </td>
                <td class="py-2 pr-3 text-ink-2">
                  <span v-for="l in r.doc.lines" :key="l.materialId" class="mr-1">
                    {{ l.materialName }} {{ l.quantity }}{{ l.unit ?? '' }}
                  </span>
                </td>
                <td class="t-num py-2 pr-3 text-right">{{ r.applied }}</td>
                <td class="t-num py-2 pr-3 text-right">{{ r.issued }}</td>
                <td class="t-num py-2 pr-3 text-right" :class="r.remaining ? 'text-warn' : 'text-ink-4'">{{ r.remaining }}</td>
                <td class="py-2 pr-3">
                  <GlassBadge :label="REQ_STATUS[r.status].label" :tone="REQ_STATUS[r.status].tone" size="xs" />
                </td>
                <td class="py-2">
                  <GlassButton
                    v-if="r.status === 'pending' || r.status === 'partial'"
                    size="xs"
                    variant="secondary"
                    @click="openDispatch(r)"
                  >
                    按申请实发
                  </GlassButton>
                  <span v-else class="text-[12px] text-ink-4">—</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <GlassEmpty v-else text="还没有申请单，点上方「材料申请」建一张" />
      </GlassCard>

    </template>

    <!-- 单据流水（含搜索 / 类型筛选 / 详情 / 作废冲账） -->
    <StockDocListPanel
      v-else-if="tab === 'docs'"
      :docs="docs"
      :loading="busy"
      :can-edit="canEdit('material')"
      :project-name-of="projectNameOf"
      @view="showDoc"
      @create-in="open('receive')"
      @create-out="open('issue')"
      @void="voidDoc"
    />

    <!-- 收发存汇总 -->
    <template v-else-if="tab === 'summary'">
    <GlassCard title="账实对账（档案 vs 流水）" padding="lg" class="mb-3">
      <p v-if="!recon.length" class="py-4 text-center text-[12px] text-ink-4">档案数与流水结存全部一致，没有需要处理的差异</p>
      <template v-else>
        <p class="mb-2 text-[12px] text-ink-4">{{ reconStat.count }} 种物料有差异 · 差额合计 {{ reconStat.diffQty }} · 缺单据 {{ reconStat.noDoc }} 笔 · 缺仓位 {{ reconStat.missing }} 笔<span v-if="reconStat.negative"> · 负结存 {{ reconStat.negative }} 种</span></p>
        <div class="hidden overflow-x-auto sm:block">
          <table class="w-full text-[13px]">
            <thead>
              <tr class="border-b border-glass-line text-left text-[12px] text-ink-3">
                <th class="py-2 pr-3 font-medium">物料</th>
                <th class="py-2 pr-3 text-right font-medium">档案</th>
                <th class="py-2 pr-3 text-right font-medium">流水结存</th>
                <th class="py-2 pr-3 text-right font-medium">差额</th>
                <th class="py-2 pr-3 text-right font-medium">流水</th>
                <th class="py-2 pr-3 font-medium">原因与建议</th>
                <th class="py-2 font-medium">处理</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in reconHead" :key="r.materialId" class="border-b border-glass-line/60">
                <td class="py-2 pr-3 text-ink-1"><span class="text-ink-3">{{ r.code }}</span> {{ r.name }}</td>
                <td class="t-num py-2 pr-3 text-right text-ink-1">{{ r.stock }} {{ r.unit }}</td>
                <td class="t-num py-2 pr-3 text-right" :class="r.ledger < 0 ? 'text-warn' : 'text-ink-2'">{{ r.ledger }} {{ r.unit }}</td>
                <td class="t-num py-2 pr-3 text-right font-medium" :class="r.diff === 0 ? 'text-ink-3' : 'text-warn'">{{ r.diff > 0 ? '+' : '' }}{{ r.diff }}</td>
                <td class="t-num py-2 pr-3 text-right text-ink-3">{{ r.txn }} 笔</td>
                <td class="py-2 pr-3 text-ink-2">{{ r.advice }}</td>
                <td class="py-2">
                  <GlassButton v-if="canEdit('material')" variant="ghost" size="sm" @click="openStocktakeFor(r)">盘点</GlassButton>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <!-- 手机端：宽表换卡片，避免差额与建议被裁掉 -->
        <div class="divide-y divide-glass-line sm:hidden">
          <div v-for="r in reconHead" :key="r.materialId" class="py-3">
            <div class="flex items-start justify-between gap-3">
              <p class="min-w-0 flex-1 truncate text-[13px] text-ink-1"><span class="text-ink-3">{{ r.code }}</span> {{ r.name }}</p>
              <span class="shrink-0 rounded-full bg-nv-1 px-2 py-0.5 text-[12px] font-medium" :class="r.diff === 0 ? 'text-ink-3' : 'text-warn'">差 {{ r.diff > 0 ? '+' : '' }}{{ r.diff }}</span>
            </div>
            <p class="mt-1 text-[12px] text-ink-4">
              档案 <span class="t-num text-ink-2">{{ r.stock }}</span> {{ r.unit }} · 流水
              <span class="t-num" :class="r.ledger < 0 ? 'text-warn' : 'text-ink-2'">{{ r.ledger }}</span> {{ r.unit }} · {{ r.txn }} 笔
            </p>
            <p class="mt-2 text-[12px] leading-5 text-ink-3">{{ r.advice }}</p>
            <GlassButton v-if="canEdit('material')" variant="ghost" size="sm" class="mt-2" @click="openStocktakeFor(r)">盘点</GlassButton>
          </div>
        </div>
        <button v-if="recon.length > 6" type="button" class="mt-2 text-[12px] text-accent underline underline-offset-2" @click="reconOpen = !reconOpen">{{ reconOpen ? '收起' : `查看全部 ${recon.length} 种` }}</button>
        <p class="mt-3 rounded-lg bg-nv-1 px-3 py-2 text-[12px] text-ink-3">处理口径：有单据的差异走「盘点」按实盘数调平并生成盘盈/盘亏流水；没单据的历史入库先补单，再核对。所有调整都会留单据与操作留痕，可作废回滚。</p>
      </template>
    </GlassCard>

    <GlassCard title="收发存汇总" padding="lg">
      <p class="mb-2 text-[12px] text-ink-4">期末 = 累计入库 − 累计领用/出库；在项目量单独列出，不等于消耗</p>
      <div class="hidden overflow-x-auto sm:block">
        <table class="w-full text-[13px]">
          <thead>
            <tr class="border-b border-glass-line text-left text-[12px] text-ink-3">
              <th class="py-2 pr-3 font-medium">物料</th>
              <th class="py-2 pr-3 text-right font-medium">累计入库</th>
              <th class="py-2 pr-3 text-right font-medium">入库金额</th>
              <th class="py-2 pr-3 text-right font-medium">领用/出库</th>
              <th class="py-2 pr-3 text-right font-medium">出库金额</th>
              <th class="py-2 pr-3 text-right font-medium">在项目</th>
              <th class="py-2 text-right font-medium">期末结存</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in summary" :key="r.materialId" class="border-b border-glass-line/60">
              <td class="py-2 pr-3 text-ink-1">{{ r.name }}</td>
              <td class="t-num py-2 pr-3 text-right text-ink-1">{{ r.inQty }} {{ r.unit }}</td>
              <td class="t-num py-2 pr-3 text-right text-ink-3">{{ money(r.inAmount) }}</td>
              <td class="t-num py-2 pr-3 text-right text-ink-1">{{ r.outQty }}</td>
              <td class="t-num py-2 pr-3 text-right text-ink-3">{{ money(r.outAmount) }}</td>
              <td class="t-num py-2 pr-3 text-right text-ink-2">{{ r.projectQty }}</td>
              <td class="t-num py-2 text-right font-medium text-ink-1">{{ r.stockQty }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <!-- 手机端：七列宽表换卡片，结存与金额一屏看全 -->
      <div class="divide-y divide-glass-line sm:hidden">
        <div v-for="r in summary" :key="'m-' + r.materialId" class="flex items-start justify-between gap-3 py-3">
          <div class="min-w-0 flex-1">
            <p class="truncate text-[13px] text-ink-1">{{ r.name }}</p>
            <p class="mt-1 text-[12px] text-ink-4">
              入 <span class="t-num text-ink-2">{{ r.inQty }}</span>{{ r.unit }} · {{ money(r.inAmount) }} ·
              出 <span class="t-num text-ink-2">{{ r.outQty }}</span> · 在项目 <span class="t-num text-ink-2">{{ r.projectQty }}</span>
            </p>
          </div>
          <p class="shrink-0 text-right text-[12px] text-ink-4">
            期末<br /><span class="t-num text-[15px] font-semibold text-ink-1">{{ r.stockQty }}</span>
          </p>
        </div>
      </div>
      <p v-if="!summary.length" class="py-6 text-center text-[12px] text-ink-4">还没有库存流水</p>
    </GlassCard>
    </template>

    <!-- 库龄与台账 -->
    <template v-else-if="tab === 'aging'">
      <GlassCard title="库龄（大库）" padding="lg">
        <!-- 手机端：六列宽表横拖看不到金额和分档，改成卡片 -->
        <div v-if="aging.length" class="divide-y divide-glass-line sm:hidden">
          <div v-for="r in aging" :key="'a-' + r.materialId" class="flex items-start justify-between gap-3 py-3">
            <div class="min-w-0 flex-1">
              <p class="truncate text-[13px] text-ink-1">{{ r.name }}</p>
              <p class="mt-1 text-[12px] text-ink-4">
                结存 <span class="t-num text-ink-2">{{ r.qty }}</span> · {{ money(r.amount) }} · 最后入库
                <span class="t-num">{{ r.lastIn ?? '—' }}</span>
              </p>
            </div>
            <div class="shrink-0 text-right">
              <GlassBadge :label="r.bucket" :tone="r.days > 180 ? 'warn' : 'accent'" size="xs" />
              <p class="mt-1 t-num text-[12px] text-ink-4">{{ r.days }} 天</p>
            </div>
          </div>
        </div>
        <div v-if="aging.length" class="hidden overflow-x-auto sm:block">
          <table class="w-full text-[13px]">
            <thead>
              <tr class="border-b border-glass-line text-left text-[12px] text-ink-3">
                <th class="py-2 pr-3 font-medium">物料</th>
                <th class="py-2 pr-3 text-right font-medium">结存</th>
                <th class="py-2 pr-3 text-right font-medium">金额</th>
                <th class="py-2 pr-3 font-medium">最后入库</th>
                <th class="py-2 pr-3 text-right font-medium">库龄</th>
                <th class="py-2 font-medium">分档</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in aging" :key="r.materialId" class="border-b border-glass-line/60">
                <td class="py-2 pr-3 text-ink-1">{{ r.name }}</td>
                <td class="t-num py-2 pr-3 text-right">{{ r.qty }}</td>
                <td class="t-num py-2 pr-3 text-right">{{ money(r.amount) }}</td>
                <td class="t-num py-2 pr-3 text-ink-3">{{ r.lastIn ?? '—' }}</td>
                <td class="t-num py-2 pr-3 text-right">{{ r.days }} 天</td>
                <td class="py-2">
                  <GlassBadge :label="r.bucket" :tone="r.days > 180 ? 'warn' : 'accent'" size="xs" />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <GlassEmpty v-if="!aging.length" text="大库还没有结存" />
      </GlassCard>

      <GlassCard class="mt-3" title="设备台账校验" padding="lg">
        <div class="mb-2 flex flex-wrap items-start justify-between gap-2">
          <p class="text-[12px] text-ink-4">
            按台管理的物料（serialized），台账在手数量应等于公司总库存；有实物没建档会在这里报出来，可一键补建
          </p>
          <GlassButton size="xs" variant="secondary" :disabled="busy" @click="backfillLedger()">补建台账</GlassButton>
        </div>
        <div v-if="!deviceDiff.length" class="rounded-[14px] bg-ok/10 px-3 py-2 text-[12px] text-ok">设备数量相符</div>
        <ul v-else class="space-y-2">
          <li v-for="d in deviceDiff" :key="d.materialId" class="flex items-center justify-between gap-2 rounded-[14px] bg-risk/8 px-3 py-2 text-[12px]">
            <span class="min-w-0 truncate text-ink-1">{{ d.name }}</span>
            <span class="flex shrink-0 items-center gap-2">
              <span class="t-num text-risk">台账 {{ d.ledger }} 台 / 库存 {{ d.balance }} 台（差 {{ d.diff }}）</span>
              <GlassButton v-if="d.diff < 0" size="xs" variant="ghost" @click="backfillLedger(d.materialId)">补建</GlassButton>
            </span>
          </li>
        </ul>
      </GlassCard>
    </template>

    <!-- 物料档案（原「库存管理」入口） -->
    <TabMaterials v-else-if="tab === 'materials'" />

    <!-- 设备台账（原「设备管理」入口） -->
    <TabDevices v-else-if="tab === 'devices'" />

    <!-- 采购与应付 -->
    <TabPurchases v-else-if="tab === 'purchases'" />

    <StockDocDetail :open="docDetailOpen" :doc="docDetail" :can-void="canDo('material', 'void')" @close="docDetailOpen = false" @void="voidFromDetail" />

    <StockMoveModal
      :open="modal.open"
      :mode="modal.mode"
      :project-id="modal.projectId"
      :request-id="modal.requestId"
      :preset-material-id="modal.materialId"
      :max-qty="modal.maxQty"
      @close="modal.open = false"
      @saved="reload"
    />
  </div>
</template>