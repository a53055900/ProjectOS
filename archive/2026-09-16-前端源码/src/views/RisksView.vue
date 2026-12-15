<script setup lang="ts">
/** 风险中心：全公司自动化预警 + 风险台账 */
import { computed, onMounted, ref } from 'vue'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassSkeleton from '@/components/glass/GlassSkeleton.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import { collectAlerts, type AlertItem } from '@/metrics/alerts'
import { riskService } from '@/services/workRecordService'
import { useToast } from '@/composables/useToast'
import { RISK_LEVEL, RISK_STATUS, labelOf } from '@/constants'
import type { Risk } from '@/models'
import { ShieldAlert } from '@lucide/vue'

const toast = useToast()
const alerts = ref<AlertItem[]>([])
const risks = ref<Risk[]>([])
const loading = ref(true)
const tab = ref<'alert' | 'risk'>('alert')
const kindFilter = ref<'all' | AlertItem['kind']>('all')

async function load() {
  loading.value = true
  const [a, r] = await Promise.all([collectAlerts(), riskService.list()])
  alerts.value = a
  risks.value = r.sort((x, y) => y.foundAt.localeCompare(x.foundAt))
  loading.value = false
}
onMounted(load)

const kinds = [
  { value: 'all', label: '全部' },
  { value: 'schedule', label: '工期' },
  { value: 'cost', label: '成本' },
  { value: 'purchase', label: '采购' },
  { value: 'issue', label: '问题' },
  { value: 'progress', label: '进度' },
]

const shown = computed(() => (kindFilter.value === 'all' ? alerts.value : alerts.value.filter((a) => a.kind === kindFilter.value)))
const severeCount = computed(() => alerts.value.filter((a) => a.level === 'severe').length)

async function toRisk(a: AlertItem) {
  if (!a.projectId) return toast.warn('该预警未关联项目')
  await riskService.upsertFromAlert({
    projectId: a.projectId,
    title: a.title,
    category: a.kind === 'cost' ? 'cost' : a.kind === 'schedule' ? 'schedule' : a.kind === 'purchase' ? 'contract' : 'other',
    level: a.level === 'severe' ? 'severe' : a.level === 'risk' ? 'high' : 'medium',
    measure: a.desc,
  })
  toast.ok('已转入风险台账')
  await load()
}

async function closeRisk(r: Risk) {
  await riskService.close(r.id)
  await load()
}
</script>

<template>
  <div class="anim-in mx-auto w-full max-w-[1680px] px-3 pb-6 sm:px-1">
    <PageHeader title="风险中心" subtitle="工期 / 成本 / 采购 / 问题 四类自动预警">
      <template #actions>
        <GlassButton size="sm" variant="secondary" @click="load">刷新</GlassButton>
      </template>
    </PageHeader>

    <section class="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
      <div class="glass rounded-[18px] p-3.5">
        <p class="text-[11.5px] text-ink-3">预警总数</p>
        <p class="t-num mt-1 text-[22px] font-semibold text-ink-1">{{ alerts.length }}</p>
      </div>
      <div class="glass rounded-[18px] p-3.5">
        <p class="text-[11.5px] text-ink-3">严重</p>
        <p class="t-num mt-1 text-[22px] font-semibold text-risk">{{ severeCount }}</p>
      </div>
      <div class="glass rounded-[18px] p-3.5">
        <p class="text-[11.5px] text-ink-3">风险台账</p>
        <p class="t-num mt-1 text-[22px] font-semibold text-warn">{{ risks.length }}</p>
      </div>
      <div class="glass rounded-[18px] p-3.5">
        <p class="text-[11.5px] text-ink-3">未关闭风险</p>
        <p class="t-num mt-1 text-[22px] font-semibold text-ink-1">{{ risks.filter((r) => r.status !== 'closed').length }}</p>
      </div>
    </section>

    <GlassSegmented v-model="tab" :options="[{ value: 'alert', label: '自动预警' }, { value: 'risk', label: '风险台账' }]" class="mb-3" />

    <GlassSkeleton v-if="loading" :lines="6" />

    <template v-else>
      <GlassCard v-if="tab === 'alert'" padding="lg">
        <div class="mb-3 flex flex-wrap gap-2">
          <button
            v-for="k in kinds"
            :key="k.value"
            class="rounded-full px-3 py-1 text-[12px] transition-colors"
            :class="kindFilter === k.value ? 'bg-accent/14 text-accent' : 'bg-nv-2 text-ink-3 hover:text-ink-1'"
            @click="kindFilter = k.value as ('all' | AlertItem['kind'])"
          >
            {{ k.label }}
          </button>
        </div>

        <GlassEmpty v-if="!shown.length" text="暂无预警" hint="系统会自动检测工期、成本、采购与问题风险" />

        <ul v-else class="space-y-2">
          <li v-for="a in shown" :key="a.id" class="rounded-[16px] bg-nv-1 p-3.5">
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-2">
                  <ShieldAlert class="h-3.5 w-3.5" :class="a.level === 'severe' ? 'text-risk' : 'text-warn'" />
                  <span class="text-[13.5px] font-medium text-ink-1">{{ a.title }}</span>
                  <GlassBadge
                    :label="a.kind === 'cost' ? '成本' : a.kind === 'schedule' ? '工期' : a.kind === 'purchase' ? '采购' : a.kind === 'issue' ? '问题' : a.kind === 'device' ? '设备' : '进度'"
                    size="xs" :tone="a.level === 'severe' ? 'risk' : 'warn'" />
                </div>
                <p class="mt-1 text-[12px] text-ink-3">{{ a.desc }}</p>
                <p v-if="a.projectName" class="mt-1 text-[11.5px] text-ink-4">{{ a.projectName }}</p>
              </div>
              <div class="flex items-center gap-2">
                <GlassButton v-if="a.projectId" size="sm" variant="ghost" @click="toRisk(a)">转风险</GlassButton>
              </div>
            </div>
          </li>
        </ul>
      </GlassCard>

      <GlassCard v-else padding="lg">
        <GlassEmpty v-if="!risks.length" text="暂无风险台账" />
        <ul v-else class="space-y-2">
          <li v-for="r in risks" :key="r.id" class="rounded-[16px] bg-nv-1 p-3.5">
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-2">
                  <GlassBadge :label="labelOf(RISK_LEVEL, r.level)" size="xs" :tone="r.level === 'high' || r.level === 'severe' ? 'risk' : 'warn'" />
                  <GlassBadge :label="labelOf(RISK_STATUS, r.status)" size="xs" :dot="false" />
                  <span class="text-[13.5px] font-medium text-ink-1">{{ r.title }}</span>
                </div>
                <p v-if="r.measure" class="mt-1 text-[12px] text-ink-3">措施：{{ r.measure }}</p>
              </div>
              <GlassButton v-if="r.status !== 'closed'" size="sm" variant="ghost" @click="closeRisk(r)">关闭</GlassButton>
            </div>
          </li>
        </ul>
      </GlassCard>
    </template>
  </div>
</template>
