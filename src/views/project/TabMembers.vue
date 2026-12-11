<script setup lang="ts">
/** 项目人员：参与人员 + 工时贡献 */
import { computed, onMounted, ref } from 'vue'
import { useToast } from '@/composables/useToast'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassAvatar from '@/components/glass/GlassAvatar.vue'
import GlassProgress from '@/components/glass/GlassProgress.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassSkeleton from '@/components/glass/GlassSkeleton.vue'
import { employeeService } from '@/services/employeeService'
import { reportService } from '@/services/reportService'
import { taskService } from '@/services/taskService'
import { EMPLOYEE_STATUS, labelOf, type Option } from '@/constants'
import type { Employee, EmployeeStatus, Project } from '@/models'
import { Phone } from '@lucide/vue'

const props = defineProps<{ projectId: string; project: Project }>()

const members = ref<Employee[]>([])
const hoursMap = ref<Record<string, number>>({})
const taskMap = ref<Record<string, number>>({})
const loading = ref(true)
const error = ref<string | null>(null)
const toast = useToast()

onMounted(async () => {
  try {
    const [ms, ph, ts] = await Promise.all([
      employeeService.byProject(props.projectId),
      reportService.projectHours(props.projectId),
      taskService.byProject(props.projectId),
    ])
    members.value = ms
    hoursMap.value = Object.fromEntries([...ph.byEmp.entries()].map(([k, v]) => [k, v.hours]))
    taskMap.value = ts.reduce<Record<string, number>>((acc, t) => {
      const ids = [t.ownerId, ...(t.memberIds ?? [])]
      ids.forEach((id) => (acc[id] = (acc[id] ?? 0) + 1))
      return acc
    }, {})
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    error.value = msg
    toast.error('加载失败：' + msg)
  } finally {
    loading.value = false
  }
})

const maxHours = computed(() => Math.max(1, ...Object.values(hoursMap.value)))
const totalHours = computed(() => Object.values(hoursMap.value).reduce((a, b) => a + b, 0))
const statusOpt = (s: EmployeeStatus) => EMPLOYEE_STATUS.find((o: Option<EmployeeStatus>) => o.value === s) ?? EMPLOYEE_STATUS[0]!
</script>

<template>
  <GlassCard padding="lg">
    <template #header>
      <div>
        <h3 class="t-display text-[15px] font-semibold text-ink-1">项目人员</h3>
        <p class="mt-0.5 text-[12.5px] text-ink-3">
          {{ members.length }} 人参与 · 累计 {{ Math.round(totalHours) }} 工时
        </p>
      </div>
    </template>

    <GlassSkeleton v-if="loading" :lines="5" />
    <GlassEmpty v-else-if="!members.length" text="暂无参与人员" />

    <ul v-else class="grid gap-2.5 sm:grid-cols-2">
      <li
        v-for="m in members"
        :key="m.id"
        class="rounded-[18px] bg-nv-1 p-3.5 transition-colors hover:bg-nv-3"
      >
        <div class="flex items-start gap-3">
          <GlassAvatar :name="m.name" :hue="m.avatarHue" :size="40" />
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <span class="text-[13.5px] font-medium text-ink-1">{{ m.name }}</span>
              <span
                class="rounded-full px-1.5 py-0.5 text-[10px]"
                :style="{
                  background: statusOpt(m.status).color + '26',
                  color: statusOpt(m.status).color,
                }"
                >{{ labelOf(EMPLOYEE_STATUS, m.status) }}</span
              >
            </div>
            <p class="mt-0.5 truncate text-[11.5px] text-ink-3">{{ m.department }} · {{ m.position }}</p>
            <p class="t-num mt-1 flex items-center gap-1 text-[11px] text-ink-4">
              <Phone class="h-3 w-3" />{{ m.phone }}
            </p>
          </div>
          <div class="shrink-0 text-right">
            <p class="t-num text-[16px] font-semibold text-ink-1">{{ hoursMap[m.id] ?? 0 }}</p>
            <p class="text-[10.5px] text-ink-4">小时</p>
          </div>
        </div>
        <div class="mt-2.5">
          <GlassProgress :value="((hoursMap[m.id] ?? 0) / maxHours) * 100" size="thin" tone="ok" />
        </div>
        <p class="mt-1.5 text-[11px] text-ink-4">负责任务 {{ taskMap[m.id] ?? 0 }} 条 · {{ m.skill }}</p>
      </li>
    </ul>
  </GlassCard>
</template>
