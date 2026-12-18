<script setup lang="ts">
/**
 * 分包用工对账单 · 批量打印
 * 一次把全部分包商的对账单排成 A4 多页，一人一页，直接「打印 → 另存为 PDF」，
 * 拿出去让各家挨个签字，不用一个个点。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import LaborStatementSheet from '@/components/print/LaborStatementSheet.vue'
import PerforationSeal from '@/components/print/PerforationSeal.vue'
import { useSheetPages } from '@/composables/useSheetPages'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import { laborService } from '@/services/laborService'
import { projectService } from '@/services/projectService'
import { useSettingsStore } from '@/stores/settings'
import { remoteBlobHeaders, remoteBlobUrl } from '@/data/remote'
import { n2 } from '@/utils'
import type { LaborAccount, Project } from '@/models'
import { cmpText } from '@/utils/sort'

const settings = useSettingsStore()
void settings.hydrateOnce()

/** 打印区根节点：用来量每张纸的页数 */
const rootEl = ref<HTMLElement | null>(null)
const { counts } = useSheetPages(rootEl)

/** 自动盖章（设置里可关） */
const sealSrc = computed(() =>
  settings.settings.sealAutoStamp === false ? undefined : settings.settings.orgSeal || undefined,
)

const accounts = ref<LaborAccount[]>([])
const projects = ref<Project[]>([])
const loading = ref(true)
const loadError = ref('')
const printedAt = ref(new Date())
const proofUrls = ref<Record<string, string>>({})
/** all = 全部在册；due = 只打还欠钱的；active = 只打有流水的 */
const scope = ref<'due' | 'all'>('due')

const scopeOptions = [
  { value: 'due', label: '只打欠款的' },
  { value: 'all', label: '全部在册' },
]

onMounted(async () => {
  try {
    const [data, list] = await Promise.all([laborService.loadAll(), projectService.list()])
    accounts.value = [...data.accounts].sort((a, b) => b.due - a.due || cmpText(a.sub.name, b.sub.name))
    projects.value = list
    document.title = '对账单 · 批量打印'
    await loadProofImages()
    await document.fonts?.ready
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : '数据没加载出来'
  } finally {
    loading.value = false
  }
})

onBeforeUnmount(() => {
  document.title = '弱电项目工作台'
})

/** 每人最多带 2 张凭证，批量时控制总张数，免得一次加载几十张大图 */
async function loadProofImages() {
  const picked: string[] = []
  for (const a of accounts.value) {
    const ids = a.entries
      .filter((e) => e.voucherFileId && /\.(png|jpe?g|webp|gif)$/i.test(e.voucherName || ''))
      .slice(-2)
      .map((e) => e.voucherFileId as string)
    picked.push(...ids)
  }
  for (const id of picked.slice(0, 24)) {
    try {
      const res = await fetch(remoteBlobUrl(id), { headers: remoteBlobHeaders(), credentials: 'same-origin' })
      if (res.ok) proofUrls.value[id] = URL.createObjectURL(await res.blob())
    } catch {
      /* 单张取不到不影响单据 */
    }
  }
}

const projectNames = computed(() => Object.fromEntries(projects.value.map((p) => [p.id, p.name])))
const projectCodes = computed(() => Object.fromEntries(projects.value.map((p) => [p.id, p.code])))

const sheets = computed(() => {
  const base = scope.value === 'due' ? accounts.value.filter((a) => a.due > 0) : accounts.value
  return base.filter((a) => a.entries.length > 0 || a.due !== 0)
})

/**
 * 每张纸占几页 + 骑缝章从第几条起切。
 * 批量打印时把整批当成一份多页文件，章条依次往后排，叠起来才是完整一枚公章。
 */
const pageInfo = computed(() => {
  let start = 0
  return sheets.value.map((_, i) => {
    const pages = counts.value[i] ?? 1
    const info = { pages, start }
    start += pages
    return info
  })
})

const grand = computed(() => ({
  payable: n2(sheets.value.reduce((s, a) => s + a.payable, 0)),
  paid: n2(sheets.value.reduce((s, a) => s + a.paid, 0)),
  due: n2(sheets.value.reduce((s, a) => s + a.due, 0)),
}))

const stamp = computed(() => {
  const d = printedAt.value
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
})

const printedText = computed(() => {
  const d = printedAt.value
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
})

const docNoOf = (a: LaborAccount, i: number) =>
  `FB-${projectCodes.value[a.sub.projectId]?.trim() || a.sub.projectId?.slice(-6) || 'P'}-${stamp.value}-${String(i + 1).padStart(2, '0')}`

const money = (n: number) => `¥${n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

function print() {
  window.print()
}

function back() {
  window.close()
  setTimeout(() => {
    if (!window.closed) location.hash = '#/labor'
  }, 120)
}
</script>

<template>
  <div ref="rootEl" class="doc-page">
    <div class="doc-toolbar">
      <div class="doc-toolbar-inner">
        <button type="button" class="tb-btn" @click="back">返回台账</button>
        <span class="tb-title">分包用工对账单 · 批量打印</span>
        <GlassSegmented v-model="scope" :options="scopeOptions" size="sm" class="tb-seg-wrap" />
        <button type="button" class="tb-btn tb-primary" @click="print">打印 {{ sheets.length }} 张 / 另存为 PDF</button>
      </div>
      <p class="tb-hint">
        共 {{ sheets.length }} 张，一人一页；合计应付 {{ money(grand.payable) }} · 已付 {{ money(grand.paid) }} · 欠
        {{ money(grand.due) }}。打印时选 A4、缩放 100%、取消页眉页脚。
      </p>
    </div>

    <div v-if="loading" class="doc-sheet doc-loading">正在排版 {{ accounts.length }} 份对账单…</div>
    <div v-else-if="loadError" class="doc-sheet doc-loading">
      <p>批量对账单没能生成：{{ loadError }}</p>
      <button type="button" class="tb-btn" @click="back">返回台账</button>
    </div>
    <div v-else-if="!sheets.length" class="doc-sheet doc-loading">
      <p>当前范围内没有需要对账的分包商（没有欠款或没有流水）。</p>
      <button type="button" class="tb-btn" @click="back">返回台账</button>
    </div>

    <div v-else class="sheet-list">
      <div v-for="(a, i) in sheets" :key="a.sub.id" class="sheet-wrap">
        <LaborStatementSheet
          :style="{ minHeight: `${(pageInfo[i]?.pages ?? 1) * 297}mm` }"
          :sub="a.sub"
          :entries="a.entries"
          :project-name="projectNames[a.sub.projectId] ?? '—'"
          :org-name="settings.settings.orgName"
      :org-logo="settings.settings.orgLogo"
          :doc-no="docNoOf(a, i)"
          :printed-text="printedText"
          :payable="a.payable"
          :paid="a.paid"
          :due="a.due"
          :proof-urls="proofUrls"
          :seal="sealSrc"
          :page-note="`第 ${i + 1} / ${sheets.length} 张`"
        />
        <PerforationSeal :src="sealSrc" :pages="pageInfo[i]?.pages ?? 1" :start-index="pageInfo[i]?.start ?? 0" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.doc-page {
  position: relative;
  z-index: 2;
  min-height: 100vh;
  padding: 24px 16px 60px;
  background: #eef0f3;
  font-family: 'Songti SC', 'SimSun', 'Source Han Serif SC', serif;
  color: #14161c;
}
.doc-toolbar { max-width: 210mm; margin: 0 auto 16px; font-family: -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif; }
.doc-toolbar-inner {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding: 10px 12px;
  border-radius: 14px;
  background: #fff;
  box-shadow: 0 6px 18px -12px rgba(0, 0, 0, 0.4);
}
.tb-title { font-size: 13px; color: #4b5563; }
.tb-btn {
  padding: 7px 14px;
  border-radius: 10px;
  border: 1px solid #d7dae0;
  background: #fff;
  font-size: 13px;
  color: #14161c;
  cursor: pointer;
}
.tb-btn:hover { border-color: #b9bec7; }
.tb-primary { margin-left: auto; background: #0071e3; border-color: #0071e3; color: #fff; font-weight: 600; }
.tb-hint { margin: 8px 4px 0; font-size: 12px; color: #6b7280; line-height: 1.6; }

.sheet-list { display: flex; flex-direction: column; gap: 18px; }
.sheet-wrap { position: relative; break-after: page; page-break-after: always; }
.sheet-wrap:last-child { break-after: auto; page-break-after: auto; }

.doc-sheet {
  width: 210mm;
  min-height: 297mm;
  margin: 0 auto;
  padding: 16mm 14mm 12mm;
  background: #fff;
  box-sizing: border-box;
}
.doc-loading {
  display: flex;
  flex-direction: column;
  gap: 12px;
  align-items: center;
  justify-content: center;
  font-family: -apple-system, 'PingFang SC', sans-serif;
  color: #4b5563;
}

@media print {
  :global(html),
  :global(body) { background: #fff !important; }
  :global(.app-ambient),
  :global(.app-noise),
  :global(body::before),
  :global(body::after) { display: none !important; }
  :global(#app) { background: #fff !important; }
  .doc-page { padding: 0; background: #fff; }
  .doc-toolbar { display: none !important; }
  .sheet-list { gap: 0; }
}

@page {
  size: A4;
  margin: 0;
}
</style>