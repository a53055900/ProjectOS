<script setup lang="ts">
/** 项目勘察：现场勘察记录 + 初步材料清单，支持一键生成施工准备任务与材料清单 */
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import { surveyService } from '@/services/surveyService'
import { useToast } from '@/composables/useToast'
import { useFormValidation, required } from '@/composables/useFormValidation'
import type { Project, Survey, SurveyMaterial, SurveyStatus } from '@/models'
import { Binoculars, Plus, Sparkles, Trash2 } from '@lucide/vue'

const props = defineProps<{ projectId: string; project: Project }>()
const router = useRouter()
const toast = useToast()

const list = ref<Survey[]>([])
const loading = ref(true)
const open = ref(false)
const form = ref<Partial<Survey>>({})

const { errors: surveyErr, markTouched: surveyTouch, validate: validateSurvey } = useFormValidation(
  (k) => (form.value as Record<string, unknown>)?.[k],
  { date: [required('勘察日期')] },
)
const matDraft = ref<SurveyMaterial>({ name: '', unit: '台', qty: 1, estimatePrice: 0 })

async function load() {
  loading.value = true
  list.value = await surveyService.byProject(props.projectId)
  loading.value = false
}
onMounted(load)

const SURVEY_STATUS: { value: SurveyStatus; label: string }[] = [
  { value: 'draft', label: '草稿' },
  { value: 'submitted', label: '已提交' },
  { value: 'approved', label: '已确认' },
]

function openCreate() {
  form.value = {
    projectId: props.projectId,
    date: new Date().toISOString().slice(0, 10),
    surveyors: '',
    customerNeeds: '',
    siteEnv: '',
    power: '',
    network: '',
    conditions: '',
    risks: '',
    pointCount: undefined,
    conclusions: '',
    materials: [],
    photoIds: [],
    attachmentIds: [],
    status: 'draft',
  }
  open.value = true
}

function openEdit(s: Survey) {
  form.value = { ...s }
  open.value = true
}

function addMat() {
  if (!matDraft.value.name.trim()) return toast.warn('请填写材料名称')
  form.value = { ...form.value, materials: [...(form.value.materials ?? []), { ...matDraft.value }] }
  matDraft.value = { name: '', unit: '台', qty: 1, estimatePrice: 0 }
}

function removeMat(i: number) {
  form.value = { ...form.value, materials: (form.value.materials ?? []).filter((_, idx) => idx !== i) }
}

async function save() {
  const v = form.value
  if (!validateSurvey()) {
    toast.warn('请完善必填项')
    return
  }
  const payload = { ...v, materials: v.materials ?? [] } as Omit<Survey, 'id' | 'createdAt' | 'updatedAt'>
  if (v.id) await surveyService.update(v.id, payload)
  else await surveyService.create(payload)
  toast.ok('勘察已保存')
  open.value = false
  await load()
}

async function genPlan(s: Survey) {
  try {
    const r = await surveyService.generatePlan(props.projectId, s.id!)
    toast.ok(`已生成 ${r.tasks} 项施工准备任务、${r.bom} 条材料清单`)
    await load()
    router.push(`/projects/${props.projectId}?tab=task`)
  } catch (e) {
    toast.warn(e instanceof Error ? e.message : '生成失败')
  }
}

async function remove(s: Survey) {
  await surveyService.remove(s.id!)
  await load()
}
</script>

<template>
  <div class="space-y-3">
    <GlassCard padding="lg">
      <div class="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="t-display flex items-center gap-1.5 text-[15px] font-semibold text-ink-1">
            <Binoculars class="h-4 w-4 text-accent" />现场勘察
          </h3>
          <p class="mt-0.5 text-[12.5px] text-ink-3">共 {{ list.length }} 次勘察 · 勘察完成可一键生成施工准备</p>
        </div>
        <GlassButton variant="primary" size="sm" @click="openCreate()"><Plus class="h-4 w-4" />新增勘察</GlassButton>
      </div>

      <GlassEmpty v-if="loading || !list.length" text="暂无勘察记录" hint="点击右上角登记第一次现场勘察" />

      <ul v-else class="space-y-2">
        <li v-for="s in list" :key="s.id" class="rounded-[16px] bg-nv-1 p-3.5">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <GlassBadge
                  :label="SURVEY_STATUS.find((x) => x.value === s.status)?.label ?? s.status"
                  size="xs"
                  :tone="s.status === 'approved' ? 'ok' : 'idle'"
                />
                <span v-if="s.generated" class="rounded-full bg-accent/14 px-2 py-0.5 text-[10.5px] text-accent">已生成准备</span>
                <span class="t-num text-[11.5px] text-ink-4">勘察日期 {{ s.date }} · {{ s.surveyors }}</span>
              </div>
              <p class="t-num mt-1 text-[11.5px] text-ink-4">
                点位 {{ s.pointCount ?? '—' }} · 初步材料 {{ s.materials.length }} 项
                <template v-if="s.materials.length"> · 估算 {{ Math.round(s.materials.reduce((a, m) => a + m.qty * m.estimatePrice, 0)) }} 元</template>
              </p>
              <p v-if="s.conclusions" class="mt-1.5 text-[12.5px] text-ink-2">{{ s.conclusions }}</p>
            </div>
            <div class="flex items-center gap-1">
              <GlassButton
                v-if="!s.generated"
                size="sm"
                variant="ghost"
                :disabled="!s.materials.length"
                :title="s.materials.length ? '生成施工准备' : '请先填写初步材料'"
                @click="genPlan(s)"
              >
                <Sparkles class="h-3.5 w-3.5" />生成准备
              </GlassButton>
              <GlassButton size="sm" variant="ghost" @click="openEdit(s)">编辑</GlassButton>
              <button class="rounded-full p-1.5 text-ink-3 hover:bg-risk/10 hover:text-risk" @click="remove(s)">
                <Trash2 class="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </li>
      </ul>
    </GlassCard>

    <GlassModal :open="open" title="现场勘察登记" width="680px" @close="open = false">
      <div class="grid gap-3 sm:grid-cols-2">
        <GlassField label="勘察日期" required :error="surveyErr.date">
          <GlassInput :model-value="form.date" type="date" @update:model-value="form = { ...form, date: String($event ?? '') }" @blur="surveyTouch('date')" />
        </GlassField>
        <GlassField label="勘察人员">
          <GlassInput :model-value="form.surveyors" @update:model-value="form = { ...form, surveyors: String($event ?? '') }" />
        </GlassField>
        <GlassField label="点位数量">
          <GlassInput :model-value="form.pointCount" type="number" @update:model-value="form = { ...form, pointCount: $event ? Number($event) : undefined }" />
        </GlassField>
        <GlassField label="状态">
          <GlassInput
            :model-value="form.status"
            :options="SURVEY_STATUS"
            @update:model-value="form = { ...form, status: $event as SurveyStatus }"
          />
        </GlassField>
        <GlassField label="客户需求" :span="2">
          <GlassInput :model-value="form.customerNeeds" type="textarea" :rows="2" @update:model-value="form = { ...form, customerNeeds: String($event ?? '') }" />
        </GlassField>
        <GlassField label="现场环境">
          <GlassInput :model-value="form.siteEnv" type="textarea" :rows="2" @update:model-value="form = { ...form, siteEnv: String($event ?? '') }" />
        </GlassField>
        <GlassField label="施工条件 / 特殊要求">
          <GlassInput :model-value="form.conditions" type="textarea" :rows="2" @update:model-value="form = { ...form, conditions: String($event ?? '') }" />
        </GlassField>
        <GlassField label="电源情况">
          <GlassInput :model-value="form.power" @update:model-value="form = { ...form, power: String($event ?? '') }" />
        </GlassField>
        <GlassField label="网络情况">
          <GlassInput :model-value="form.network" @update:model-value="form = { ...form, network: String($event ?? '') }" />
        </GlassField>
        <GlassField label="风险问题" :span="2">
          <GlassInput :model-value="form.risks" type="textarea" :rows="2" @update:model-value="form = { ...form, risks: String($event ?? '') }" />
        </GlassField>
        <GlassField label="勘察结论" :span="2">
          <GlassInput :model-value="form.conclusions" type="textarea" :rows="2" @update:model-value="form = { ...form, conclusions: String($event ?? '') }" />
        </GlassField>

        <!-- 初步材料清单 -->
        <GlassField label="初步材料预算（一键生成 BOM）" :span="2">
          <div class="space-y-2">
            <div
              v-for="(m, i) in form.materials ?? []"
              :key="i"
              class="flex flex-wrap items-center gap-2 rounded-[12px] bg-nv-2 px-2.5 py-2 text-[12px]"
            >
              <span class="font-medium text-ink-1">{{ m.name }}</span>
              <span class="text-ink-4">{{ m.spec }}</span>
              <span class="t-num text-ink-3">{{ m.qty }}{{ m.unit }}</span>
              <span class="t-num text-ink-3">@{{ m.estimatePrice }}元</span>
              <button class="ml-auto rounded-full p-1 text-ink-3 hover:text-risk" @click="removeMat(i)">
                <Trash2 class="h-3.5 w-3.5" />
              </button>
            </div>
            <div class="flex flex-wrap items-end gap-2">
              <GlassInput v-model="matDraft.name" size="sm" placeholder="材料名称" class="min-w-[120px] flex-1" />
              <GlassInput v-model="matDraft.spec" size="sm" placeholder="规格" class="w-[90px]" />
              <GlassInput v-model="matDraft.unit" size="sm" placeholder="单位" class="w-[64px]" />
              <GlassInput v-model="matDraft.qty" size="sm" type="number" placeholder="数量" class="w-[72px]" />
              <GlassInput v-model="matDraft.estimatePrice" size="sm" type="number" placeholder="单价" class="w-[84px]" />
              <GlassButton size="sm" variant="secondary" @click="addMat"><Plus class="h-3.5 w-3.5" />添加</GlassButton>
            </div>
          </div>
        </GlassField>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="open = false">取消</GlassButton>
        <GlassButton variant="primary" @click="save">保存</GlassButton>
      </template>
    </GlassModal>
  </div>
</template>
