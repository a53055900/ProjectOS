<script setup lang="ts">
/**
 * 结算书打印页（A4）
 * 经营数据留在系统里，给甲方/分包的是纸质单据：这一页只做「可打印」这一件事，
 * 不继承工作台的玻璃拟态，浅底黑字、表格线实、留出盖章与签字位置。
 * 浏览器「打印 → 另存为 PDF」即为正式文件，无需额外导出库。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { projectService } from '@/services/projectService'
import { settlementService } from '@/services/settlementService'
import { customerService } from '@/services/customerService'
import { useSettingsStore } from '@/stores/settings'
import DocBrand from '@/components/print/DocBrand.vue'
import SealStamp from '@/components/print/SealStamp.vue'
import PerforationSeal from '@/components/print/PerforationSeal.vue'
import { useSheetPages } from '@/composables/useSheetPages'
import { useLookups } from '@/composables/useLookups'
import { rmbUpper } from '@/utils/rmb'
import type { Customer, Project, Settlement } from '@/models'
import { cmpText } from '@/utils/sort'

const route = useRoute()
const settings = useSettingsStore()
const { empName } = useLookups()

const pid = String(route.params.projectId ?? '')
const project = ref<Project | null>(null)
/** 甲方档案：结算单上补税号，盖章对账时对方财务要用 */
const customer = ref<Customer | null>(null)

/** 结算书是单张长纸，内容多时浏览器自己翻页；骑缝章按量出来的页数逐页贴 */
const sheetRoot = ref<HTMLElement | null>(null)
const { counts } = useSheetPages(sheetRoot)
const pages = computed(() => counts.value[0] ?? 1)
const sealSrc = computed(() =>
  settings.settings.sealAutoStamp === false ? undefined : settings.settings.orgSeal || undefined,
)
const rows = ref<Settlement[]>([])
const loading = ref(true)
const loadError = ref('')
/** 单据范围：对甲方的收入结算，还是全口径台账 */
const scope = ref<'income' | 'all'>('income')
const printedAt = ref(new Date())

onMounted(async () => {
  // 打印页不在 MainLayout 里，先把公司名 / logo 从服务端补上，否则单据抬头永远是默认值
  await settings.hydrateOnce()
  try {
    const [p, list] = await Promise.all([projectService.get(pid), settlementService.byProject(pid)])
    project.value = p ?? null
    if (p?.customerId) {
      customer.value = (await customerService.get(p.customerId).catch(() => undefined)) ?? null
    }
    rows.value = list
    if (!list.some((r) => r.type === '收入结算')) scope.value = 'all'
    document.title = `结算书 · ${p?.name ?? ''}`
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

const items = computed(() => {
  const base = scope.value === 'income' ? rows.value.filter((r) => r.type === '收入结算') : rows.value
  return [...base].sort((a, b) => cmpText(a.date, b.date))
})

const totals = computed(() => {
  const submitted = items.value.reduce((a, r) => a + (r.submittedAmount || 0), 0)
  const approved = items.value.reduce((a, r) => a + (r.approvedAmount || 0), 0)
  const reduced = items.value.reduce((a, r) => a + Math.max((r.submittedAmount || 0) - (r.approvedAmount || 0), 0), 0)
  return { submitted, approved, reduced, rate: submitted > 0 ? (reduced / submitted) * 100 : 0 }
})

const amt = (n: number) =>
  (Number.isFinite(n) ? n : 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const dateCn = (d?: string) => {
  if (!d) return '—'
  const [y, m, day] = d.slice(0, 10).split('-')
  return `${y}年${Number(m)}月${Number(day)}日`
}

const docNo = computed(() => {
  const d = printedAt.value
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
  // 项目编号可能为空（历史项目/手工建档），空时用项目 id 后 6 位兜底，避免打出「JS--日期」
  return `JS-${project.value?.code?.trim() || project.value?.id?.slice(-6) || 'P'}-${stamp}`
})

const printedText = computed(() => {
  const d = printedAt.value
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
})

const scopeLabel = computed(() => (scope.value === 'income' ? '收入结算（对建设单位）' : '全口径结算台账'))

function print() {
  window.print()
}

function back() {
  window.close()
  /* 直接打开链接（非弹窗）时 window.close 无效，退回结算台账 */
  setTimeout(() => {
    if (!window.closed) location.hash = '#/settlement'
  }, 120)
}
</script>

<template>
  <div class="doc-page">
    <!-- 屏幕工具条：不参与打印 -->
    <div class="doc-toolbar">
      <div class="doc-toolbar-inner">
        <button type="button" class="tb-btn" @click="back">返回台账</button>
        <div class="tb-scope">
          <button type="button" :class="['tb-seg', scope === 'income' ? 'is-on' : '']" @click="scope = 'income'">
            对甲方结算书
          </button>
          <button type="button" :class="['tb-seg', scope === 'all' ? 'is-on' : '']" @click="scope = 'all'">
            全口径台账
          </button>
        </div>
        <button type="button" class="tb-btn tb-primary" @click="print">打印 / 另存为 PDF</button>
      </div>
      <p class="tb-hint">打印时选择「另存为 PDF」，纸张 A4、缩放 100%、取消页眉页脚，即为正式单据。</p>
    </div>

    <div v-if="loading" class="doc-sheet doc-loading">正在生成结算书…</div>
    <div v-else-if="loadError" class="doc-sheet doc-loading">
      <p>结算书没能生成：{{ loadError }}</p>
      <button type="button" class="tb-btn" @click="back">返回台账</button>
    </div>

    <div v-else ref="sheetRoot" class="sheet-holder">
      <article class="doc-sheet" :style="{ minHeight: `${pages * 297}mm` }">
      <header class="doc-head">
        <div>
          <DocBrand />
          <h1 class="doc-title">工程结算书</h1>
          <p class="doc-sub">{{ scopeLabel }}</p>
        </div>
        <div class="doc-meta">
          <p>单据编号：{{ docNo }}</p>
          <p>打印日期：{{ printedText }}</p>
          <p>明细 {{ items.length }} 条 · 第 1 页</p>
        </div>
      </header>

      <section class="doc-facts">
        <div class="fact"><span>项目名称</span><b>{{ project?.name ?? '—' }}</b></div>
        <div class="fact"><span>项目编号</span><b>{{ project?.code ?? '—' }}</b></div>
        <div class="fact">
          <span>建设单位</span>
          <b>
            {{ project?.customer || '—' }}
            <i v-if="customer?.taxNo" class="fact-sub">税号 {{ customer.taxNo }}</i>
          </b>
        </div>
        <div class="fact"><span>施工单位</span><b>{{ project?.contractor || settings.settings.orgName }}</b></div>
        <div class="fact"><span>合同金额</span><b class="num">¥{{ amt(project?.contractAmount ?? 0) }}</b></div>
        <div class="fact"><span>工期</span><b>{{ dateCn(project?.startDate) }} — {{ dateCn(project?.endDate) }}</b></div>
        <div class="fact"><span>项目负责人</span><b>{{ empName(project?.ownerId ?? '') }}</b></div>
        <div class="fact"><span>工程地点</span><b>{{ project?.address || '—' }}</b></div>
      </section>

      <table class="doc-table">
        <thead>
          <tr>
            <th class="c-idx">序号</th>
            <th class="c-period">结算期次</th>
            <th class="c-type">结算类型</th>
            <th>结算对象</th>
            <th class="c-money">送审金额（元）</th>
            <th class="c-money">审定金额（元）</th>
            <th class="c-money">核减金额（元）</th>
            <th class="c-status">状态</th>
            <th class="c-date">确认日期</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(r, i) in items" :key="r.id">
            <td class="c-idx">{{ i + 1 }}</td>
            <td class="c-period">{{ r.period || '—' }}</td>
            <td class="c-type">{{ r.type }}</td>
            <td class="c-party">{{ r.counterparty }}</td>
            <td class="c-money num">{{ amt(r.submittedAmount) }}</td>
            <td class="c-money num">{{ r.approvedAmount ? amt(r.approvedAmount) : '—' }}</td>
            <td class="c-money num">
              {{ r.approvedAmount ? amt(Math.max(r.submittedAmount - r.approvedAmount, 0)) : '—' }}
            </td>
            <td class="c-status">{{ r.status }}</td>
            <td class="c-date num">{{ r.date }}</td>
          </tr>
          <tr v-if="!items.length">
            <td colspan="9" class="doc-empty">本期暂无结算记录</td>
          </tr>
        </tbody>
        <tfoot>
          <tr>
            <td colspan="4" class="t-label">合计</td>
            <td class="c-money num">{{ amt(totals.submitted) }}</td>
            <td class="c-money num">{{ amt(totals.approved) }}</td>
            <td class="c-money num">{{ amt(totals.reduced) }}</td>
            <td colspan="2" class="t-rate">核减率 {{ totals.rate.toFixed(2) }}%</td>
          </tr>
        </tfoot>
      </table>

      <section class="doc-sum">
        <p class="doc-capital">
          结算金额（大写）：<b>{{ rmbUpper(totals.approved) }}</b>
        </p>
        <p class="doc-capital-sub">小写：¥{{ amt(totals.approved) }}（其中送审 ¥{{ amt(totals.submitted) }}，核减 ¥{{ amt(totals.reduced) }}）</p>
      </section>

      <section class="doc-note">
        <p class="note-title">说明</p>
        <ol>
          <li>本结算书依据施工合同、现场确认工程量及相关签证资料编制，审定金额以双方签字盖章确认为准。</li>
          <li>送审金额为施工单位申报值，审定金额为建设单位（或委托审核方）核定值，二者差额即为核减金额。</li>
          <li>「送审」状态表示尚未完成审定，对应金额不计入审定额，后续以补充结算书确认。</li>
          <li v-if="items.some((r) => r.remark)">备注：{{ items.filter((r) => r.remark).map((r) => `${r.period || r.date}：${r.remark}`).join('；') }}</li>
        </ol>
      </section>

      <section class="doc-sign">
        <div class="sign-col">
          <p class="sign-role">施工单位（盖章）</p>
          <div class="sign-line" />
          <p class="sign-row">负责人：<span class="sign-blank" /> 日期：<span class="sign-blank short" /></p>
          <SealStamp :src="sealSrc" :size="38" :offset-y="-1" />
        </div>
        <div class="sign-col">
          <p class="sign-role">建设单位（盖章）</p>
          <div class="sign-line" />
          <p class="sign-row">负责人：<span class="sign-blank" /> 日期：<span class="sign-blank short" /></p>
        </div>
        <div class="sign-col">
          <p class="sign-role">审核 / 监理（盖章）</p>
          <div class="sign-line" />
          <p class="sign-row">审核人：<span class="sign-blank" /> 日期：<span class="sign-blank short" /></p>
        </div>
      </section>

      <footer class="doc-foot">
        <span>{{ settings.settings.orgName }} · 工程结算书</span>
        <span>{{ docNo }} · 由 ProjectOS 生成于 {{ printedText }}</span>
      </footer>
      </article>
      <PerforationSeal :src="sealSrc" :pages="pages" />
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

.doc-toolbar {
  max-width: 210mm;
  margin: 0 auto 16px;
  font-family: -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif;
}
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
.tb-primary {
  margin-left: auto;
  background: #0071e3;
  border-color: #0071e3;
  color: #fff;
  font-weight: 600;
}
.tb-scope { display: flex; gap: 6px; }
.tb-seg {
  padding: 6px 12px;
  border-radius: 999px;
  border: 1px solid #d7dae0;
  background: #fff;
  font-size: 12.5px;
  color: #5a5f6a;
  cursor: pointer;
}
.tb-seg.is-on { background: #14161c; border-color: #14161c; color: #fff; }
.tb-hint {
  margin: 8px 4px 0;
  font-size: 12px;
  color: #6b7280;
}

.sheet-holder { position: relative; width: 210mm; margin: 0 auto; }

.doc-sheet {
  width: 210mm;
  min-height: 297mm;
  margin: 0 auto;
  padding: 16mm 14mm 12mm;
  background: #fff;
  box-shadow: 0 18px 40px -28px rgba(0, 0, 0, 0.5);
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

.doc-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.fact-sub { display: block; font-style: normal; font-weight: 400; font-size: 10.5px; color: #666; margin-top: 2px; }
.doc-org { font-size: 13px; letter-spacing: 0.08em; color: #333; }
.doc-title { margin: 6px 0 4px; font-size: 26px; font-weight: 700; letter-spacing: 0.16em; }
.doc-sub { font-size: 12px; color: #555; letter-spacing: 0.04em; }
.doc-meta { font-size: 11.5px; line-height: 1.8; color: #333; text-align: right; white-space: nowrap; }

.doc-facts {
  display: grid;
  grid-template-columns: 1.05fr 1.32fr 1fr 1.1fr;
  gap: 0;
  margin: 14px 0 12px;
  border: 1px solid #333;
  border-bottom: none;
}
.fact {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 8px;
  border-bottom: 1px solid #333;
  border-right: 1px solid #333;
  min-width: 0;
}
.fact:nth-child(4n) { border-right: none; }
.fact span { font-size: 10.5px; color: #666; }
.fact b { font-size: 12px; font-weight: 600; word-break: break-all; }

.doc-table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 11px; }
.doc-table th,
.doc-table td {
  border: 1px solid #333;
  padding: 5px 6px;
  text-align: left;
  vertical-align: middle;
}
.doc-table thead th { background: #f1f2f4; font-weight: 600; text-align: center; }
.c-idx { width: 11mm; text-align: center; white-space: nowrap; }
.c-period { width: 21mm; }
.c-type { width: 19mm; text-align: center; white-space: nowrap; }
.c-party { width: 34mm; line-height: 1.45; word-break: break-all; }
.c-money { width: 25mm; text-align: right; white-space: nowrap; }
.c-status { width: 15mm; text-align: center; white-space: nowrap; }
.c-date { width: 22mm; white-space: nowrap; }
.num { font-variant-numeric: tabular-nums; }
.ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.doc-table tfoot td { background: #f7f8fa; font-weight: 700; }
.t-label { text-align: center; letter-spacing: 0.1em; }
.t-rate { text-align: right; white-space: nowrap; font-size: 10px; }
.doc-empty { text-align: center; color: #666; padding: 14px 0; }

.doc-sum { margin-top: 10px; padding: 8px 10px; border: 1px solid #333; }
.doc-capital { font-size: 13px; letter-spacing: 0.04em; }
.doc-capital b { font-weight: 700; }
.doc-capital-sub { margin-top: 3px; font-size: 11px; color: #444; }

.doc-note { margin-top: 10px; font-size: 10.5px; line-height: 1.75; color: #333; }
.note-title { font-size: 11px; font-weight: 700; margin-bottom: 2px; }
.doc-note ol { list-style: decimal outside; padding-left: 15px; margin: 0; }
.doc-note li { margin-bottom: 1px; }

.doc-sign { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; margin-top: 18px; }
.sign-col { position: relative; }
.sign-role { font-size: 11.5px; font-weight: 600; }
.sign-line { height: 34px; border-bottom: 1px dashed #888; margin: 6px 0 4px; }
.sign-row { font-size: 10.5px; color: #333; display: flex; align-items: center; gap: 4px; }
.sign-blank { display: inline-block; flex: 1; border-bottom: 1px solid #999; height: 12px; }
.sign-blank.short { flex: 0 0 22mm; }

.doc-foot {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  margin-top: 16px;
  padding-top: 6px;
  border-top: 1px solid #ccc;
  font-size: 10px;
  color: #666;
}

@media print {
  :global(html),
  :global(body) {
    background: #fff !important;
  }
  :global(.app-ambient),
  :global(.app-noise),
  :global(body::before),
  :global(body::after) {
    display: none !important;
  }
  :global(#app) { background: #fff !important; }
  .doc-page { padding: 0; background: #fff; }
  .doc-toolbar { display: none !important; }
  .doc-sheet {
    width: auto;
    min-height: 268mm;
    margin: 0;
    padding: 16mm 14mm 12mm;
    box-shadow: none;
    display: flex;
    flex-direction: column;
  }
  .doc-foot { margin-top: auto; }
  .doc-table { page-break-inside: auto; }
  .doc-table tr { page-break-inside: avoid; }
  .doc-sign, .doc-sum { page-break-inside: avoid; }
}

@page {
  size: A4;
  margin: 0;
}
</style>