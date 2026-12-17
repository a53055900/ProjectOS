/**
 * 出入库单据列表面板
 *
 * 从 MaterialsView 抽出：搜索（单号/采购单/领用人/用途）+ 类型筛选 + 列表/卡片双形态。
 * 作废采用「二次确认」（点一次变红字确认，再点执行），避免误触；作废不删数据，只生成反向流水。
 */
<script setup lang="ts">
import { computed, ref } from 'vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import CrudTable from '@/components/crud/CrudTable.vue'
import { ArrowDownToLine, ArrowUpFromLine, Search } from '@lucide/vue'
import { useToast } from '@/composables/useToast'
import type { StockDoc, StockDocKind } from '@/models'

const props = defineProps<{
  docs: StockDoc[]
  loading?: boolean
  canEdit: boolean
  /** 项目名解析（父级持有项目字典） */
  projectNameOf: (id?: string) => string
  /** 服务端分页：传入后筛选/搜索/翻页全部交给父级请求，组件只做展示 */
  paging?: { page: number; pageSize: number; total: number }
  /** 受控关键字（服务端搜索时由父级持有） */
  keyword?: string
  /** 受控类型筛选 */
  kind?: 'all' | StockDocKind
}>()

const emit = defineEmits<{
  view: [doc: StockDoc]
  'create-in': []
  'create-out': []
  void: [doc: StockDoc]
  'update:keyword': [kw: string]
  'update:kind': [kind: 'all' | StockDocKind]
  'update:page': [page: number]
  'update:pageSize': [pageSize: number]
}>()

const toast = useToast()

const localKeyword = ref('')
const localKind = ref<'all' | StockDocKind>('all')
/** 服务端模式下用父级受控值，本地模式退回内部状态 */
const serverMode = computed(() => Boolean(props.paging))
const docKeyword = computed({
  get: () => (props.keyword !== undefined ? props.keyword : localKeyword.value),
  set: (v: string) => { localKeyword.value = v; emit('update:keyword', v) },
})
const docKindFilter = computed({
  get: () => (props.kind !== undefined ? props.kind : localKind.value),
  set: (v: 'all' | StockDocKind) => { localKind.value = v; emit('update:kind', v) },
})
const pendingVoid = ref('')

/**
 * 列宽收敛到 6 列：日期并进单据号、来源并进对象列，
 * 桌面端 1366 宽也不需要横向滚动（之前 8 列会把操作列挤出可视区）。
 */
const docColumns = [
  { key: 'code', label: '单据号', width: '186px' },
  { key: 'kind', label: '类型', width: '76px' },
  { key: 'target', label: '来源 / 项目 · 领用人' },
  { key: 'qty', label: '数量', align: 'right' as const, width: '80px' },
  { key: 'amount', label: '金额', align: 'right' as const, width: '110px' },
  { key: 'act', label: '操作', align: 'right' as const, width: '146px' },
]

const docRows = computed(() => {
  // 服务端已按关键字 / 类型筛过，直接展示这一页
  if (serverMode.value) return props.docs
  const kw = docKeyword.value.trim().toLowerCase()
  return props.docs.filter((d) => {
    if (docKindFilter.value !== 'all' && d.kind !== docKindFilter.value) return false
    if (!kw) return true
    const hay = [d.code, d.sourceCode, d.supplierName, d.employeeName, d.purpose, d.operator].filter(Boolean).join(' ').toLowerCase()
    return hay.includes(kw)
  })
})

function docSourceLabel(d: StockDoc) {
  if (d.sourceType === 'purchase') return `采购单 ${d.sourceCode || '—'}`
  if (d.sourceType === 'legacy') return '历史手工流水'
  return d.kind === 'in' ? '手工入库' : d.txType === 'issue' ? '领用出库' : d.txType === 'return' ? '返库' : '手工出库'
}
function docQty(d: StockDoc) {
  return d.lines.reduce((a, l) => a + (l.quantity || 0), 0)
}
function docTarget(d: StockDoc) {
  const proj = d.projectId ? props.projectNameOf(d.projectId) : ''
  if (d.employeeName && proj) return `${d.employeeName} · ${proj}`
  return d.employeeName || proj || '—'
}

function askVoid(d: StockDoc) {
  if (d.voidedAt) {
    toast.info('该单据已作废', `${d.code} · ${d.voidReason || ''}`)
    return
  }
  if (pendingVoid.value !== d.id) {
    pendingVoid.value = d.id
    // 第一次点击只是「上膛」，必须说清楚，否则会被当成按钮没反应
    toast.warn('再点一次确认作废', `${d.code} 会生成反向流水冲平库存，原单留痕但不可再用`)
    return
  }
  pendingVoid.value = ''
  emit('void', d)
}
</script>

<template>
  <div>
    <GlassCard padding="sm" class="mb-3">
      <div class="flex flex-wrap items-center gap-2.5">
        <div class="min-w-[200px] flex-1">
          <GlassInput v-model="docKeyword" size="sm" type="search" placeholder="搜索单据号 / 采购单 / 领用人 / 用途">
            <template #icon><Search class="h-4 w-4" /></template>
          </GlassInput>
        </div>
        <GlassSegmented
          v-model="docKindFilter"
          :options="[{ value: 'all', label: '全部' }, { value: 'in', label: '入库单' }, { value: 'out', label: '出库单' }]"
          size="sm"
        />
        <div class="ml-auto flex items-center gap-2">
          <span class="text-[12px] text-ink-3">共 {{ docRows.length }} 张</span>
          <GlassButton v-if="canEdit" size="sm" variant="primary" @click="emit('create-in')">
            <ArrowDownToLine class="h-3.5 w-3.5" />入库单
          </GlassButton>
          <GlassButton v-if="canEdit" size="sm" @click="emit('create-out')">
            <ArrowUpFromLine class="h-3.5 w-3.5" />出库单
          </GlassButton>
        </div>
      </div>
    </GlassCard>

    <CrudTable
      :columns="docColumns"
      :rows="docRows"
      :loading="loading"
      :row-key="(r) => r.id"
      :paging="paging"
      empty-text="暂无单据，点右上角新建入库单 / 出库单"
      @update:page="(p: number) => emit('update:page', p)"
      @update:page-size="(n: number) => emit('update:pageSize', n)"
    >
      <template #row="{ row }">
        <td class="whitespace-nowrap px-4 py-3">
          <button
            type="button"
            class="text-[12.5px] font-medium whitespace-nowrap text-accent hover:opacity-70"
            @click.stop="emit('view', row)"
          >{{ row.code }}</button>
          <p class="mt-0.5 flex items-center gap-1.5 text-[12px] text-ink-4">
            <span>{{ row.date }}</span>
            <span v-if="row.voidedAt" class="rounded-full bg-nv-4 px-1.5 py-0.5 text-[12px] text-ink-3">已作废</span>
          </p>
        </td>
        <td class="px-4 py-3">
          <span class="rounded-full px-2 py-0.5 text-[12px] font-medium" :class="row.kind === 'in' ? 'bg-ok/12 text-ok' : 'bg-risk/12 text-risk'">
            {{ row.kind === 'in' ? '入库' : '出库' }}
          </span>
        </td>
        <td class="px-4 py-3">
          <p class="max-w-[240px] truncate text-[12.5px] text-ink-2">{{ docTarget(row) }}</p>
          <p class="max-w-[240px] truncate text-[12px] text-ink-4">{{ docSourceLabel(row) }}</p>
        </td>
        <td class="whitespace-nowrap px-4 py-3 text-right font-semibold" :class="row.voidedAt ? 'text-ink-4 line-through' : row.kind === 'in' ? 'text-ok' : 'text-risk'">
          {{ row.kind === 'in' ? '+' : '-' }}{{ docQty(row) }}
        </td>
        <td class="whitespace-nowrap px-4 py-3 text-right text-ink-2">¥{{ row.amount.toLocaleString() }}</td>
        <td class="whitespace-nowrap px-4 py-3 text-right">
          <div class="flex items-center justify-end gap-1">
            <GlassButton size="xs" variant="ghost" @click.stop="emit('view', row)">查看</GlassButton>
            <GlassButton
              v-if="canEdit && !row.voidedAt"
              size="xs"
              :variant="pendingVoid === row.id ? 'danger' : 'ghost'"
              class="whitespace-nowrap"
              @click.stop="askVoid(row)"
            >
              {{ pendingVoid === row.id ? '确认作废' : '作废' }}
            </GlassButton>
          </div>
        </td>
      </template>

      <template #card="{ row }">
        <div class="rounded-[16px] border border-glass-line bg-nv-2/60 p-3.5" @click.stop="emit('view', row)">
          <div class="flex items-center gap-2">
            <span class="text-[13px] font-semibold text-accent">{{ row.code }}</span>
            <span
              class="rounded-full px-2 py-0.5 text-[12px] font-medium"
              :class="row.kind === 'in' ? 'bg-ok/12 text-ok' : 'bg-risk/12 text-risk'"
            >
              {{ row.kind === 'in' ? '入库' : '出库' }}
            </span>
            <span v-if="row.voidedAt" class="rounded-full bg-nv-4 px-1.5 py-0.5 text-[12px] text-ink-3">已作废</span>
            <span class="ml-auto text-[13px] font-semibold" :class="row.voidedAt ? 'text-ink-4 line-through' : row.kind === 'in' ? 'text-ok' : 'text-risk'">
              {{ row.kind === 'in' ? '+' : '-' }}{{ docQty(row) }}
            </span>
          </div>
          <p class="mt-1.5 truncate text-[12px] text-ink-3">{{ row.date }} · {{ docSourceLabel(row) }}</p>
          <p class="mt-1 flex items-center gap-2 text-[12px] text-ink-2">
            <span class="min-w-0 flex-1 truncate">{{ docTarget(row) }}</span>
            <span class="shrink-0">¥{{ row.amount.toLocaleString() }}</span>
          </p>
          <!-- 手机上表格会折成卡片，桌面那一列操作跟着消失，这里补回可点的动作 -->
          <div class="mt-2.5 flex items-center justify-end gap-1.5 border-t border-glass-line/60 pt-2">
            <GlassButton size="xs" variant="ghost" @click.stop="emit('view', row)">查看</GlassButton>
            <GlassButton
              v-if="canEdit && !row.voidedAt"
              size="xs"
              :variant="pendingVoid === row.id ? 'danger' : 'ghost'"
              class="whitespace-nowrap"
              @click.stop="askVoid(row)"
            >
              {{ pendingVoid === row.id ? '确认作废' : '作废' }}
            </GlassButton>
          </div>
        </div>
      </template>
    </CrudTable>
  </div>
</template>