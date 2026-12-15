<script setup lang="ts">
/** 项目验收：内部 / 甲方验收记录 */
import { onMounted, ref } from 'vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassAvatar from '@/components/glass/GlassAvatar.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import { Pencil, Plus, Trash2 } from '@lucide/vue'
import { acceptanceService } from '@/services/acceptanceService'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { ACCEPTANCE_TYPE, ACCEPTANCE_RESULT, labelOf, type Option } from '@/constants'
import type { Acceptance, AcceptanceResult, Project } from '@/models'
import { TODAY } from '@/utils'

const props = defineProps<{ projectId: string; project: Project }>()
const { empName, empOf, empOptions } = useLookups()
const toast = useToast()

const list = ref<Acceptance[]>([])
const loading = ref(true)
const error = ref<string | null>(null)
const sheetOpen = ref(false)
const editing = ref<Partial<Acceptance> | null>(null)
const rectText = ref('')

async function load() {
  loading.value = true
  error.value = null
  try {
  list.value = await acceptanceService.byProject(props.projectId)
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
  editing.value = { projectId: props.projectId, type: 'internal', result: 'pass', date: TODAY(), memberIds: [] }
  rectText.value = ''
  sheetOpen.value = true
}
function openEdit(a: Acceptance) {
  editing.value = { ...a }
  rectText.value = (a.rectifications ?? []).join('\n')
  sheetOpen.value = true
}

async function save() {
  const v = editing.value
  if (!v) return
  const rectifications = rectText.value.split('\n').map((s) => s.trim()).filter(Boolean)
  if (v.id) {
    const { id, ...rest } = v as Acceptance
    await acceptanceService.update(id, { ...rest, rectifications })
    toast.ok('验收已更新')
  } else {
    await acceptanceService.create({
      projectId: props.projectId,
      type: v.type ?? 'internal',
      date: v.date ?? TODAY(),
      memberIds: v.memberIds ?? [],
      result: v.result ?? 'pass',
      rectifications,
      opinion: v.opinion ?? '',
      photoIds: [],
      attachmentIds: [],
    })
    toast.ok('验收已登记')
  }
  sheetOpen.value = false
  await load()
}

async function remove(a: Acceptance) {
  await acceptanceService.remove(a.id)
  toast.ok('验收已删除')
  await load()
}

const resultOpt = (r: AcceptanceResult) =>
  ACCEPTANCE_RESULT.find((o: Option<AcceptanceResult>) => o.value === r) ?? ACCEPTANCE_RESULT[0]!

function onMember(val: string | number | undefined) {
  if (editing.value) editing.value.memberIds = val ? [String(val)] : []
}
</script>

<template>
  <GlassCard padding="lg">
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="t-display text-[15px] font-semibold text-ink-1">验收记录</h3>
          <p class="mt-0.5 text-[12.5px] text-ink-3">{{ list.length }} 次验收</p>
        </div>
        <GlassButton variant="primary" size="sm" @click="openCreate">
          <Plus class="h-4 w-4" :stroke-width="2.4" />新建验收
        </GlassButton>
      </div>
    </template>

    <GlassEmpty v-if="!loading && !list.length" text="暂无验收记录" hint="阶段完工后可登记验收" />

    <ul v-else class="space-y-2.5">
      <li
        v-for="a in list"
        :key="a.id"
        class="rounded-[18px] bg-nv-1 p-4 transition-colors hover:bg-nv-3"
      >
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2">
              <GlassBadge :label="labelOf(ACCEPTANCE_TYPE, a.type)" tone="violet" size="xs" />
              <GlassBadge :label="labelOf(ACCEPTANCE_RESULT, a.result)" :tone="resultOpt(a.result).tone" size="xs" />
              <span class="t-num text-[12px] text-ink-4">{{ a.date }}</span>
            </div>

            <div class="mt-2 flex flex-wrap items-center gap-2">
              <span
                v-for="m in a.memberIds"
                :key="m"
                class="inline-flex items-center gap-1.5 rounded-full bg-nv-2 py-1 pl-1 pr-2.5"
              >
                <GlassAvatar :name="empName(m)" :hue="empOf(m)?.avatarHue ?? 210" :size="18" :ring="false" />
                <span class="text-[12px] text-ink-2">{{ empName(m) }}</span>
              </span>
            </div>

            <p v-if="a.opinion" class="mt-2 text-[12.5px] leading-relaxed text-ink-3">意见：{{ a.opinion }}</p>

            <div v-if="a.rectifications.length" class="mt-2 flex flex-wrap gap-1.5">
              <span
                v-for="(r, i) in a.rectifications"
                :key="i"
                class="rounded-full bg-warn/10 px-2 py-0.5 text-[12px] text-warn"
              >
                {{ r }}
              </span>
            </div>
          </div>

          <div class="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              class="grid h-8 w-8 place-items-center rounded-[11px] text-ink-3 transition-colors hover:bg-nv-5 hover:text-ink-1"
              v-if="!a.bomItemId" @click="openEdit(a)"
            >
              <Pencil class="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              class="grid h-8 w-8 place-items-center rounded-[11px] text-ink-3 transition-colors hover:bg-risk/15 hover:text-risk"
              v-if="!a.bomItemId" @click="remove(a)"
            >
              <Trash2 class="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </li>
    </ul>
  </GlassCard>

  <GlassSheet
    :open="sheetOpen"
    :title="editing?.id ? '编辑验收' : '新建验收'"
    :subtitle="project.name"
    size="auto"
    @close="sheetOpen = false"
  >
    <div v-if="editing" class="space-y-3">
      <div class="grid gap-3 sm:grid-cols-2">
        <GlassField label="验收类型">
          <GlassInput v-model="editing.type" type="text" :options="ACCEPTANCE_TYPE" placeholder="验收类型" />
        </GlassField>
        <GlassField label="验收日期" required>
          <GlassInput v-model="editing.date" type="date" placeholder="验收日期" />
        </GlassField>
        <GlassField label="验收成员">
          <GlassInput
            :model-value="editing.memberIds?.[0] ?? ''"
            type="text"
            :options="empOptions()"
            placeholder="验收成员"
            @update:model-value="onMember"
          />
        </GlassField>
        <GlassField label="验收结果">
          <GlassInput v-model="editing.result" type="text" :options="ACCEPTANCE_RESULT" placeholder="验收结果" />
        </GlassField>
      </div>
      <GlassField label="整改项（每行一条）" :span="2">
        <GlassInput v-model="rectText" type="textarea" placeholder="整改项（每行一条）" :rows="3" />
      </GlassField>
      <GlassField label="验收意见" :span="2">
        <GlassInput v-model="editing.opinion" type="textarea" placeholder="验收意见" :rows="2" />
      </GlassField>
    </div>
    <template #footer>
      <GlassButton variant="ghost" @click="sheetOpen = false">取消</GlassButton>
      <GlassButton variant="primary" @click="save">保存</GlassButton>
    </template>
  </GlassSheet>
</template>
