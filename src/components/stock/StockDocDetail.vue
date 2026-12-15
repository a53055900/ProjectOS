<script setup lang="ts">
/** 库存单据详情：单头信息 + 明细 + 来源链路（采购单 / 供应商 / 领用人 / 任务 / 用途） */
import { computed } from 'vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import { money } from '@/utils'
import { useLookups } from '@/composables/useLookups'
import { STOCK_TX_TYPE, labelOf } from '@/constants'
import type { StockDoc } from '@/models'

const props = defineProps<{ open: boolean; doc: StockDoc | null; canVoid?: boolean }>()
const emit = defineEmits<{ close: []; void: [] }>()

const { projName, empName } = useLookups()

const rows = computed(() => props.doc?.lines ?? [])
/** ISO → 本地「YYYY-MM-DD HH:mm」 */
function fmtTime(iso?: string) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

const totalQty = computed(() => rows.value.reduce((a, l) => a + l.quantity, 0))
const totalAmount = computed(() => rows.value.reduce((a, l) => a + l.quantity * l.unitPrice, 0))

const subject = computed(() => {
  const d = props.doc
  if (!d) return ''
  if (d.sourceType === 'purchase') return `由采购单 ${d.sourceCode || d.sourceId} 到货入库`
  if (d.sourceType === 'legacy') return '历史流水补挂单据'
  return d.kind === 'in' ? '手工入库单' : '手工出库单'
})

const title = computed(() => (props.doc ? `${props.doc.kind === 'in' ? '入库单' : '出库单'} · ${props.doc.code}` : '单据详情'))
</script>

<template>
  <GlassSheet :open="open" :title="title" :subtitle="subject" size="full" @close="emit('close')">
    <div v-if="doc" class="space-y-3 pb-6">
      <div
        v-if="doc.voidedAt"
        class="flex items-start gap-2 rounded-[14px] border border-risk/30 bg-risk/8 px-3 py-2.5"
      >
        <span class="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-risk/15 text-[12px] font-bold text-risk">×</span>
        <div class="min-w-0 text-[12px] leading-relaxed">
          <p class="font-medium text-risk">本单据已作废</p>
          <p class="text-ink-2">
            {{ fmtTime(doc.voidedAt) }} · {{ doc.voidedBy || '—' }}
            <span v-if="doc.voidReason"> · {{ doc.voidReason }}</span>
          </p>
          <p class="text-ink-3">作废时已按明细生成反向冲账流水，库存已回滚；单号保留用于追溯。</p>
        </div>
      </div>
      <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div class="glass rounded-[14px] px-3 py-2.5">
          <p class="text-[12px] text-ink-4">业务类型</p>
          <p class="text-[13px] font-medium text-ink-1">{{ labelOf(STOCK_TX_TYPE, doc.txType) }}</p>
        </div>
        <div class="glass rounded-[14px] px-3 py-2.5">
          <p class="text-[12px] text-ink-4">单据日期</p>
          <p class="t-num text-[13px] font-medium text-ink-1">{{ doc.date }}</p>
        </div>
        <div class="glass rounded-[14px] px-3 py-2.5">
          <p class="text-[12px] text-ink-4">数量合计</p>
          <p class="t-num text-[13px] font-medium text-ink-1">{{ totalQty }}</p>
        </div>
        <div class="glass rounded-[14px] px-3 py-2.5">
          <p class="text-[12px] text-ink-4">金额合计</p>
          <p class="t-num text-[13px] font-medium text-ink-1">{{ money(doc.amount || totalAmount) }}</p>
        </div>
      </div>

      <div class="rounded-[16px] border border-glass-line bg-nv-1/50 p-3">
        <p class="mb-2 text-[12px] font-medium text-ink-2">来源链路</p>
        <ul class="space-y-1.5 text-[12.5px] text-ink-2">
          <li class="flex items-center gap-1.5">
            <span class="text-ink-4">单据</span>
            <span class="font-medium text-ink-1">{{ doc.code }}</span>
            <GlassBadge
              :label="doc.sourceType === 'purchase' ? '采购到货' : doc.sourceType === 'legacy' ? '历史补录' : '手工录入'"
              :tone="doc.sourceType === 'purchase' ? 'accent' : 'idle'"
              size="xs"
            />
          </li>
          <li v-if="doc.sourceCode" class="flex items-center gap-1.5">
            <span class="text-ink-4">采购单</span>
            <span class="font-medium text-ink-1">{{ doc.sourceCode }}</span>
            <span v-if="doc.supplierName" class="text-ink-3">· {{ doc.supplierName }}</span>
          </li>
          <li v-if="!doc.sourceCode && doc.supplierName" class="flex items-center gap-1.5">
            <span class="text-ink-4">供应商</span>
            <span class="text-ink-1">{{ doc.supplierName }}</span>
          </li>
          <li v-if="doc.projectId" class="flex items-center gap-1.5">
            <span class="text-ink-4">项目</span>
            <span class="text-ink-1">{{ projName(doc.projectId) }}</span>
          </li>
          <li v-if="doc.employeeId || doc.employeeName" class="flex items-center gap-1.5">
            <span class="text-ink-4">领用人</span>
            <span class="text-ink-1">{{ doc.employeeName || empName(doc.employeeId) }}</span>
          </li>
          <li v-if="doc.taskName" class="flex items-center gap-1.5">
            <span class="text-ink-4">关联任务</span>
            <span class="text-ink-1">{{ doc.taskName }}</span>
          </li>
          <li v-if="doc.purpose" class="flex items-center gap-1.5">
            <span class="text-ink-4">用途</span>
            <span class="text-ink-1">{{ doc.purpose }}</span>
          </li>
          <li v-if="doc.toWhere" class="flex items-center gap-1.5">
            <span class="text-ink-4">去向</span>
            <span class="text-ink-1">{{ doc.toWhere }}</span>
          </li>
          <li class="flex items-center gap-1.5">
            <span class="text-ink-4">经办</span>
            <span class="text-ink-3">{{ doc.operator || '—' }}</span>
          </li>
          <li v-if="doc.remark" class="text-ink-4">备注：{{ doc.remark }}</li>
        </ul>
      </div>

      <div class="rounded-[16px] border border-glass-line bg-nv-1/50 p-3">
        <p class="mb-2 text-[12px] font-medium text-ink-2">明细（{{ rows.length }} 项）</p>
        <div v-for="(l, i) in rows" :key="i" class="flex items-center justify-between border-t border-glass-line/60 py-2 first:border-t-0">
          <div class="min-w-0">
            <p class="truncate text-[13px] text-ink-1">{{ l.materialName || '—' }}</p><p v-if="l.serials?.length" class="break-all text-sm text-ink-2">厂家 SN · {{l.serials.join('、')}}</p>
            <p class="text-[12px] text-ink-4">{{ l.spec || '—' }} · {{ l.unit || '件' }}</p>
          </div>
          <div class="ml-3 shrink-0 text-right">
            <p class="t-num text-[13px] text-ink-1">{{ l.quantity }} × {{ money(l.unitPrice) }}</p>
            <p class="t-num text-[12px] text-ink-4">{{ money(l.quantity * l.unitPrice) }}</p>
          </div>
        </div>
      </div>

      <p class="text-[12px] text-ink-4">
        本单据已生成 {{ rows.length }} 条库存流水；在库存流水列表里点单号即可回看本页。
      </p>

      <div v-if="canVoid && !doc.voidedAt" class="mt-4 rounded-[14px] border border-risk/25 bg-risk/5 px-3 py-2.5">
        <p class="text-[12px] text-ink-2">录错了？作废本单会按明细生成反向流水冲平库存，原单号保留备查。</p>
        <GlassButton class="mt-2" size="sm" variant="ghost" @click="emit('void')">作废本单</GlassButton>
      </div>
    </div>
  </GlassSheet>
</template>