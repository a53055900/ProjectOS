<script setup lang="ts">
/** 日报条目：项目详情与日报中心复用 */
import GlassAvatar from '@/components/glass/GlassAvatar.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import { useLookups } from '@/composables/useLookups'
import { relativeDay } from '@/utils'
import type { DailyReport } from '@/models'
import { Clock, MapPin, TriangleAlert } from '@lucide/vue'

const props = defineProps<{ report: DailyReport; showProject?: boolean }>()
const emit = defineEmits<{ click: [report: DailyReport] }>()
const { empName, empOf, projName } = useLookups()
</script>

<template>
  <div
    class="cursor-pointer rounded-[18px] bg-nv-1 p-4 transition-colors hover:bg-nv-3"
    @click="emit('click', props.report)"
  >
    <div class="flex items-start gap-3">
      <GlassAvatar :name="empName(report.employeeId)" :hue="empOf(report.employeeId)?.avatarHue ?? 210" :file-id="empOf(report.employeeId)?.avatarFileId" :size="36" />
      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center gap-2">
          <span class="text-[13.5px] font-medium text-ink-1">{{ empName(report.employeeId) }}</span>
          <span class="text-[11.5px] text-ink-4">{{ empOf(report.employeeId)?.position }}</span>
          <GlassBadge :label="`${report.hours}h`" tone="accent" size="xs" :dot="false" />
          <span class="t-num text-[11.5px] text-ink-4">{{ relativeDay(report.date) }}</span>
        </div>

        <p v-if="showProject" class="mt-0.5 truncate text-[11.5px] text-ink-3">{{ projName(report.projectId) }}</p>

        <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-4">
          <span class="inline-flex items-center gap-1"><MapPin class="h-3 w-3" />{{ report.location || '—' }}</span>
          <span class="t-num inline-flex items-center gap-1">
            <Clock class="h-3 w-3" />{{ report.startTime }} - {{ report.endTime }}
          </span>
        </div>

        <p class="mt-2 text-[12.5px] leading-relaxed text-ink-2">{{ report.content }}</p>

        <p
          v-if="report.problems"
          class="mt-2 flex items-start gap-1.5 rounded-[12px] bg-warn/10 px-2.5 py-1.5 text-[11.5px] text-warn"
        >
          <TriangleAlert class="mt-0.5 h-3.5 w-3.5 shrink-0" />{{ report.problems }}
        </p>
      </div>
    </div>
  </div>
</template>
