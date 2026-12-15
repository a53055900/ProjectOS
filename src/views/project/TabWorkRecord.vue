<script setup lang="ts">
/** 隐蔽工程 / 调试 / 培训 / 安全交底 / 巡检记录（P1-17） */
import { onMounted, ref } from 'vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import { workRecordService } from '@/services/workRecordService'
import { useToast } from '@/composables/useToast'
import { useFormValidation, required } from '@/composables/useFormValidation'
import { WORK_RECORD_TYPE, labelOf } from '@/constants'
import type { Project, WorkRecord } from '@/models'
import { Plus, Trash2 } from '@lucide/vue'

const props = defineProps<{ projectId: string; project: Project }>()
const toast = useToast()

const list = ref<WorkRecord[]>([])
const loading = ref(true)
const open = ref(false)
const form = ref<Partial<WorkRecord>>({})

const { errors: wrErr, markTouched: wrTouch, validate: validateWr } = useFormValidation(
  (k) => (form.value as Record<string, unknown>)?.[k],
  { title: [required('标题')] },
)

async function load() {
  loading.value = true
  list.value = await workRecordService.byProject(props.projectId)
  loading.value = false
}
onMounted(load)

function openCreate() {
  form.value = {
    projectId: props.projectId,
    type: 'hidden',
    date: new Date().toISOString().slice(0, 10),
    memberIds: [],
    photoIds: [],
    attachmentIds: [],
    content: '',
  }
  open.value = true
}

async function save() {
  const v = form.value
  if (!validateWr()) {
    toast.warn('请完善必填项')
    return
  }
  const payload = {
    ...v,
    memberIds: v.memberIds ?? [],
    photoIds: v.photoIds ?? [],
    attachmentIds: v.attachmentIds ?? [],
  } as Omit<WorkRecord, 'id' | 'createdAt' | 'updatedAt'>
  if (v.id) await workRecordService.update(v.id, payload)
  else await workRecordService.create(payload)
  toast.ok('已保存')
  open.value = false
  await load()
}

async function remove(r: WorkRecord) {
  await workRecordService.remove(r.id)
  toast.info('已删除')
  await load()
}

const countOf = (t: string) => list.value.filter((r) => r.type === t).length
</script>

<template>
  <GlassCard padding="lg">
    <div class="mb-3 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h3 class="t-display text-[15px] font-semibold text-ink-1">施工记录</h3>
        <p class="mt-0.5 text-[12.5px] text-ink-3">
          隐蔽 {{ countOf('hidden') }} · 调试 {{ countOf('debug') }} · 培训 {{ countOf('training') }} · 交底
          {{ countOf('safety') }} · 巡检 {{ countOf('inspection') }}
        </p>
      </div>
      <GlassButton variant="primary" size="sm" @click="openCreate"><Plus class="h-4 w-4" />新增记录</GlassButton>
    </div>

    <GlassEmpty v-if="loading || !list.length" text="暂无施工记录" hint="隐蔽工程与调试记录是竣工资料的重要组成" />

    <ul v-else class="space-y-2">
      <li v-for="r in list" :key="r.id" class="rounded-[16px] bg-nv-1 p-3.5">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <GlassBadge :label="labelOf(WORK_RECORD_TYPE, r.type)" size="xs" />
              <span class="text-[13.5px] font-medium text-ink-1">{{ r.title }}</span>
            </div>
            <p class="t-num mt-1 text-[11.5px] text-ink-4">{{ r.date }} · {{ r.location || '未填写地点' }}</p>
            <p class="mt-1.5 line-clamp-2 text-[12.5px] text-ink-2">{{ r.content }}</p>
            <p v-if="r.conclusion" class="mt-1.5 text-[12px] text-ok">结论：{{ r.conclusion }}</p>
          </div>
          <button class="rounded-full p-1.5 text-ink-3 hover:bg-risk/10 hover:text-risk" @click="remove(r)">
            <Trash2 class="h-3.5 w-3.5" />
          </button>
        </div>
      </li>
    </ul>
  </GlassCard>

  <GlassModal :open="open" title="新增施工记录" width="620px" @close="open = false">
    <div class="grid gap-3 sm:grid-cols-2">
      <GlassField label="类型">
        <GlassInput :model-value="form.type" :options="WORK_RECORD_TYPE" @update:model-value="form = { ...form, type: $event as WorkRecord['type'] }" />
      </GlassField>
      <GlassField label="日期">
        <GlassInput :model-value="form.date" type="date" @update:model-value="form = { ...form, date: String($event ?? '') }" />
      </GlassField>
      <GlassField label="标题" required :span="2" :error="wrErr.title">
        <GlassInput :model-value="form.title" @update:model-value="form = { ...form, title: String($event ?? '') }" @blur="wrTouch('title')" />
      </GlassField>
      <GlassField label="地点" :span="2">
        <GlassInput :model-value="form.location" @update:model-value="form = { ...form, location: String($event ?? '') }" />
      </GlassField>
      <GlassField label="内容" :span="2">
        <GlassInput :model-value="form.content" type="textarea" :rows="3" @update:model-value="form = { ...form, content: String($event ?? '') }" />
      </GlassField>
      <GlassField label="结论 / 验收意见" :span="2">
        <GlassInput :model-value="form.conclusion" type="textarea" :rows="2" @update:model-value="form = { ...form, conclusion: String($event ?? '') }" />
      </GlassField>
    </div>
    <template #footer>
      <GlassButton variant="ghost" @click="open = false">取消</GlassButton>
      <GlassButton variant="primary" @click="save">保存</GlassButton>
    </template>
  </GlassModal>
</template>
