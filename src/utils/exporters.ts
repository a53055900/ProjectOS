/**
 * 报表 / 月报 / 数字档案导出工具
 * - exportToExcel: 用 xlsx 写多 sheet 工作簿
 * - exportReport:   业务报表导出（明细 + 筛选条件 + 生成时间 三 sheet + 规范命名）
 * - exportToPrint: 触发浏览器原生打印（套用 styles/index.css 的 @media print 样式）
 * - exportToPdf:   借 window.print() 在打印对话框里选"另存为 PDF"，零依赖跨平台
 */

import dayjs from 'dayjs'

/**
 * xlsx 只在「点导出」的瞬间才加载（520KB）：
 * 静态 import 会让每个带导出按钮的页面在打开时就把整个表格库拉下来，
 * 而绝大多数访问根本不导出。这里用一个缓存 Promise 做按需加载。
 */
type XlsxModule = typeof import('xlsx')
let xlsxPromise: Promise<XlsxModule> | null = null
function loadXlsx(): Promise<XlsxModule> {
  xlsxPromise ??= import('xlsx')
  return xlsxPromise
}

/** xlsx 的 Sheet 类型未声明隐藏属性 '!cols'，这里收敛为精确类型（列宽配置） */
type WsWithCols = import('xlsx').WorkSheet & { '!cols'?: import('xlsx').ColInfo[] }

export interface SheetSpec {
  name: string
  rows: Record<string, unknown>[]
}

/** 把对象数组导出成多 sheet xlsx 文件 */
export async function exportToExcel(filename: string, sheets: SheetSpec[]): Promise<void> {
  const XLSX = await loadXlsx()
  const wb = XLSX.utils.book_new()
  for (const s of sheets) {
    if (!s.rows.length) {
      // 空表也写一行表头避免下载后打开报"工作表为空"
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['(无数据)']]), s.name)
      continue
    }
    const ws = XLSX.utils.json_to_sheet(s.rows)
    // 列宽：取每列首行字符串长度上限 32
    const cols = Object.keys(s.rows[0]!).map((k) => {
      const max = Math.min(32, Math.max(k.length, ...s.rows.slice(0, 50).map((r) => String(r[k] ?? '').length)))
      return { wch: max }
    })
    ;(ws as WsWithCols)['!cols'] = cols
    XLSX.utils.book_append_sheet(wb, ws, s.name)
  }
  XLSX.writeFile(wb, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`)
}

/** 触发打印：浏览器弹打印对话框（macOS 选"存储为 PDF"即可生成 PDF） */
export function exportToPrint(title?: string): void {
  if (title) document.title = title
  // 套用打印样式：给 body 加 print-mode，结束后清理
  document.body.classList.add('printing')
  // 给浏览器一点时间重排（nextTick）
  setTimeout(() => {
    window.print()
    setTimeout(() => {
      document.body.classList.remove('printing')
    }, 200)
  }, 50)
}

/** 直接下载文本为文件（CSV/JSON 通用） */
export function downloadText(filename: string, text: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([text], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** 对象数组 → CSV（含 BOM 头，Excel 打开不乱码） */
export function toCSV(rows: Record<string, unknown>[]): string {
  if (!rows.length) return ''
  const headers = Object.keys(rows[0]!)
  const escape = (v: unknown) => {
    if (v == null) return ''
    const s = String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const lines = [headers.join(',')]
  for (const r of rows) lines.push(headers.map((h) => escape(r[h])).join(','))
  return '\ufeff' + lines.join('\n')
}

/* ===================== 业务报表导出（统一规范） ===================== */

export interface FilterItem {
  /** 维度名：状态 / 项目 / 部门 ... */
  label: string
  /** 维度值：全部 / 草稿 / 已审批 */
  value: string
}

/**
 * 导出表格的「出具单位」（公司名）。
 * xlsx 社区版不支持往单元格里嵌图片，所以纸面 logo 在表格里用公司名代替。
 * 由 settings store 在配置加载/变更时写入，导出函数直接读，调用方不用逐个传参。
 */
let exportOrgName = ''
export function setExportOrgName(name: string | undefined): void {
  exportOrgName = name?.trim() ?? ''
}
export function getExportOrgName(): string {
  return exportOrgName
}

/**
 * 「筛选条件」sheet 的行内容。
 * 抽成纯函数是为了能单测：xlsx 社区版不能嵌图，公司名只能以文字行出现在表头。
 */
export function buildMetaRows(input: {
  title: string
  generatedAt: string
  keyword?: string
  filters: FilterItem[]
  remark?: string
  orgName?: string
}): Record<string, unknown>[] {
  return [
    { 报表名称: input.title, 生成时间: input.generatedAt },
    ...(input.orgName ? [{ 报表名称: '出具单位', 生成时间: input.orgName }] : []),
    ...(input.keyword ? [{ 报表名称: '搜索关键字', 生成时间: input.keyword }] : []),
    ...input.filters.map((f) => ({ 报表名称: f.label, 生成时间: f.value })),
    ...(input.remark ? [{ 报表名称: '备注', 生成时间: input.remark }] : []),
  ]
}

export interface ReportMeta {
  /** 报表中文名：员工花名册 / 设备库存 等 */
  title: string
  /** 当前用户填入的搜索关键字（可空） */
  keyword?: string
  /** 多维筛选条件列表 */
  filters: FilterItem[]
  /** 报表说明 / 备注（可空） */
  remark?: string
}

export interface ReportExportOptions<T extends Record<string, unknown>> {
  meta: ReportMeta
  /** 数据明细（已按筛选过滤） */
  rows: T[]
  /** 可选：汇总行（如合计/分类统计），放在「汇总」sheet */
  summary?: Record<string, unknown>[]
  /** 自定义 sheet 顺序（默认：筛选条件 → 数据明细 → 汇总） */
  order?: Array<'meta' | 'data' | 'summary'>
}

/**
 * 业务报表统一导出
 * - 文件名：`{报表名}_YYYYMMDD_HHmm.xlsx`（规范命名）
 * - Sheet 1「筛选条件」：维度 / 值 / 报表标题 / 生成时间 / 备注
 * - Sheet 2「数据明细」：rows
 * - Sheet 3「汇总」（可选）：summary
 * - 全部 sheet 列宽自适应
 */
/** 报表文件规范命名：{报表名}_YYYYMMDD_HHmm.xlsx */
export function buildReportFilename(title: string): string {
  return `${title}_${dayjs().format('YYYYMMDD_HHmm')}.xlsx`
}

export async function exportReport<T extends Record<string, unknown>>(opts: ReportExportOptions<T>): Promise<string> {
  const XLSX = await loadXlsx()
  const now = dayjs()
  const generatedAt = now.format('YYYY-MM-DD HH:mm:ss')
  const filename = buildReportFilename(opts.meta.title)

  const order = opts.order ?? (opts.summary ? (['meta', 'data', 'summary'] as const) : (['meta', 'data'] as const))

  const wb = XLSX.utils.book_new()
  for (const key of order) {
    if (key === 'meta') {
      const metaRows = buildMetaRows({
        title: opts.meta.title,
        generatedAt,
        keyword: opts.meta.keyword,
        filters: opts.meta.filters,
        remark: opts.meta.remark,
        orgName: exportOrgName,
      })
      const ws = XLSX.utils.json_to_sheet(metaRows)
      ;(ws as WsWithCols)['!cols'] = [{ wch: 18 }, { wch: 36 }]
      XLSX.utils.book_append_sheet(wb, ws, '筛选条件')
    } else if (key === 'data') {
      if (!opts.rows.length) {
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['(无符合筛选条件的数据)']]), '数据明细')
      } else {
        const ws = XLSX.utils.json_to_sheet(opts.rows)
        const cols = Object.keys(opts.rows[0]!).map((k) => {
          const max = Math.min(
            36,
            Math.max(k.length, ...opts.rows.slice(0, 200).map((r) => String(r[k] ?? '').length)),
          )
          return { wch: max }
        })
        ;(ws as WsWithCols)['!cols'] = cols
        XLSX.utils.book_append_sheet(wb, ws, '数据明细')
      }
    } else if (key === 'summary' && opts.summary !== undefined) {
      const ws = XLSX.utils.json_to_sheet(opts.summary)
      if (opts.summary.length) {
        const cols = Object.keys(opts.summary[0]!).map((k) => {
          const max = Math.min(
            28,
            Math.max(k.length, ...opts.summary!.slice(0, 200).map((r) => String(r[k] ?? '').length)),
          )
          return { wch: max }
        })
        ;(ws as WsWithCols)['!cols'] = cols
      }
      XLSX.utils.book_append_sheet(wb, ws, '汇总')
    }
  }

  XLSX.writeFile(wb, filename)
  return filename
}