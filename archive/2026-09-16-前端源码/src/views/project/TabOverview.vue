<script setup lang="ts">
/** 项目概况：基本信息 + 统计指标 */
import { onMounted, ref } from 'vue'
import { useToast } from '@/composables/useToast'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassSkeleton from '@/components/glass/GlassSkeleton.vue'
import GlassAvatar from '@/components/glass/GlassAvatar.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import { projectService } from '@/services/projectService'
import { contactService } from '@/services/contactService'
import { useLookups } from '@/composables/useLookups'
import { CONTACT_CATEGORY, PROJECT_CATEGORY, labelOf } from '@/constants'
import { fmtDate, money } from '@/utils'
import type { Contact, Project } from '@/models'
import { Building2, FileText, HardHat, MapPin, Package, Phone, UserRound, Wallet } from '@lucide/vue'

const props = defineProps<{ projectId: string; project: Project }>()
const { empName, empOf } = useLookups()

const summary = ref<Awaited<ReturnType<typeof projectService.summarize>> | null>(null)
const contacts = ref<Contact[]>([])
const loading = ref(true)
const error = ref<string | null>(null)
const toast = useToast()

onMounted(async () => {
  try {
    const [s, c] = await Promise.all([projectService.summarize(props.projectId), contactService.byProject(props.projectId)])
    summary.value = s
    contacts.value = c
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    error.value = msg
    toast.error('加载失败：' + msg)
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <div v-if="loading" class="grid gap-3 lg:grid-cols-2">
    <GlassCard><GlassSkeleton :lines="6" /></GlassCard>
    <GlassCard><GlassSkeleton :lines="6" /></GlassCard>
  </div>

  <div v-else class="grid gap-3 lg:grid-cols-[1.35fr_1fr]">
    <GlassCard title="项目基本信息" padding="lg">
      <dl class="grid gap-x-6 gap-y-3.5 sm:grid-cols-2">
        <div>
          <dt class="flex items-center gap-1.5 text-[12px] text-ink-3"><UserRound class="h-3.5 w-3.5" />项目负责人</dt>
          <dd class="mt-1 flex items-center gap-2">
            <GlassAvatar :name="empName(project.ownerId)" :hue="empOf(project.ownerId)?.avatarHue ?? 210" :size="24" />
            <span class="text-[13.5px] text-ink-1">{{ empName(project.ownerId) }}</span>
            <span class="text-[11.5px] text-ink-4">{{ empOf(project.ownerId)?.position }}</span>
          </dd>
        </div>
        <div>
          <dt class="flex items-center gap-1.5 text-[12px] text-ink-3"><Building2 class="h-3.5 w-3.5" />建设单位</dt>
          <dd class="mt-1 text-[13.5px] text-ink-1">{{ project.customer }}</dd>
        </div>
        <div>
          <dt class="text-[12px] text-ink-3">施工单位</dt>
          <dd class="mt-1 text-[13.5px] text-ink-1">{{ project.contractor }}</dd>
        </div>
        <div>
          <dt class="text-[12px] text-ink-3">项目类型</dt>
          <dd class="mt-1">
            <GlassBadge :label="labelOf(PROJECT_CATEGORY, project.category)" tone="accent" size="xs" />
          </dd>
        </div>
        <div class="sm:col-span-2">
          <dt class="flex items-center gap-1.5 text-[12px] text-ink-3"><MapPin class="h-3.5 w-3.5" />项目地址</dt>
          <dd class="mt-1 text-[13.5px] text-ink-1">{{ project.address }}</dd>
        </div>
        <div>
          <dt class="text-[12px] text-ink-3">项目周期</dt>
          <dd class="t-num mt-1 text-[13.5px] text-ink-1">
            {{ fmtDate(project.startDate) }} → {{ fmtDate(project.endDate) }}
          </dd>
        </div>
        <div>
          <dt class="flex items-center gap-1.5 text-[12px] text-ink-3"><Wallet class="h-3.5 w-3.5" />合同金额</dt>
          <dd class="t-num mt-1 text-[13.5px] font-medium text-ink-1">{{ money(project.contractAmount) }}</dd>
        </div>
        <div class="sm:col-span-2">
          <dt class="text-[12px] text-ink-3">项目说明</dt>
          <dd class="mt-1 text-[13px] leading-relaxed text-ink-2">{{ project.description || '—' }}</dd>
        </div>
      </dl>

      <div class="hairline-t mt-5 pt-4">
        <p class="mb-2.5 flex items-center gap-1.5 text-[12.5px] font-medium text-ink-2">
          <Phone class="h-3.5 w-3.5" />项目联系人
        </p>
        <div class="flex flex-wrap gap-2">
          <div
            v-for="c in contacts"
            :key="c.id"
            class="flex items-center gap-2 rounded-[16px] bg-nv-1 px-3 py-2"
          >
            <GlassAvatar :name="c.name" :hue="(c.name.charCodeAt(0) * 31) % 360" :size="24" :ring="false" />
            <div class="min-w-0">
              <p class="text-[12.5px] text-ink-1">{{ c.name }}</p>
              <p class="t-num text-[11px] text-ink-3">{{ c.phone }}</p>
            </div>
            <GlassBadge :label="labelOf(CONTACT_CATEGORY, c.category)" size="xs" :dot="false" />
          </div>
          <p v-if="!contacts.length" class="text-[12px] text-ink-4">未关联联系人</p>
        </div>
      </div>
    </GlassCard>

    <div class="space-y-3">
      <GlassCard title="项目统计" subtitle="自动汇总" padding="lg">
        <div class="grid grid-cols-2 gap-2.5">
          <div v-for="k in [
            { label: '任务数量', value: summary?.taskCount ?? 0, icon: FileText, color: '#0A84FF' },
            { label: '人员数量', value: summary?.memberCount ?? 0, icon: HardHat, color: '#30D158' },
            { label: '设备数量', value: summary?.deviceCount ?? 0, icon: Package, color: '#40C8E0' },
            { label: '材料种类', value: summary?.materialCount ?? 0, icon: Package, color: '#BF5AF2' },
            { label: '问题数量', value: summary?.issueCount ?? 0, icon: FileText, color: '#FF453A' },
            { label: '日报数量', value: summary?.reportCount ?? 0, icon: FileText, color: '#FF9F0A' },
          ]" :key="k.label" class="rounded-[16px] bg-nv-1 p-3">
            <component :is="k.icon" class="h-4 w-4" :style="{ color: k.color }" :stroke-width="1.9" />
            <p class="t-num mt-2 text-[20px] font-semibold leading-none text-ink-1">{{ k.value }}</p>
            <p class="mt-1 text-[11.5px] text-ink-3">{{ k.label }}</p>
          </div>
        </div>
      </GlassCard>

      <GlassCard title="成本概览" padding="lg">
        <div class="space-y-3">
          <div class="flex items-center justify-between">
            <span class="text-[12.5px] text-ink-3">累计人工工时</span>
            <span class="t-num text-[15px] font-medium text-ink-1">{{ Math.round(summary?.hours ?? 0) }} 小时</span>
          </div>
          <div class="flex items-center justify-between">
            <span class="text-[12.5px] text-ink-3">人工成本</span>
            <span class="t-num text-[15px] font-medium text-ok">{{ money(summary?.laborCost ?? 0) }}</span>
          </div>
          <div class="flex items-center justify-between">
            <span class="text-[12.5px] text-ink-3">项目总成本</span>
            <span class="t-num text-[15px] font-medium text-ink-1">{{ money(summary?.totalCost ?? 0) }}</span>
          </div>
          <div class="flex items-center justify-between">
            <span class="text-[12.5px] text-ink-3">合同收入</span>
            <span class="t-num text-[15px] font-medium text-accent">{{ money(project.contractAmount) }}</span>
          </div>
        </div>
      </GlassCard>
    </div>
  </div>
</template>
