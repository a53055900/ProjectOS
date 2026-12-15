<script setup lang="ts">
/**
 * 库存中心：把「物资 + 设备」的两套库存并成一套进销存账。
 *
 * 流程固定：采购入库 → 调拨到项目 → 项目领用（结转成本）→ 余料退回 → 项目仓归零。
 * 余额不是存出来的，是流水算出来的；因此这里只负责展示和对账，不直接改数字。
 */
import { computed, onMounted, ref } from 'vue'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import StockMoveModal from '@/components/stock/StockMoveModal.vue'
import { inventoryService, type BalanceRow, type MoveMode, type WarehouseInfo } from '@/services/inventoryService'
import { stockDocService } from '@/services/stockDocService'
import { useAppStore } from '@/stores/app'
import { useToast } from '@/composables/useToast'
import { money } from '@/utils'
import { WAREHOUSE_MAIN, projectIdOfWarehouse, projectWarehouse, type StockDoc } from '@/models'

const app = useAppStore()
const toast = useToast()

const tab = ref<'stock' | 'docs' | 'summary' | 'aging'>('stock')
const TAB_OPTIONS = [
  { value: 'stock', label: '仓库与余额' },
  { value: 'docs', label: '单据流水' },
  { value: 'summary', label: '收发存汇总' },
  { value: 'aging', label: '库龄与台账' },
]

const warehouses = ref<WarehouseInfo[]>([])
const activeWh = ref<string>(WAREHOUSE_MAIN)
const rows = ref<BalanceRow[]>([])
const docs = ref<StockDoc[]>([])
const summary = ref<Awaited<ReturnType<typeof inventoryService.summary>>>([])
const aging = ref<Awaited<ReturnType<typeof inventoryService.aging>>>([])
const deviceDiff = ref<Awaited<ReturnType<typeof inventoryService.deviceDiff>>>([])
const busy = ref(false)

const modal = ref<{ open: boolean; mode: MoveMode; projectId: string }>({ open: false, mode: 'receive', projectId: '' })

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
  } finally {
    busy.value = false
  }
}
onMounted(reload)

async function pickWh(id: string) {
  activeWh.value = id
  rows.value = id === WAREHOUSE_MAIN ? await inventoryService.mainBalances() : await inventoryService.projectBalances(projectIdOfWarehouse(id))
}

function open(mode: MoveMode, projectId = '') {
  const pid = projectId || activeProjectId.value || (app.currentProject?.id ?? '') || ''
  if (['transfer', 'issue', 'return', 'scrap'].includes(mode) && !pid) {
    toast.warn('请先在项目列表里选一个项目，或直接从项目页进入')
    return
  }
  modal.value = { open: true, mode, projectId: pid }
}

async function runDemo() {
  const pid = (app.currentProject?.id ?? '') || app.projects[0]?.id
  if (!pid) {
    toast.warn('还没有项目，先建一个项目再跑演示')
    return
  }
  busy.value = true
  try {
    const r = await inventoryService.demoFlow(pid)
    toast.ok(`演示链路完成：${r.steps.length} 步，项目仓已归零`)
    await reload()
  } catch (e) {
    toast.warn(e instanceof Error ? e.message : '演示失败')
  } finally {
    busy.value = false
  }
}

async function liquidateCurrent() {
  const pid = activeProjectId.value
  if (!pid) return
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

const docLabel: Record<string, string> = { in: '入库', out: '出库', transfer: '调拨', issue: '领用', return: '退库' }
/** 单据动作名：退库与调拨共用 transfer 类型，看去向区分 */
function docKindLabel(d: { kind: string; txType: string; toWhere?: string }): string {
  if (d.txType === 'transfer' && d.toWhere === WAREHOUSE_MAIN) return '退库'
  return docLabel[d.txType] ?? d.txType
}

/** 单据去向：新单据直接读编码；改造前的老单据没有编码，按 kind 推导（入库进大库、领用/出库进消耗） */
function docTo(d: { kind: string; txType: string; toWhere?: string }): string {
  if (d.toWhere) return whName(d.toWhere)
  if (d.kind === 'in') return '中心大库'
  if (d.txType === 'transfer') return '—'
  return '项目消耗'
}

/** 单据来源仓：入库来自供应商，其余按 kind + 项目推导 */
function docFrom(d: { kind: string; projectId?: string; toWhere?: string }): string {
  if (d.kind === 'in') return '供应商'
  const proj = d.projectId ? projectWarehouse(d.projectId) : ''
  if (d.kind === 'transfer') return d.toWhere === WAREHOUSE_MAIN ? whName(proj) : '中心大库'
  return whName(proj) || '中心大库'
}
function whName(id?: string): string {
  if (!id) return '—'
  if (id === WAREHOUSE_MAIN) return '中心大库'
  if (id === 'SCRAP') return '报废'
  if (id === 'CONSUME') return '项目消耗'
  if (id === 'LOSS') return '盘亏'
  const pid = projectIdOfWarehouse(id)
  return app.projects.find((p) => p.id === pid)?.name ?? id
}
</script>

<template>
  <div>
    <PageHeader title="库存中心" :subtitle="`大库 ${money(main?.amount ?? 0)} · 项目在途 ${money(projectTotal.amount)} · 台账差异 ${deviceDiff.length} 项`">
      <template #actions>
        <GlassButton variant="secondary" size="sm" :loading="busy" @click="reload">刷新</GlassButton>
        <GlassButton variant="ghost" size="sm" @click="runDemo">跑一遍演示链路</GlassButton>
        <GlassButton variant="primary" size="sm" @click="open('receive')">采购入库</GlassButton>
      </template>
    </PageHeader>

    <div class="mb-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <GlassCard padding="md">
        <p class="text-[12px] text-ink-3">中心大库</p>
        <p class="t-num mt-1 text-[20px] font-semibold text-ink-1">{{ money(main?.amount ?? 0) }}</p>
        <p class="mt-0.5 text-[12px] text-ink-4">{{ main?.skus ?? 0 }} 个 SKU · {{ main?.qty ?? 0 }} 件</p>
      </GlassCard>
      <GlassCard padding="md">
        <p class="text-[12px] text-ink-3">项目仓（在途）</p>
        <p class="t-num mt-1 text-[20px] font-semibold text-ink-1">{{ money(projectTotal.amount) }}</p>
        <p class="mt-0.5 text-[12px] text-ink-4">{{ projectTotal.skus }} 个 SKU · {{ projectTotal.qty }} 件</p>
      </GlassCard>
      <GlassCard padding="md">
        <p class="text-[12px] text-ink-3">本月领用（材料成本）</p>
        <p class="t-num mt-1 text-[20px] font-semibold text-ink-1">
          {{ money(summary.reduce((a, r) => a + r.outAmount, 0)) }}
        </p>
        <p class="mt-0.5 text-[12px] text-ink-4">按加权均价结转</p>
      </GlassCard>
      <GlassCard padding="md">
        <p class="text-[12px] text-ink-3">设备台账与余额差异</p>
        <p class="t-num mt-1 text-[20px] font-semibold" :class="deviceDiff.length ? 'text-risk' : 'text-ok'">
          {{ deviceDiff.length }} 项
        </p>
        <p class="mt-0.5 text-[12px] text-ink-4">{{ deviceDiff.length ? '台账条数与库存数量不一致' : '全部对平' }}</p>
      </GlassCard>
    </div>

    <div class="mb-3 flex flex-wrap items-center gap-2">
      <GlassSegmented v-model="tab" :options="TAB_OPTIONS" />
      <span class="mx-1 h-4 w-px bg-nv-3" />
      <GlassButton size="sm" variant="secondary" @click="open('transfer')">调拨到项目</GlassButton>
      <GlassButton size="sm" variant="secondary" @click="open('issue')">项目领用</GlassButton>
      <GlassButton size="sm" variant="secondary" @click="open('return')">余料退回</GlassButton>
      <GlassButton size="sm" variant="ghost" @click="open('scrap')">报损</GlassButton>
      <GlassButton size="sm" variant="ghost" @click="open('stocktake')">盘点</GlassButton>
    </div>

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
          <p class="t-num mt-1 text-[12px] text-ink-3">{{ money(w.amount) }} · {{ w.qty }} 件 · {{ w.skus }} SKU</p>
        </button>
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
        <div v-else class="overflow-x-auto">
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

    <!-- 单据流水 -->
    <GlassCard v-else-if="tab === 'docs'" title="库存单据" padding="lg">
      <div class="overflow-x-auto">
        <table class="w-full text-[13px]">
          <thead>
            <tr class="border-b border-glass-line text-left text-[12px] text-ink-3">
              <th class="py-2 pr-3 font-medium">单号</th>
              <th class="py-2 pr-3 font-medium">类型</th>
              <th class="py-2 pr-3 font-medium">货从哪到哪</th>
              <th class="py-2 pr-3 text-right font-medium">金额</th>
              <th class="py-2 pr-3 font-medium">日期</th>
              <th class="py-2 font-medium">经办</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="d in docs" :key="d.id" class="border-b border-glass-line/60">
              <td class="t-num py-2 pr-3 text-ink-1">{{ d.code }}</td>
              <td class="py-2 pr-3">
                <GlassBadge :label="docKindLabel(d)" tone="accent" size="xs" />
                <span v-if="d.voidedAt" class="ml-1 text-[11px] text-risk">已作废</span>
              </td>
              <td class="py-2 pr-3 text-ink-3">{{ docFrom(d) }} → {{ docTo(d) }}</td>
              <td class="t-num py-2 pr-3 text-right text-ink-1">{{ money(d.amount) }}</td>
              <td class="t-num py-2 pr-3 text-ink-3">{{ d.date }}</td>
              <td class="py-2 text-ink-3">{{ d.operator }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="!docs.length" class="py-6 text-center text-[12px] text-ink-4">还没有单据，先点「采购入库」或「跑一遍演示链路」</p>
    </GlassCard>

    <!-- 收发存汇总 -->
    <GlassCard v-else-if="tab === 'summary'" title="收发存汇总" padding="lg">
      <p class="mb-2 text-[12px] text-ink-4">期末 = 累计入库 − 累计领用/出库；在项目量单独列出，不等于消耗</p>
      <div class="overflow-x-auto">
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
      <p v-if="!summary.length" class="py-6 text-center text-[12px] text-ink-4">还没有库存流水</p>
    </GlassCard>

    <!-- 库龄与台账 -->
    <template v-else>
      <GlassCard title="库龄（大库）" padding="lg">
        <div v-if="aging.length" class="overflow-x-auto">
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
        <GlassEmpty v-else text="大库还没有结存" />
      </GlassCard>

      <GlassCard class="mt-3" title="设备台账校验" padding="lg">
        <p class="mb-2 text-[12px] text-ink-4">按台管理的物料（serialized），台账条数必须等于库存数量，差一台就说明有人绕过了单据直接改状态</p>
        <div v-if="!deviceDiff.length" class="rounded-[14px] bg-ok/10 px-3 py-2 text-[12px] text-ok">全部对平</div>
        <ul v-else class="space-y-2">
          <li v-for="d in deviceDiff" :key="d.materialId" class="flex items-center justify-between rounded-[14px] bg-risk/8 px-3 py-2 text-[12px]">
            <span class="text-ink-1">{{ d.name }}</span>
            <span class="t-num text-risk">台账 {{ d.ledger }} 台 / 库存 {{ d.balance }} 台（差 {{ d.diff }}）</span>
          </li>
        </ul>
      </GlassCard>
    </template>

    <StockMoveModal :open="modal.open" :mode="modal.mode" :project-id="modal.projectId" @close="modal.open = false" @saved="reload" />
  </div>
</template>