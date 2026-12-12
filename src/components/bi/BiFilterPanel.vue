<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { SlidersHorizontal, RotateCcw } from '@lucide/vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassSelectMenu from '@/components/glass/GlassSelectMenu.vue'
import { useBiFilterStore } from '@/stores/biFilter'
import { db } from '@/database'
import { PROJECT_STATUS } from '@/constants'
import type { Employee, Project } from '@/models'

interface Opt { value: string; label: string }

const bi = useBiFilterStore()

const allProjects = ref<Opt[]>([])
const allEmployees = ref<Opt[]>([])
const allCustomers = ref<Opt[]>([])
const allProjectMap = ref<Map<string, Project>>(new Map())
const allEmployeeMap = ref<Map<string, Employee>>(new Map())

onMounted(async () => {
  const [ps, es, cs] = await Promise.all([db.projects.toArray(), db.employees.toArray(), db.customers.toArray()])
  const validProjects = ps.filter((p) => !p.deletedAt)
  allProjects.value = validProjects.map((p) => ({ value: p.id, label: p.name }))
  allProjectMap.value = new Map(validProjects.map((p) => [p.id, p]))
  allEmployees.value = es.map((e) => ({ value: e.id, label: e.name }))
  allEmployeeMap.value = new Map(es.map((e) => [e.id, e]))
  allCustomers.value = cs.map((c) => ({ value: c.id, label: c.name }))
})

const projectOptions = computed<Opt[]>(() => {
  const cids = bi.filter.customerIds
  if (!cids.length) return allProjects.value
  return allProjects.value.filter((p) => {
    const proj = allProjectMap.value.get(p.value)
    if (!proj) return false
    return cids.includes(proj.customerId ?? '') || cids.some((cid) => {
      const customer = allCustomers.value.find((c) => c.value === cid)
      return customer && proj.customer === customer.label
    })
  })
})

const employeeOptions = computed<Opt[]>(() => {
  const pids = bi.filter.projectIds
  if (!pids.length) return allEmployees.value
  return allEmployees.value.filter((e) => {
    const emp = allEmployeeMap.value.get(e.value)
    return emp && emp.projectIds.some((pid) => pids.includes(pid))
  })
})

const statusOptions = computed<Opt[]>(() => PROJECT_STATUS.map((s) => ({ value: s.value, label: s.label })))

/* ---------------- 日期范围：预置区间走下拉，自定义区间放在面板底部 ---------------- */
type RangeKey = 'all' | 'week' | 'month' | 'quarter' | 'year'
const RANGE_LABEL: Record<RangeKey, string> = {
  all: '全部时间', week: '本周', month: '本月', quarter: '本季', year: '本年',
}

function pad(n: number) { return String(n).padStart(2, '0') }
function ymd(d: Date) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }

const presetRange = computed<Record<RangeKey, [string, string]>>(() => {
  const now = new Date()
  const today = ymd(now)
  const day = now.getDay() || 7
  const mon = new Date(now)
  mon.setDate(now.getDate() - day + 1)
  const qm = Math.floor(now.getMonth() / 3) * 3 + 1
  return {
    all: ['', ''],
    week: [ymd(mon), today],
    month: [`${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`, today],
    quarter: [`${now.getFullYear()}-${pad(qm)}-01`, today],
    year: [`${now.getFullYear()}-01-01`, today],
  }
})

const dateKey = computed<string>(() => {
  const { dateStart, dateEnd } = bi.filter
  if (!dateStart && !dateEnd) return 'all'
  const hit = (Object.keys(presetRange.value) as RangeKey[]).find((k) => {
    const [s, e] = presetRange.value[k]
    return s === dateStart && e === dateEnd
  })
  return hit ?? 'custom'
})

const dateSummary = computed(() => {
  if (dateKey.value === 'custom') {
    const { dateStart, dateEnd } = bi.filter
    if (dateStart && dateEnd) return `${dateStart.slice(5)} ~ ${dateEnd.slice(5)}`
    return dateStart ? `${dateStart.slice(5)} 起` : `至 ${dateEnd.slice(5)}`
  }
  return RANGE_LABEL[dateKey.value as RangeKey] ?? '全部时间'
})

const dateOptions = computed(() => (Object.keys(RANGE_LABEL) as RangeKey[]).map((k) => ({ value: k, label: RANGE_LABEL[k] })))

function onDatePick(v: string | string[]) {
  const key = String(v) as RangeKey | 'custom'
  if (key === 'all') { bi.setDateRange('', ''); return }
  if (key === 'custom') return
  bi.setQuickRange(key)
}

const activeCount = computed(() => {
  const f = bi.filter
  return f.projectIds.length + f.employeeIds.length + f.customerIds.length + f.statuses.length
    + (f.dateStart || f.dateEnd ? 1 : 0)
})

function clear() { bi.reset() }
</script>

<template>
  <GlassCard padding="sm">
    <div class="flex flex-wrap items-center gap-2 max-sm:gap-1.5">
      <span class="flex items-center gap-1.5 pr-1 text-[13px] font-medium text-ink-1 max-sm:text-[12.5px]">
        <SlidersHorizontal class="h-4 w-4 text-ink-3" /> 筛选
        <span v-if="activeCount" class="rounded-full bg-accent/12 px-1.5 py-0.5 text-[12px] text-accent">{{ activeCount }}</span>
      </span>

      <GlassSelectMenu
        label="项目"
        :options="projectOptions"
        :model-value="bi.filter.projectIds"
        multiple
        searchable
        :width="340"
        @update:model-value="(v) => bi.setProjects(v as string[])"
      />

      <GlassSelectMenu
        label="人员"
        :options="employeeOptions"
        :model-value="bi.filter.employeeIds"
        multiple
        searchable
        :width="280"
        @update:model-value="(v) => bi.setEmployees(v as string[])"
      />

      <GlassSelectMenu
        label="客户"
        :options="allCustomers"
        :model-value="bi.filter.customerIds"
        multiple
        searchable
        :width="320"
        @update:model-value="(v) => bi.setCustomers(v as string[])"
      />

      <GlassSelectMenu
        label="状态"
        :options="statusOptions"
        :model-value="bi.filter.statuses"
        multiple
        :width="240"
        @update:model-value="(v) => bi.setStatuses(v as string[])"
      />

      <GlassSelectMenu
        label="日期"
        :options="dateOptions"
        :model-value="dateKey"
        :width="300"
        @update:model-value="onDatePick"
      >
        <template #extra>
          <div class="mt-1 rounded-[14px] border border-glass-line/70 bg-nv-1/60 p-2">
            <p class="mb-1.5 px-1 text-[12px] text-ink-4">自定义区间</p>
            <div class="flex items-center gap-1.5">
              <input
                v-model="bi.filter.dateStart"
                type="date"
                class="h-8 min-w-0 flex-1 rounded-[10px] border border-glass-line bg-nv-2/80 px-2 text-[12px] text-ink-1"
              />
              <span class="text-ink-4">~</span>
              <input
                v-model="bi.filter.dateEnd"
                type="date"
                class="h-8 min-w-0 flex-1 rounded-[10px] border border-glass-line bg-nv-2/80 px-2 text-[12px] text-ink-1"
              />
            </div>
          </div>
        </template>
      </GlassSelectMenu>

      <span v-if="dateKey === 'custom'" class="min-w-0 truncate text-[12px] text-ink-4">{{ dateSummary }}</span>

      <GlassButton v-if="bi.active" class="ml-auto" size="xs" tone="accent" @click="clear">
        <RotateCcw class="h-3 w-3" /> 重置
      </GlassButton>
    </div>
  </GlassCard>
</template>