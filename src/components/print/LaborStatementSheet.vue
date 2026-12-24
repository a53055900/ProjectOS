<script setup lang="ts">
/**
 * 对账单纸张（A4 单页）
 * 单个打印与批量打印共用这一张纸，避免两套模板慢慢长歪。
 * 只负责「长什么样」，取数与工具条留在外面。
 */
import { computed } from 'vue'
import { rmbUpper } from '@/utils/rmb'
import type { LaborEntry, Subcontractor } from '@/models'
import { cmpText } from '@/utils/sort'
import DocBrand from '@/components/print/DocBrand.vue'
import SealStamp from '@/components/print/SealStamp.vue'

const props = defineProps<{
  sub: Subcontractor
  entries: LaborEntry[]
  projectName: string
  orgName: string
  /** 公司 logo（设置里上传的 data URL），没有就只显示文字抬头 */
  orgLogo?: string
  /** 电子签章（透明底 data URL）；给了就自动盖在「单位（盖章）」位 */
  seal?: string
  docNo: string
  printedText: string
  payable: number
  paid: number
  due: number
  /** 凭证 id → object URL（父级异步取好） */
  proofUrls: Record<string, string>
  /** 批量打印时显示「第 x / y 张」 */
  pageNote?: string
}>()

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
  const list = [...props.entries].sort((a, b) => cmpText(a.date, b.date))
  return list.map((e, i) => {
    if (e.type === '付款') runPaid += e.amount || 0
    return { ...e, idx: i + 1, runPaid }
  })
})

/** 内容说明：有工日就先写工日，再拼进度/备注，别拼出一串「2 工日 · —」 */
function rowText(r: LaborEntry): string {
  const parts = [r.days ? `${r.days} 工日` : '', r.progress || r.remark || (r.type === '付款' ? '付款' : '')]
  return parts.filter(Boolean).join(' · ') || '—'
}

/** 累计出勤工日：只算记了工日的进度流水，付款/扣款不带工日 */
const totalDays = computed(() =>
  Math.round(
    props.entries
      .filter((e) => e.type === '进度确认' && e.days)
      .reduce((a, e) => a + (e.days || 0), 0) * 100,
  ) / 100,
)

/** 附在单据后面的付款凭证（图片类才印，PDF 只在系统里看） */
const proofs = computed(() =>
  rows.value
    .filter((e) => e.voucherFileId && /\.(png|jpe?g|webp|gif)$/i.test(e.voucherName || ''))
    .slice(0, 4)
    .map((e) => ({ id: e.voucherFileId as string, date: e.date, amount: e.amount || 0, method: e.method || '' })),
)

const settleText = computed(
  () => `${props.sub.settleMode}${props.sub.unitPrice ? ` · ¥${props.sub.unitPrice}` : ''}`,
)

const statusText = computed(() => {
  if (props.due > 0) return `尚欠 ${amt(props.due)} 元`
  if (props.due < 0) return `多付 ${amt(Math.abs(props.due))} 元，下期冲抵`
  return '已结清'
})

const money = (n: number) => `¥${amt(n)}`
</script>

<template>
  <article class="doc-sheet">
    <header class="doc-head">
      <div>
        <DocBrand :org-name="orgName" :org-logo="orgLogo" />
        <h1 class="doc-title">分包用工对账单</h1>
        <p class="doc-sub">按进度确认应付 · 按实付登记已付 · 差额即欠款</p>
      </div>
      <div class="doc-meta">
        <p>单据编号：{{ docNo }}</p>
        <p>打印日期：{{ printedText }}</p>
        <p>流水 {{ rows.length }} 笔{{ pageNote ? ` · ${pageNote}` : '' }}</p>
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
          <td>{{ rowText(r) }}</td>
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
          <td colspan="6" class="t-label">
            应付 / 已付 / 欠款<template v-if="totalDays > 0">（累计出勤 {{ totalDays }} 工日）</template>
          </td>
          <td class="c-money num">{{ amt(payable) }}</td>
          <td class="c-money num">{{ amt(paid) }}</td>
        </tr>
      </tfoot>
    </table>

    <section class="doc-sum">
      <p class="doc-capital">
        {{ due >= 0 ? '尚欠金额（大写）' : '多付金额（大写）' }}：<b>{{ rmbUpper(Math.abs(due)) }}</b>
      </p>
      <p class="doc-capital-sub">
        小写：{{ money(Math.abs(due)) }}（应付 {{ money(payable) }}，已付 {{ money(paid) }}）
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
      <div class="sign-col sign-seal">
        <p class="sign-role">单位（盖章）</p>
        <div class="sign-line" />
        <p class="sign-row">审核：<span class="sign-blank" /> 日期：<span class="sign-blank short" /></p>
        <SealStamp :src="seal" :size="38" :offset-y="-1" />
      </div>
    </section>

    <footer class="doc-foot">
      <span>{{ orgName }} · 分包用工对账单</span>
      <span>{{ docNo }} · 由 ProjectOS 生成于 {{ printedText }}</span>
    </footer>
  </article>
</template>

<style scoped>
.doc-sheet {
  width: 210mm;
  min-height: 297mm;
  margin: 0 auto;
  padding: 16mm 14mm 12mm;
  background: #fff;
  box-shadow: 0 18px 40px -28px rgba(0, 0, 0, 0.5);
  box-sizing: border-box;
}

.doc-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.doc-org { font-size: 13px; letter-spacing: 0.08em; color: #333; }
.doc-title { margin: 6px 0 4px; font-size: 26px; font-weight: 700; letter-spacing: 0.16em; }
.doc-sub { font-size: 12px; color: #555; letter-spacing: 0.04em; }
.doc-meta { font-size: 12px; line-height: 1.8; color: #333; text-align: right; white-space: nowrap; }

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
.fact span { font-size: 12px; color: #666; }
.fact b { font-size: 12px; font-weight: 600; word-break: break-all; }

.doc-table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 12px; }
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
.doc-capital-sub { margin-top: 3px; font-size: 12px; color: #444; }

.doc-note { margin-top: 10px; font-size: 12px; line-height: 1.75; color: #333; }
.note-title { font-size: 12px; font-weight: 700; margin-bottom: 2px; }
.doc-note ol { list-style: decimal outside; padding-left: 15px; margin: 0; }
.doc-note li { margin-bottom: 1px; }

.doc-files { margin-top: 12px; padding-top: 8px; border-top: 1px dashed #bbb; }
.file-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 4px; }
.file-grid figure { display: flex; flex-direction: column; align-items: center; margin: 0; }
.file-grid img { height: 44mm; width: auto; max-width: 100%; border: 1px solid #ddd; background: #fff; }
.file-grid figcaption { margin-top: 2px; font-size: 9.5px; color: #555; text-align: center; }

.doc-sign { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; margin-top: 18px; }
.sign-col { position: relative; }
.sign-role { font-size: 12px; font-weight: 600; }
.sign-line { height: 34px; border-bottom: 1px dashed #888; margin: 6px 0 4px; }
.sign-row { font-size: 12px; color: #333; display: flex; align-items: center; gap: 4px; }
.sign-blank { display: inline-block; flex: 1; border-bottom: 1px solid #999; height: 12px; }
.sign-blank.short { flex: 0 0 22mm; }

.doc-foot {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  margin-top: 16px;
  padding-top: 6px;
  border-top: 1px solid #ccc;
  font-size: 12px;
  color: #666;
}

@media print {
  /* 不再撑满 min-height：多页批量时撑满会溢出 1–2mm，把页脚挤到下一张空白页 */
  .doc-sheet {
    width: auto;
    min-height: 0;
    margin: 0;
    padding: 14mm 12mm 10mm;
    box-shadow: none;
  }
  .doc-foot { margin-top: 16px; }
  .doc-table { page-break-inside: auto; }
  .doc-table tr { page-break-inside: avoid; }
  .doc-sign, .doc-sum, .doc-files { page-break-inside: avoid; }
}
</style>