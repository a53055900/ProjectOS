import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'

export interface BiFilterState {
  projectIds: string[]
  employeeIds: string[]
  customerIds: string[]
  dateStart: string
  dateEnd: string
  statuses: string[]
}

const EMPTY: BiFilterState = {
  projectIds: [],
  employeeIds: [],
  customerIds: [],
  dateStart: '',
  dateEnd: '',
  statuses: [],
}

/** P2-1：筛选状态持久化，刷新 / 重开页面不丢筛选条件 */
const STORAGE_KEY = 'bi-filter-state-v1'

function normalize(raw: unknown): BiFilterState | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const strArr = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  const str = (v: unknown): string => (typeof v === 'string' ? v : '')
  return {
    projectIds: strArr(o.projectIds),
    employeeIds: strArr(o.employeeIds),
    customerIds: strArr(o.customerIds),
    dateStart: str(o.dateStart),
    dateEnd: str(o.dateEnd),
    statuses: strArr(o.statuses),
  }
}

function loadPersisted(): BiFilterState {
  try {
    if (typeof localStorage === 'undefined') return { ...EMPTY }
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...EMPTY }
    return normalize(JSON.parse(raw)) ?? { ...EMPTY }
  } catch {
    return { ...EMPTY }
  }
}

function persist(state: BiFilterState): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    /* 存储不可用时静默降级为会话内状态 */
  }
}

export const useBiFilterStore = defineStore('biFilter', () => {
  const filter = ref<BiFilterState>(loadPersisted())

  watch(filter, (v) => persist(v), { deep: true })

  const active = computed(() =>
    filter.value.projectIds.length > 0 ||
    filter.value.employeeIds.length > 0 ||
    filter.value.customerIds.length > 0 ||
    filter.value.statuses.length > 0 ||
    !!filter.value.dateStart ||
    !!filter.value.dateEnd,
  )

  function setProjects(ids: string[]) { filter.value.projectIds = [...ids] }
  function setEmployees(ids: string[]) { filter.value.employeeIds = [...ids] }
  function setCustomers(ids: string[]) { filter.value.customerIds = [...ids] }
  function setDateRange(start: string, end: string) {
    filter.value.dateStart = start
    filter.value.dateEnd = end
  }
  function setStatuses(statuses: string[]) { filter.value.statuses = [...statuses] }
  function setQuickRange(range: 'week' | 'month' | 'quarter' | 'year') {
    const now = new Date()
    const y = now.getFullYear()
    const m = String(now.getMonth() + 1).padStart(2, '0')
    const d = String(now.getDate()).padStart(2, '0')
    const today = `${y}-${m}-${d}`
    switch (range) {
      case 'week': {
        const day = now.getDay() || 7
        const mon = new Date(now)
        mon.setDate(now.getDate() - day + 1)
        const my = mon.getFullYear()
        const mm = String(mon.getMonth() + 1).padStart(2, '0')
        const md = String(mon.getDate()).padStart(2, '0')
        filter.value.dateStart = `${my}-${mm}-${md}`
        filter.value.dateEnd = today
        break
      }
      case 'month':
        filter.value.dateStart = `${y}-${m}-01`
        filter.value.dateEnd = today
        break
      case 'quarter': {
        const qm = Math.floor((now.getMonth()) / 3) * 3 + 1
        filter.value.dateStart = `${y}-${String(qm).padStart(2, '0')}-01`
        filter.value.dateEnd = today
        break
      }
      case 'year':
        filter.value.dateStart = `${y}-01-01`
        filter.value.dateEnd = today
        break
    }
  }
  function reset() { filter.value = { ...EMPTY } }

  return {
    filter,
    active,
    setProjects,
    setEmployees,
    setCustomers,
    setDateRange,
    setStatuses,
    setQuickRange,
    reset,
  }
})
