/**
 * 通用筛选 + 导出 组合式
 *
 * 目标：让所有业务列表页（员工/设备/物资/任务/合同/采购/日报/风险 等）
 * 用同一个 API 完成「关键词 + 多维筛选 + 日期范围 + 导出 Excel」，
 * 避免每个页面重复写一遍 computed + watcher。
 *
 * 用法示例：
 *   const r = useReportFilter({
 *     title: '员工花名册',
 *     source: () => employees.value,
 *     keyword: (row, kw) =>
 *       [row.name, row.code, row.department, row.position].some((v) =>
 *         (v ?? '').toLowerCase().includes(kw),
 *       ),
 *     predicates: [
 *       { key: 'status', field: 'status', label: '状态' },
 *       { key: 'department', field: 'department', label: '部门' },
 *       { key: 'hireDate', field: 'hireDate', type: 'dateRange', label: '入职日期' },
 *     ],
 *   })
 *   // r.filtered, r.filters, r.filterState.keyword, r.export()
 *
 * 注：filterState 内部字段全部为 string（dateRange 内部存为 `${start}|${end}`），
 * 模板里直接 v-model 即可，不需要任何类型转换。
 */

import { computed, reactive, type ComputedRef } from 'vue'
import { exportReport, type FilterItem } from '@/utils/exporters'
import type { AnyRows } from '@/types'

export type FilterType = 'enum' | 'dateRange' | 'text'

export interface PredicateSpec<T> {
  /** 响应式筛选 key，存到筛选状态 */
  key: string
  /** 数据行上对应的字段名（一维） */
  field: keyof T & string
  /** 中文标签，用于导出 sheet「筛选条件」 */
  label: string
  /** 筛选类型：enum（单值）、dateRange（两个日期）、text（自定义文本输入） */
  type?: FilterType
  /**
   * 可选：把枚举值的「code」翻译成「label」，例如 status='active' → '在职'
   * 默认取数据行上的字段原值
   */
  dict?: Record<string, string>
  /** 自定义匹配函数（覆盖默认） */
  match?: (row: T, value: string) => boolean
}

export interface UseReportFilterOptions<T> {
  /** 报表中文名 */
  title: string
  /** 数据源（响应式数组） */
  source: () => T[]
  /** 关键词匹配函数：返回 true 表示包含 */
  keyword: (row: T, kw: string) => boolean
  /** 筛选条件列表 */
  predicates?: PredicateSpec<T>[]
}

export interface UseReportFilterReturn<T> {
  /** 筛选状态（reactive 对象，可直接 v-model 绑定） */
  filterState: { keyword: string; [k: string]: string }
  /** 数据源总条数 */
  totalCount: ComputedRef<number>
  /** 当前筛选后条数 */
  filteredCount: ComputedRef<number>
  /** 筛选后的数据列表 */
  filtered: ComputedRef<T[]>
  /** 当前生效的筛选条件列表（用于导出 sheet） */
  filters: ComputedRef<FilterItem[]>
  /** 重置全部筛选 */
  reset: () => void
  /** 一键导出 Excel（xlsx 按需加载，故返回 Promise） */
  exportToExcel: (
    rowsTransform?: (row: T) => Record<string, unknown>,
    extraOpts?: {
      summary?: Record<string, unknown>[]
      remark?: string
    },
  ) => Promise<string>
  /** 内部用：把 dateRange 字符串 'start|end' 拆成 [start,end] */
  getDateRange: (key: string) => [string, string]
  /** 内部用：把 [start,end] 拼成 'start|end' 存到 filterState */
  setDateRange: (key: string, range: [string, string]) => void
}

/** 内部用：把 dateRange 字段格式化为 'start|end'（空值省略） */
function packDateRange(s: string, e: string): string {
  return `${s || ''}|${e || ''}`
}
function unpackDateRange(s: string): [string, string] {
  if (!s) return ['', '']
  const [a, b] = s.split('|')
  return [a ?? '', b ?? '']
}

/** 泛型约束放宽：接受任何对象（不强制 Record） */
export function useReportFilter<T>(opts: UseReportFilterOptions<T>): UseReportFilterReturn<T> {
  /* ----------- 筛选状态（reactive，可直接 v-model） ----------- */
  const filterState = reactive<{ keyword: string; [k: string]: string }>({ keyword: '' })
  for (const p of opts.predicates ?? []) {
    filterState[p.key] = ''
  }

  const totalCount = computed(() => opts.source().length)
  const filteredCount = computed(() => filtered.value.length)

  /** 数据筛选逻辑 */
  const filtered = computed<T[]>(() => {
    const list = opts.source()
    const kw = String(filterState.keyword ?? '').trim().toLowerCase()
    const predicates = opts.predicates ?? []

    return list.filter((row) => {
      if (kw && !opts.keyword(row, kw)) return false

      for (const p of predicates) {
        const raw = String(filterState[p.key] ?? '')
        if (p.match) {
          if (!p.match(row, raw)) return false
          continue
        }
        if (p.type === 'dateRange') {
          const [s, e] = unpackDateRange(raw)
          if (!s && !e) continue
          const v = String(row[p.field] ?? '')
          if (s && v && v < s) return false
          if (e && v && v > e) return false
          continue
        }
        if (p.type === 'text') {
          const v = raw.trim().toLowerCase()
          if (!v) continue
          const cell = String(row[p.field] ?? '').toLowerCase()
          if (!cell.includes(v)) return false
          continue
        }
        // enum（单值）
        if (!raw) continue
        if (String(row[p.field] ?? '') !== raw) return false
      }
      return true
    })
  })

  /** 导出筛选条件列表（用于导出 sheet） */
  const filters = computed<FilterItem[]>(() => {
    const list: FilterItem[] = []
    if (filterState.keyword) {
      list.push({ label: '搜索关键字', value: String(filterState.keyword) })
    }
    for (const p of opts.predicates ?? []) {
      const raw = String(filterState[p.key] ?? '')
      if (p.type === 'dateRange') {
        const [s, e] = unpackDateRange(raw)
        if (s || e) list.push({ label: p.label, value: `${s || '不限'} 至 ${e || '不限'}` })
        continue
      }
      if (!raw) continue
      const display = p.dict ? p.dict[raw] ?? raw : raw
      list.push({ label: p.label, value: display })
    }
    return list
  })

  /** 重置全部筛选 */
  function reset(): void {
    filterState.keyword = ''
    for (const p of opts.predicates ?? []) {
      filterState[p.key] = ''
    }
  }

  /** 一键导出 Excel */
  function exportToExcel(
    rowsTransform?: (row: T) => Record<string, unknown>,
    extraOpts?: {
      summary?: Record<string, unknown>[]
      remark?: string
    },
  ): Promise<string> {
    const rows = rowsTransform
      ? filtered.value.map(rowsTransform)
      : (filtered.value as AnyRows)
    return exportReport({
      meta: {
        title: opts.title,
        keyword: filterState.keyword ? String(filterState.keyword) : undefined,
        filters: filters.value,
        remark: extraOpts?.remark,
      },
      rows,
      summary: extraOpts?.summary,
    })
  }

  function getDateRange(key: string): [string, string] {
    return unpackDateRange(String(filterState[key] ?? ''))
  }
  function setDateRange(key: string, range: [string, string]): void {
    filterState[key] = packDateRange(range[0], range[1])
  }

  return {
    filterState,
    totalCount,
    filteredCount,
    filtered,
    filters,
    reset,
    exportToExcel,
    getDateRange,
    setDateRange,
  }
}