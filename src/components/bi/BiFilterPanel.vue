<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { SlidersHorizontal, RotateCcw } from '@lucide/vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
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

function clear() { bi.reset() }
</script>

<template>
  <GlassCard padding="sm">
    <div class="flex flex-wrap items-center gap-2">
      <SlidersHorizontal class="h-4 w-4 text-ink-2" />
      <span class="text-[13px] font-medium text-ink-1">筛选</span>

      <select v-model="bi.filter.projectIds" multiple class="rounded border border-nv-2 bg-nv-1 px-2 py-1 text-[12px] text-ink-1">
        <option disabled value="">项目</option>
        <option v-for="o in projectOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
      </select>

      <select v-model="bi.filter.employeeIds" multiple class="rounded border border-nv-2 bg-nv-1 px-2 py-1 text-[12px] text-ink-1">
        <option disabled value="">人员</option>
        <option v-for="o in employeeOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
      </select>

      <select v-model="bi.filter.customerIds" multiple class="rounded border border-nv-2 bg-nv-1 px-2 py-1 text-[12px] text-ink-1">
        <option disabled value="">客户</option>
        <option v-for="o in allCustomers" :key="o.value" :value="o.value">{{ o.label }}</option>
      </select>

      <select v-model="bi.filter.statuses" multiple class="rounded border border-nv-2 bg-nv-1 px-2 py-1 text-[12px] text-ink-1">
        <option disabled value="">状态</option>
        <option v-for="s in PROJECT_STATUS" :key="s.value" :value="s.value">{{ s.label }}</option>
      </select>

      <input v-model="bi.filter.dateStart" type="date" class="rounded border border-nv-2 bg-nv-1 px-2 py-1 text-[12px] text-ink-1" placeholder="开始" />
      <input v-model="bi.filter.dateEnd" type="date" class="rounded border border-nv-2 bg-nv-1 px-2 py-1 text-[12px] text-ink-1" placeholder="结束" />

      <div class="flex gap-1">
        <GlassButton size="xs" @click="bi.setQuickRange('week')">本周</GlassButton>
        <GlassButton size="xs" @click="bi.setQuickRange('month')">本月</GlassButton>
        <GlassButton size="xs" @click="bi.setQuickRange('quarter')">本季</GlassButton>
        <GlassButton size="xs" @click="bi.setQuickRange('year')">本年</GlassButton>
      </div>

      <GlassButton v-if="bi.active" size="xs" tone="accent" @click="clear">
        <RotateCcw class="h-3 w-3" /> 重置
      </GlassButton>
    </div>
  </GlassCard>
</template>
