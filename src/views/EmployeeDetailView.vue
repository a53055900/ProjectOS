<script setup lang="ts">
/** 员工档案：基本信息 + 工时统计 + 参与项目 / 任务 / 日报 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassStat from '@/components/glass/GlassStat.vue'
import GlassProgress from '@/components/glass/GlassProgress.vue'
import GlassAvatar from '@/components/glass/GlassAvatar.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import ReportItem from '@/components/common/ReportItem.vue'
import { useLookups } from '@/composables/useLookups'
import { employeeService, type EmployeeStats } from '@/services/employeeService'
import { EMPLOYEE_STATUS, TASK_STATUS, labelOf } from '@/constants'
import { fmtDate, money, n2 } from '@/utils'
import { certState } from '@/utils/cert'
import type { Employee } from '@/models'
import { ArrowLeft, Building2, CalendarDays, IdCard, Mail, Phone, ShieldCheck, Sparkles, TriangleAlert } from '@lucide/vue'

const route = useRoute()
const router = useRouter()
const { projName, projOf } = useLookups()

const id = computed(() => String(route.params.id ?? ''))
const emp = ref<Employee | null>(null)
const profile = ref<EmployeeStats>({ reports: [], tasks: [], hours: 0, laborCost: 0, projectIds: [] })
const loading = ref(false)

const doneTasks = computed(() => profile.value.tasks.filter((t) => t.status === 'done').length)
const taskRate = computed(() =>
  profile.value.tasks.length ? Math.round((doneTasks.value / profile.value.tasks.length) * 100) : 0,
)

async function load() {
  if (!id.value) return
  loading.value = true
  const [e, p] = await Promise.all([employeeService.get(id.value), employeeService.profile(id.value)])
  emp.value = e ?? null
  profile.value = p
  loading.value = false
}
onMounted(load)
watch(id, load)
</script>

<template>
  <div class="page-surface anim-in">
    <GlassButton variant="ghost" size="sm" class="mb-3" @click="router.back()">
      <ArrowLeft class="h-4 w-4" />返回人员列表
    </GlassButton>

    <GlassCard v-if="!loading && !emp" padding="lg" radius="xl">
      <GlassEmpty text="未找到该员工" hint="可能已被删除或数据已清空">
        <GlassButton variant="secondary" size="sm" class="mt-1" @click="router.push('/employees')">
          回到人员管理
        </GlassButton>
      </GlassEmpty>
    </GlassCard>

    <template v-else-if="emp">
      <!-- 头部档案 -->
      <GlassCard padding="lg" radius="xl" class="mb-3">
        <div class="flex flex-wrap items-start gap-4">
          <GlassAvatar :name="emp.name" :hue="emp.avatarHue" :file-id="emp.avatarFileId" :size="68" ring />
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2.5">
              <h1 class="t-display text-[24px] font-semibold text-ink-1">{{ emp.name }}</h1>
              <GlassBadge
                :label="labelOf(EMPLOYEE_STATUS, emp?.status ?? '')"
                :tone="EMPLOYEE_STATUS.find((s) => s.value === emp?.status)?.tone"
                size="sm"
                dot
              />
              <GlassBadge :label="emp.position || '未设置岗位'" tone="accent" size="xs" />
            </div>
            <!-- 档案信息：手机上一行一条，平板以上横向排布；每行内部允许换行，避免长内容把文字挤成一列 -->
            <div class="mt-2 grid gap-1.5 text-[12.5px] leading-5 text-ink-3 sm:flex sm:flex-wrap sm:items-start sm:gap-x-4 sm:gap-y-1.5">
              <span class="flex items-start gap-1.5">
                <Building2 class="mt-[3px] h-3.5 w-3.5 shrink-0" /><span class="min-w-0">{{ emp.department || '—' }}</span>
              </span>
              <span class="flex items-start gap-1.5">
                <Phone class="mt-[3px] h-3.5 w-3.5 shrink-0" /><span class="t-num min-w-0">{{ emp.phone || '—' }}</span>
              </span>
              <span class="flex items-start gap-1.5">
                <CalendarDays class="mt-[3px] h-3.5 w-3.5 shrink-0" /><span class="min-w-0">入职 {{ fmtDate(emp.hireDate) }}</span>
              </span>
              <span class="flex items-start gap-1.5">
                <Sparkles class="mt-[3px] h-3.5 w-3.5 shrink-0" /><span class="min-w-0">{{ emp.skill || '—' }}</span>
              </span>
              <span v-if="emp.certName || emp.certExpiry" class="flex flex-wrap items-start gap-x-1.5 gap-y-1">
                <ShieldCheck class="mt-[3px] h-3.5 w-3.5 shrink-0" />
                <span class="min-w-0">{{ emp.certName || '证书' }}</span>
                <GlassBadge
                  v-if="certState(emp.certExpiry)"
                  class="shrink-0"
                  :label="certState(emp.certExpiry)?.text ?? ''"
                  :tone="certState(emp.certExpiry)?.tone === 'risk' ? 'risk' : certState(emp.certExpiry)?.tone === 'warn' ? 'warn' : 'ok'"
                  size="xs"
                  :dot="false"
                />
              </span>
              <span v-if="emp.emergencyContact || emp.emergencyPhone" class="flex flex-wrap items-start gap-x-1.5 gap-y-1">
                <TriangleAlert class="mt-[3px] h-3.5 w-3.5 shrink-0" />
                <span class="min-w-0">紧急联系人 {{ emp.emergencyContact || '—' }}</span>
                <a
                  v-if="emp.emergencyPhone"
                  :href="`tel:${emp.emergencyPhone}`"
                  class="t-num shrink-0 text-accent hover:opacity-70"
                >{{ emp.emergencyPhone }}</a>
              </span>
              <span v-if="emp.email" class="flex items-start gap-1.5">
                <Mail class="mt-[3px] h-3.5 w-3.5 shrink-0" /><span class="min-w-0 break-all">{{ emp.email }}</span>
              </span>
              <span class="flex items-start gap-1.5 sm:hidden">
                <IdCard class="mt-[3px] h-3.5 w-3.5 shrink-0" /><span class="t-num min-w-0">工号 {{ emp.code || '—' }}</span>
              </span>
            </div>
            <p v-if="emp.remark" class="mt-2 text-[12.5px] leading-relaxed text-ink-4">{{ emp.remark }}</p>
          </div>
          <div class="hidden text-right sm:block">
            <div class="text-[12px] text-ink-4">工号</div>
            <div class="t-num text-[15px] font-medium text-ink-1">{{ emp.code || '—' }}</div>
          </div>
        </div>
      </GlassCard>

      <!-- 统计 -->
      <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <GlassStat label="累计工时" :value="n2(profile.hours)" unit="h" tone="violet" hint="所有日报合计" />
        <GlassStat label="人工成本" :value="money(profile.laborCost)" tone="teal" :hint="`${money(emp.hourRate)}/小时`" />
        <GlassStat label="日报数量" :value="profile.reports.length" unit="篇" tone="accent" hint="历史提交记录" />
        <GlassStat label="任务完成率" :value="taskRate" unit="%" tone="ok" :hint="`${doneTasks}/${profile.tasks.length} 已完成`" />
      </div>

      <div class="mt-3 grid gap-3 lg:grid-cols-3">
        <!-- 参与项目 -->
        <GlassCard title="参与项目" :subtitle="`${profile.projectIds.length} 个项目`" padding="md" radius="lg">
          <GlassEmpty v-if="!profile.projectIds.length" text="暂未参与项目" />
          <div v-else class="space-y-2">
            <button
              v-for="p in profile.projectIds"
              :key="p"
              type="button"
              class="focus-ring w-full rounded-[18px] bg-nv-1 p-3.5 text-left transition-colors hover:bg-nv-3"
              @click="router.push(`/projects/${p}`)"
            >
              <div class="truncate text-[13.5px] font-medium text-ink-1">{{ projName(p) }}</div>
              <div class="mt-1.5 flex items-center gap-2">
                <span class="min-w-0 flex-1 truncate text-[12px] text-ink-4">{{ projOf(p)?.customer || '—' }}</span>
                <GlassProgress :value="projOf(p)?.progress ?? 0" size="thin" class="w-20 shrink-0" />
              </div>
            </button>
          </div>
        </GlassCard>

        <!-- 我的任务 -->
        <GlassCard title="我的任务" :subtitle="`${profile.tasks.length} 项`" padding="md" radius="lg">
          <GlassEmpty v-if="!profile.tasks.length" text="暂无任务" />
          <div v-else class="scroll-thin max-h-[420px] space-y-2 overflow-y-auto pr-1">
            <div
              v-for="t in profile.tasks"
              :key="t.id"
              class="rounded-[18px] bg-nv-1 p-3.5 transition-colors hover:bg-nv-3"
            >
              <div class="flex items-start justify-between gap-2">
                <span class="min-w-0 flex-1 truncate text-[13.5px] font-medium text-ink-1">{{ t.name }}</span>
                <GlassBadge
                  :label="labelOf(TASK_STATUS, t.status)"
                  :tone="TASK_STATUS.find((s) => s.value === t.status)?.tone"
                  size="xs"
                />
              </div>
              <div class="mt-1.5 truncate text-[12px] text-ink-4">{{ projName(t.projectId) }}</div>
              <div class="mt-2 flex items-center gap-2">
                <GlassProgress :value="t.progress" size="thin" show-value class="flex-1" />
                <span class="t-num shrink-0 text-[12px] text-ink-4">{{ fmtDate(t.dueDate) }}</span>
              </div>
            </div>
          </div>
        </GlassCard>

        <!-- 日报记录 -->
        <GlassCard title="日报记录" :subtitle="`${profile.reports.length} 篇`" padding="md" radius="lg">
          <GlassEmpty v-if="!profile.reports.length" text="暂无日报" />
          <div v-else class="scroll-thin max-h-[420px] space-y-2 overflow-y-auto pr-1">
            <ReportItem
              v-for="r in profile.reports"
              :key="r.id"
              :report="r"
              show-project
              @click="router.push('/reports')"
            />
          </div>
        </GlassCard>
      </div>
    </template>
  </div>
</template>
