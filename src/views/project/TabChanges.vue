<script setup lang="ts">
/** 项目变更：变更台账 + 金额 / 工期影响 */
import { onMounted, ref } from 'vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassStat from '@/components/glass/GlassStat.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassField from '@/components/glass/GlassField.vue'
import { ArrowRight, Pencil, Plus, Trash2 } from '@lucide/vue'
import { changeService } from '@/services/changeService'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { CHANGE_TYPE, CHANGE_STATUS, TONE_COLOR, labelOf, type Option } from '@/constants'
import type { ChangeStatus, Project, ProjectChange } from '@/models'
import { money, TODAY } from '@/utils'

const props = defineProps<{ projectId: string; project: Project }>()
const { empName, empOptions } = useLookups()
const toast = useToast()

const changes = ref<ProjectChange[]>([])
const summary = ref<{ count: number; pending: number; amount: number; days: number }>({
  count: 0,
  pending: 0,
  amount: 0,
  days: 0,
})
const loading = ref(true)
const error = ref<string | null>(null)
const sheetOpen = ref(false)
const editing = ref<Partial<ProjectChange> | null>(null)

async function load() {
  loading.value = true
  error.value = null
  try {
  const [s, list] = await Promise.all([
    changeService.summary(props.projectId),
    changeService.byProject(props.projectId),
  ])
  summary.value = s
  changes.value = list
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    error.value = msg
    toast.error('加载失败：' + msg)
  } finally {
    loading.value = false
  }
}
onMounted(load)

function openCreate() {
  editing.value = {
    projectId: props.projectId,
    type: 'quantity',
    status: 'pending',
    amountImpact: 0,
    daysImpact: 0,
    date: TODAY(),
  }
  sheetOpen.value = true
}
function openEdit(c: ProjectChange) {
  editing.value = { ...c }
  sheetOpen.value = true
}

const titleError = ref('')

async function save() {
  const v = editing.value
  if (!v) return
  if (!v.title?.trim()) {
    titleError.value = '变更标题不能为空'
    toast.warn('请填写变更标题')
    return
  }
  if (v.id) {
    const { id, ...rest } = v as ProjectChange
    await changeService.update(id, rest)
    toast.ok('变更已更新')
  } else {
    await changeService.create({
      projectId: props.projectId,
      type: v.type ?? 'quantity',
      title: v.title,
      before: v.before ?? '',
      after: v.after ?? '',
      reason: v.reason ?? '',
      amountImpact: Number(v.amountImpact ?? 0),
      daysImpact: Number(v.daysImpact ?? 0),
      applicantId: v.applicantId ?? '',
      approver: v.approver,
      status: v.status ?? 'pending',
      date: v.date ?? TODAY(),
      attachmentIds: [],
    })
    toast.ok('变更已创建')
  }
  sheetOpen.value = false
  await load()
}

async function remove(c: ProjectChange) {
  await changeService.remove(c.id)
  toast.ok('变更已删除')
  await load()
}

const statusOpt = (s: ChangeStatus) => CHANGE_STATUS.find((o: Option<ChangeStatus>) => o.value === s) ?? CHANGE_STATUS[0]!
</script>

<template>
  <div class="space-y-3">
    <div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <GlassStat label="变更总数" :value="summary.count" hint="全部变更单" tone="accent" />
      <GlassStat label="待审批" :value="summary.pending" hint="等待审批" tone="warn" />
      <GlassStat
        label="金额影响"
        :value="money(summary.amount)"
        hint="已通过变更累计"
        :tone="summary.amount < 0 ? 'risk' : 'ok'"
      />
      <GlassStat label="工期影响" :value="`${summary.days}`" unit="天" hint="已通过变更累计" tone="violet" />
    </div>

    <GlassCard padding="lg">
      <template #header>
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 class="t-display text-[15px] font-semibold text-ink-1">变更台账</h3>
            <p class="mt-0.5 text-[12.5px] text-ink-3">{{ changes.length }} 条变更</p>
          </div>
          <GlassButton variant="primary" size="sm" @click="openCreate">
            <Plus class="h-4 w-4" :stroke-width="2.4" />新建变更
          </GlassButton>
        </div>
      </template>

      <GlassEmpty v-if="!loading && !changes.length" text="暂无变更" hint="工程变更可在此登记" />

      <ul v-else class="space-y-2.5">
        <li
          v-for="c in changes"
          :key="c.id"
          class="rounded-[18px] bg-nv-1 p-4 transition-colors hover:bg-nv-3"
        >
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2">
                <span class="text-[13.5px] font-medium text-ink-1">{{ c.title }}</span>
                <GlassBadge :label="labelOf(CHANGE_TYPE, c.type)" tone="violet" size="xs" />
                <GlassBadge :label="labelOf(CHANGE_STATUS, c.status)" :tone="statusOpt(c.status).tone" size="xs" />
              </div>

              <div v-if="c.before || c.after" class="mt-2 flex flex-wrap items-center gap-2 text-[12.5px]">
                <span class="rounded-[10px] bg-nv-2 px-2 py-1 text-ink-3">{{ c.before || '—' }}</span>
                <ArrowRight class="h-3.5 w-3.5 text-ink-4" />
                <span class="rounded-[10px] bg-nv-2 px-2 py-1 text-ink-2">{{ c.after || '—' }}</span>
              </div>
              <p v-if="c.reason" class="mt-1.5 text-[12.5px] leading-relaxed text-ink-3">原因：{{ c.reason }}</p>

              <div class="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px]">
                <span :style="{ color: c.amountImpact < 0 ? TONE_COLOR.risk : TONE_COLOR.ok }">
                  金额影响 {{ money(c.amountImpact) }}
                </span>
                <span :style="{ color: c.daysImpact < 0 ? TONE_COLOR.risk : '#ECF0F7' }">
                  工期影响 {{ c.daysImpact }} 天
                </span>
                <span class="text-ink-4">申请人 {{ empName(c.applicantId) }}</span>
                <span v-if="c.approver" class="text-ink-4">审批人 {{ empName(c.approver) }}</span>
                <span class="t-num text-ink-4">{{ c.date }}</span>
              </div>
            </div>

            <div v-if="!c.bomItemId && c.status!=='approved'" class="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                class="grid h-8 w-8 place-items-center rounded-[11px] text-ink-3 transition-colors hover:bg-nv-5 hover:text-ink-1"
                @click="openEdit(c)"
              >
                <Pencil class="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                class="grid h-8 w-8 place-items-center rounded-[11px] text-ink-3 transition-colors hover:bg-risk/15 hover:text-risk"
                @click="remove(c)"
              >
                <Trash2 class="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </li>
      </ul>
    </GlassCard>
  </div>

  <GlassSheet
    :open="sheetOpen"
    :title="editing?.id ? '编辑变更' : '新建变更'"
    :subtitle="project.name"
    size="auto"
    @close="sheetOpen = false"
  >
    <div v-if="editing" class="space-y-3">
      <GlassField label="变更标题" required :error="titleError">
        <GlassInput
          v-model="editing.title"
          placeholder="变更标题"
          @blur="titleError = editing?.title?.trim() ? '' : '变更标题不能为空'"
          @update:model-value="titleError = ''"
        />
      </GlassField>
      <GlassInput v-model="editing.type" type="text" :options="CHANGE_TYPE" placeholder="变更类型" />
      <GlassInput v-model="editing.before" type="textarea" placeholder="变更前" :rows="2" />
      <GlassInput v-model="editing.after" type="textarea" placeholder="变更后" :rows="2" />
      <GlassInput v-model="editing.reason" type="textarea" placeholder="变更原因" :rows="2" />
      <div class="grid grid-cols-2 gap-3">
        <GlassInput v-model="editing.amountImpact" type="number" placeholder="金额影响（元）" />
        <GlassInput v-model="editing.daysImpact" type="number" placeholder="工期影响（天）" />
      </div>
      <GlassInput v-model="editing.applicantId" type="text" :options="empOptions()" placeholder="申请人" />
      <GlassInput v-model="editing.status" type="text" :options="CHANGE_STATUS" placeholder="状态" />
      <GlassInput v-model="editing.date" type="date" placeholder="日期" />
    </div>
    <template #footer>
      <GlassButton variant="ghost" @click="sheetOpen = false">取消</GlassButton>
      <GlassButton variant="primary" @click="save">保存</GlassButton>
    </template>
  </GlassSheet>
</template>
