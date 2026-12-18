<script setup lang="ts">
/** 项目工具借用记录 */
import { computed, onMounted, ref } from 'vue'
import { useToast } from '@/composables/useToast'
import { useRouter } from 'vue-router'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassSkeleton from '@/components/glass/GlassSkeleton.vue'
import { toolService } from '@/services/toolService'
import { db } from '@/database'
import { useLookups } from '@/composables/useLookups'
import { fmtDate, isOverdue } from '@/utils'
import type { Project, Tool, ToolLoan } from '@/models'
import { Wrench } from '@lucide/vue'

const props = defineProps<{ projectId: string; project: Project }>()
const router = useRouter()
const { empName } = useLookups()

const loans = ref<ToolLoan[]>([])
const tools = ref<Tool[]>([])
const loading = ref(true)
const error = ref<string | null>(null)
const toast = useToast()

onMounted(async () => {
  try {
    const [ls, ts] = await Promise.all([toolService.loans(), db.tools.toArray()])
    loans.value = ls.filter((l) => l.projectId === props.projectId)
    tools.value = ts
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    error.value = msg
    toast.error('加载失败：' + msg)
  } finally {
    loading.value = false
  }
})

const toolName = (id: string) => tools.value.find((t) => t.id === id)?.name ?? '—'
const active = computed(() => loans.value.filter((l) => !l.actualReturnAt))
const overdue = computed(() => active.value.filter((l) => isOverdue(l.expectReturnAt)))

async function returnLoan(l: ToolLoan) {
  await toolService.returnTool(l.id)
  loans.value = (await toolService.loans()).filter((x) => x.projectId === props.projectId)
}
</script>

<template>
  <GlassCard padding="lg">
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="t-display text-[15px] font-semibold text-ink-1">工具借用</h3>
          <p class="mt-0.5 text-[12px] text-ink-3">
            {{ loans.length }} 条记录 · 在借 {{ active.length }} 件<span v-if="overdue.length" class="text-risk">
              · 超期 {{ overdue.length }} 件</span
            >
          </p>
        </div>
        <GlassButton size="sm" variant="secondary" @click="router.push('/tools?new=borrow')">
          <Wrench class="h-4 w-4" />借用工具
        </GlassButton>
      </div>
    </template>

    <GlassSkeleton v-if="loading" :lines="4" />
    <GlassEmpty v-else-if="!loans.length" text="暂无工具借用记录" />

    <ul v-else class="space-y-2">
      <li
        v-for="l in loans"
        :key="l.id"
        class="flex items-center gap-3 rounded-[16px] bg-nv-1 px-3.5 py-3"
      >
        <span
          class="grid h-9 w-9 shrink-0 place-items-center rounded-[14px]"
          :style="{ background: l.actualReturnAt ? 'var(--badge-ok-bg)' : isOverdue(l.expectReturnAt) ? 'var(--badge-risk-bg)' : 'var(--badge-accent-bg)' }"
        >
          <Wrench
            class="h-4 w-4"
            :style="{ color: l.actualReturnAt ? 'var(--badge-ok-fg)' : isOverdue(l.expectReturnAt) ? 'var(--badge-risk-fg)' : 'var(--badge-accent-fg)' }"
            :stroke-width="1.9"
          />
        </span>
        <div class="min-w-0 flex-1">
          <p class="truncate text-[13px] text-ink-1">{{ toolName(l.toolId) }}</p>
          <p class="t-num truncate text-[12px] text-ink-4">
            {{ empName(l.employeeId) }} · 借出 {{ fmtDate(l.borrowAt) }} · 应还 {{ fmtDate(l.expectReturnAt) }}
          </p>
        </div>
        <GlassBadge
          :label="l.actualReturnAt ? '已归还' : isOverdue(l.expectReturnAt) ? '超期' : '借用中'"
          :tone="l.actualReturnAt ? 'ok' : isOverdue(l.expectReturnAt) ? 'risk' : 'accent'"
          size="xs"
        />
        <GlassButton v-if="!l.actualReturnAt" size="xs" variant="ghost" @click="returnLoan(l)">归还</GlassButton>
      </li>
    </ul>
  </GlassCard>
</template>
