<script setup lang="ts">
/**
 * 分包用工对账单（A4）
 * 现场结款用：一人一页，应付多少、已付多少、还差多少，逐笔流水列清楚，
 * 底下留签字与盖章位。分包方签完字，这张纸就是结款凭据。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { laborService } from '@/services/laborService'
import { projectService } from '@/services/projectService'
import { useSettingsStore } from '@/stores/settings'
import { remoteBlobHeaders, remoteBlobUrl } from '@/data/remote'
import { rmbUpper } from '@/utils/rmb'
import { n2 } from '@/utils'
import type { LaborAccount, LaborEntry, Project, Subcontractor } from '@/models'

const route = useRoute()
const settings = useSettingsStore()

const subId = String(route.params.subId ?? '')
const sub = ref<Subcontractor | null>(null)
const entries = ref<LaborEntry[]>([])
const account = ref<LaborAccount | null>(null)
const project = ref<Project | null>(null)
const projectName = ref('—')
const loading = ref(true)
const loadError = ref('')
const printedAt = ref(new Date())

onMounted(async () => {
  try {
    const { subs, accounts } = await laborService.loadAll()
    const found = subs.find((s) => s.id === subId) ?? null
    sub.value = found
    const acc = accounts.find((a) => a.sub.id === subId) ?? null
    account.value = acc
    entries.value = acc ? [...acc.entries].sort((a, b) => a.date.localeCompare(b.date)) : []
    if (found?.projectId) {
      const p = await projectService.get(found.projectId)
      project.value = p ?? null
      projectName.value = p?.name ?? '—'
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

const amt = (n: number) =>
  (Number.isFinite(n) ? n : 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const dateCn = (d?: string) => {
  if (!d) return '—'
  const [y, m, day] = d.slice(0, 10).split('-')
  return `${y}年${Number(m)}月${Number(day)}日`
}

/** 每行累计已付，方便对方当场核到某一笔 */
const rows = computed(() => {
  let runPaid = 0
  return entries.value.map((e, i) => {
    if (e.type === '付款') runPaid += e.amount || 0
    return { ...e, idx: i + 1, runPaid }
  })
})

const totals = computed(() => ({
  payable: n2(account.value?.payable ?? 0),
  paid: n2(account.value?.paid ?? 0),
  due: n2(account.value?.due ?? 0),
}))

/** 附在单据后面的付款凭证（图片类才印，PDF 只在系统里看） */
const proofs = computed(() =>
  entries.value
    .filter((e) => e.voucherFileId && /\.(png|jpe?g|webp|gif)$/i.test(e.voucherName || ''))
    .slice(0, 4)
    .map((e) => ({ id: e.voucherFileId as string, date: e.date, amount: e.amount || 0, method: e.method || '' })),
)
/** blob 要带工作区与 CSRF 头，取回后转 object URL 再交给 <img> */
const proofUrls = ref<Record<string, string>>({})
async function loadProofImages() {
  for (const f of proofs.value) {
    try {
      const res = await fetch(remoteBlobUrl(f.id), { headers: remoteBlobHeaders(), credentials: 'same-origin' })
      if (res.ok) proofUrls.value[f.id] = URL.createObjectURL(await res.blob())
    } catch {
      /* 单张凭证取不到不影响单据主体 */
    }
  }
}

const settleText = computed(() => (sub.value ? `${sub.value.settleMode}${sub.value.unitPrice ? ` · ¥${sub.value.unitPrice}` : ''}` : '—'))

const statusText = computed(() => {
  const due = totals.value.due
  if (due > 0) return `尚欠 ${amt(due)} 元`
  if (due < 0) return `多付 ${amt(Math.abs(due))} 元，下期冲抵`
  return '已结清'
})

const docNo = computed(() => {
  const d = printedAt.value
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
  return `FB-${project.value?.code ?? 'P'}-${stamp}`
})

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

    <article v-else class="doc-sheet">
      <header class="doc-head">
        <div>
          <p class="doc-org">{{ settings.settings.orgName }}</p>
          <h1 class="doc-title">分包用工对账单</h1>
          <p class="doc-sub">按进度确认应付 · 按实付登记已付 · 差额即欠款</p>
        </div>
        <div class="doc-meta">
          <p>单据编号：{{ docNo }}</p>
          <p>打印日期：{{ printedText }}</p>
          <p>流水 {{ rows.length }} 笔</p>
        </div>
      </header>

      <section class="doc-facts">
        <div class="fact"><span>分包单位 / 个人</span><b>{{ sub.name }}</b></div>
        <div class="fact"><span>类型</span><b>{{ sub.kind }}{{ sub.trade ? ` · ${sub.trade}` : '' }}</b></div>
        <div class="fact"><span>联系人</span><b>{{ sub.contact || '—' }}</b></div>
        <div class="fact"><span>联系电话</span><b class="num">{{ sub.phone || '—' }}</b></div>
        <div class="fact"><span>所属项目</span><b>{{ projectName }}</b></div>
        <div class="fact"><span>结款方式</span><b>{{ settleText }}</b></div>
        <div class="fact"><span>进场日期</span><b>{{ dateCn(sub.startDate) }}</b></div>
        <div class="fact"><span>当前状态</span><b>{{ statusText }}</b></div>
      </section>

      <table class="doc-table">
        <thead>
          <tr>
            <th class="c-idx">序号</th>
            <th class="c-date">日期</th>
            <th class="c-type">类型</th>
            <th>内容说明</th>
            <th class="c-pay">付款方式</th>
            <th class="c-voucher">凭证</th>
            <th class="c-money">金额（元）</th>
            <th class="c-money">累计已付（元）</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in rows" :key="r.id">
            <td class="c-idx">{{ r.idx }}</td>
            <td class="c-date num">{{ r.date }}</td>
            <td class="c-type">{{ r.type }}</td>
            <td>{{ r.progress || r.remark || (r.type === '付款' ? '付款' : '—') }}</td>
            <td class="c-pay">{{ r.type === '付款' ? r.method || '—' : '—' }}</td>
            <td class="c-voucher">{{ r.voucher || (r.voucherFileId ? '已附' : '—') }}</td>
            <td class="c-money num">{{ amt(r.amount || 0) }}</td>
            <td class="c-money num">{{ r.type === '付款' ? amt(r.runPaid) : '—' }}</td>
          </tr>
          <tr v-if="!rows.length">
            <td colspan="8" class="doc-empty">暂无流水记录</td>
          </tr>
        </tbody>
        <tfoot>
          <tr>
            <td colspan="6" class="t-label">应付 / 已付 / 欠款</td>
            <td class="c-money num">{{ amt(totals.payable) }}</td>
            <td class="c-money num">{{ amt(totals.paid) }}</td>
          </tr>
        </tfoot>
      </table>

      <section class="doc-sum">
        <p class="doc-capital">
          {{ totals.due >= 0 ? '尚欠金额（大写）' : '多付金额（大写）' }}：<b>{{ rmbUpper(Math.abs(totals.due)) }}</b>
        </p>
        <p class="doc-capital-sub">
          小写：¥{{ amt(Math.abs(totals.due)) }}（应付 ¥{{ amt(totals.payable) }}，已付 ¥{{ amt(totals.paid) }}）
        </p>
      </section>

      <section class="doc-note">
        <p class="note-title">对账说明</p>
        <ol>
          <li>应付 = 进度确认 + 结算确认 − 扣款；已付为实际支付金额（转账、微信、现金等），以凭证为准。</li>
          <li>本单所列付款均已附凭证（转账回单 / 收据 / 签字单），可在系统内逐笔查原件。</li>
          <li>双方核对无误后签字确认；签字后如有异议，须在 3 日内书面提出，逾期视为认可。</li>
          <li>欠款结清前，本单持续有效；后续新增工程量另开对账单，累计结算。</li>
        </ol>
      </section>

      <section v-if="proofs.length" class="doc-files">
        <p class="note-title">付款凭证（附件）</p>
        <div class="file-grid">
          <figure v-for="f in proofs" :key="f.id">
            <img v-if="proofUrls[f.id]" :src="proofUrls[f.id]" :alt="`${f.date} 付款凭证`" />
            <figcaption>{{ f.date }} · ¥{{ amt(f.amount) }}{{ f.method ? ` · ${f.method}` : '' }}</figcaption>
          </figure>
        </div>
      </section>

      <section class="doc-sign">
        <div class="sign-col">
          <p class="sign-role">分包方（签字 / 按手印）</p>
          <div class="sign-line" />
          <p class="sign-row">姓名：<span class="sign-blank" /> 日期：<span class="sign-blank short" /></p>
        </div>
        <div class="sign-col">
          <p class="sign-role">项目负责人（签字）</p>
          <div class="sign-line" />
          <p class="sign-row">签字：<span class="sign-blank" /> 日期：<span class="sign-blank short" /></p>
        </div>
        <div class="sign-col">
          <p class="sign-role">单位（盖章）</p>
          <div class="sign-line" />
          <p class="sign-row">审核：<span class="sign-blank" /> 日期：<span class="sign-blank short" /></p>
        </div>
      </section>

      <footer class="doc-foot">
        <span>{{ settings.settings.orgName }} · 分包用工对账单</span>
        <span>{{ docNo }} · 由 ProjectOS 生成于 {{ printedText }}</span>
      </footer>
    </article>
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
.tb-hint { margin: 8px 4px 0; font-size: 12px; color: #6b7280; }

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
.doc-org { font-size: 13px; letter-spacing: 0.08em; color: #333; }
.doc-title { margin: 6px 0 4px; font-size: 26px; font-weight: 700; letter-spacing: 0.16em; }
.doc-sub { font-size: 12px; color: #555; letter-spacing: 0.04em; }
.doc-meta { font-size: 11.5px; line-height: 1.8; color: #333; text-align: right; white-space: nowrap; }

.doc-facts {
  display: grid;
  grid-template-columns: 1.1fr 1.2fr 1fr 1.1fr;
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
.doc-table td { border: 1px solid #333; padding: 5px 6px; text-align: left; vertical-align: middle; }
.doc-table thead th { background: #f1f2f4; font-weight: 600; text-align: center; }
.c-idx { width: 11mm; text-align: center; white-space: nowrap; }
.c-date { width: 22mm; white-space: nowrap; }
.c-type { width: 19mm; text-align: center; white-space: nowrap; }
.c-pay { width: 19mm; text-align: center; white-space: nowrap; }
.c-voucher { width: 20mm; text-align: center; white-space: nowrap; }
.c-money { width: 24mm; text-align: right; white-space: nowrap; }
.num { font-variant-numeric: tabular-nums; }
.doc-table tfoot td { background: #f7f8fa; font-weight: 700; }
.t-label { text-align: center; letter-spacing: 0.1em; }
.doc-empty { text-align: center; color: #666; padding: 14px 0; }

.doc-sum { margin-top: 10px; padding: 8px 10px; border: 1px solid #333; }
.doc-capital { font-size: 13px; letter-spacing: 0.04em; }
.doc-capital b { font-weight: 700; }
.doc-capital-sub { margin-top: 3px; font-size: 11px; color: #444; }

.doc-note { margin-top: 10px; font-size: 10.5px; line-height: 1.75; color: #333; }
.note-title { font-size: 11px; font-weight: 700; margin-bottom: 2px; }
.doc-note ol { list-style: decimal outside; padding-left: 15px; margin: 0; }
.doc-note li { margin-bottom: 1px; }

.doc-files { margin-top: 12px; padding-top: 8px; border-top: 1px dashed #bbb; }
.file-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 4px; }
.file-grid figure { display: flex; flex-direction: column; align-items: center; margin: 0; }
.file-grid img { height: 44mm; width: auto; max-width: 100%; border: 1px solid #ddd; background: #fff; }
.file-grid figcaption { margin-top: 2px; font-size: 9.5px; color: #555; text-align: center; }

.doc-sign { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; margin-top: 18px; }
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
  :global(body) { background: #fff !important; }
  :global(.app-ambient),
  :global(.app-noise),
  :global(body::before),
  :global(body::after) { display: none !important; }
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