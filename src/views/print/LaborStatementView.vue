<script setup lang="ts">
/**
 * 分包用工对账单（A4，单人）
 * 现场结款用：一人一页，应付多少、已付多少、还差多少，逐笔流水列清楚，
 * 底下留签字与盖章位。分包方签完字，这张纸就是结款凭据。
 * 纸张本身在 components/print/LaborStatementSheet.vue，批量打印共用同一张纸。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import LaborStatementSheet from '@/components/print/LaborStatementSheet.vue'
import PerforationSeal from '@/components/print/PerforationSeal.vue'
import { useSheetPages } from '@/composables/useSheetPages'
import { laborService } from '@/services/laborService'
import { projectService } from '@/services/projectService'
import { useSettingsStore } from '@/stores/settings'
import { remoteBlobHeaders, remoteBlobUrl } from '@/data/remote'
import { n2 } from '@/utils'
import type { LaborAccount, LaborEntry, Project, Subcontractor } from '@/models'

const route = useRoute()
const settings = useSettingsStore()
void settings.hydrateOnce()

const subId = String(route.params.subId ?? '')
const sub = ref<Subcontractor | null>(null)
const entries = ref<LaborEntry[]>([])
const account = ref<LaborAccount | null>(null)
const project = ref<Project | null>(null)
const projectName = ref('—')
const loading = ref(true)
const loadError = ref('')
const printedAt = ref(new Date())
const proofUrls = ref<Record<string, string>>({})

/** 这张纸的实际页数（内容超过一页时浏览器会翻页），骑缝章按它逐页贴 */
const sheetRoot = ref<HTMLElement | null>(null)
const { counts } = useSheetPages(sheetRoot)
const pages = computed(() => counts.value[0] ?? 1)
/** 自动盖章：设置里关了就不盖；没传章则为空，盖章位保持空白 */
const sealSrc = computed(() =>
  settings.settings.sealAutoStamp === false ? undefined : settings.settings.orgSeal || undefined,
)

/** blob 要带工作区与 CSRF 头，取回后转 object URL 再交给 <img> */
async function loadProofImages() {
  const ids = entries.value
    .filter((e) => e.voucherFileId && /\.(png|jpe?g|webp|gif)$/i.test(e.voucherName || ''))
    .slice(0, 4)
    .map((e) => e.voucherFileId as string)
  for (const id of ids) {
    try {
      const res = await fetch(remoteBlobUrl(id), { headers: remoteBlobHeaders(), credentials: 'same-origin' })
      if (res.ok) proofUrls.value[id] = URL.createObjectURL(await res.blob())
    } catch {
      /* 单张凭证取不到不影响单据主体 */
    }
  }
}

onMounted(async () => {
  try {
    const { subs, accounts } = await laborService.loadAll()
    const found = subs.find((s) => s.id === subId) ?? null
    sub.value = found
    const acc = accounts.find((a) => a.sub.id === subId) ?? null
    account.value = acc
    entries.value = acc ? acc.entries : []
    if (found?.projectId) {
      const p = await projectService.get(found.projectId)
      project.value = p ?? null
      projectName.value = p?.name ?? '—'
    }
    // 一个人可能跨几个项目干，对账单是全部流水，只写档案上的一个项目会让人以为钱都花在那个项目
    // 档案上的项目排最前，出来的名字更符合直觉
    const ids = [...new Set([found?.projectId, ...entries.value.map((e) => e.projectId)].filter((x): x is string => !!x))]
    if (ids.length > 1) {
      const list = await Promise.all(ids.map((id) => projectService.get(id)))
      const first = list.find((p) => p?.name)?.name ?? '—'
      projectName.value = `${first} 等 ${ids.length} 个项目`
    }
    document.title = `对账单 · ${found?.name ?? ''}`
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

const totals = computed(() => ({
  payable: n2(account.value?.payable ?? 0),
  paid: n2(account.value?.paid ?? 0),
  due: n2(account.value?.due ?? 0),
}))

const stamp = computed(() => {
  const d = printedAt.value
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
})

// 同上：项目编号为空时用项目 id 后 6 位兜底，避免「FB--日期」
const docNo = computed(() => `FB-${project.value?.code?.trim() || project.value?.id?.slice(-6) || 'P'}-${stamp.value}`)

const printedText = computed(() => {
  const d = printedAt.value
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
})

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
  <div class="doc-page">
    <div class="doc-toolbar">
      <div class="doc-toolbar-inner">
        <button type="button" class="tb-btn" @click="back">返回台账</button>
        <span class="tb-title">{{ sub?.name ?? '' }} · 分包用工对账单</span>
        <button type="button" class="tb-btn tb-primary" @click="print">打印 / 另存为 PDF</button>
      </div>
      <p class="tb-hint">A4、缩放 100%、取消页眉页脚；双方签字后一份留分包方、一份归档。</p>
    </div>

    <div v-if="loading" class="doc-sheet doc-loading">正在生成对账单…</div>
    <div v-else-if="loadError || !sub" class="doc-sheet doc-loading">
      <p>对账单没能生成：{{ loadError || '找不到这个分包商' }}</p>
      <button type="button" class="tb-btn" @click="back">返回台账</button>
    </div>

    <div v-else ref="sheetRoot" class="sheet-holder">
      <!-- 页数向上取整后把纸撑满整页，骑缝章才落得进最后一页 -->
      <LaborStatementSheet
        :style="{ minHeight: `${pages * 297}mm` }"
      :sub="sub"
      :entries="entries"
      :project-name="projectName"
      :org-name="settings.settings.orgName"
      :org-logo="settings.settings.orgLogo"
      :doc-no="docNo"
      :printed-text="printedText"
      :payable="totals.payable"
      :paid="totals.paid"
      :due="totals.due"
      :proof-urls="proofUrls"
      :seal="sealSrc"
      />
      <PerforationSeal :src="sealSrc" :pages="pages" />
    </div>
  </div>
</template>

<style scoped>
.sheet-holder { position: relative; width: 210mm; margin: 0 auto; }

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
.tb-hint { margin: 8px 4px 0; font-size: 12px; color: #6b7280; }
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
}

@page {
  size: A4;
  margin: 0;
}
</style>