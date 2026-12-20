<script setup lang="ts">
/**
 * 项目勘察（C 档重构）
 * 五步式表单：基本信息 → 现场条件 → 点位与需求 → 材料预算 → 风险与结论
 * 点位明细落 points 表，可回写任务 / BOM / 风险台账；已确认的勘察锁定只读。
 */
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import { surveyService, type GeneratePlanResult } from '@/services/surveyService'
import { pointService, type PointSummaryRow } from '@/services/pointService'
import { materialService } from '@/services/materialService'
import { photoService } from '@/services/photoService'
import { useToast } from '@/composables/useToast'
import {
  POINT_STATUS_LABEL,
  POINT_SYSTEM_LABEL,
  type Material,
  type PointSystem,
  type Project,
  type ProjectPoint,
  type Survey,
  type SurveyMaterial,
  type SurveyStatus,
} from '@/models'
import { uid } from '@/utils'
import { Binoculars, Camera, ArrowLeft, ArrowRight, Plus, Sparkles, Trash2, X } from '@lucide/vue'
import { confirmAction } from '@/composables/useConfirm'

const props = defineProps<{ projectId: string; project: Project }>()
const router = useRouter()
const toast = useToast()

const list = ref<Survey[]>([])
const summary = ref<PointSummaryRow[]>([])
const loading = ref(true)

async function load() {
  loading.value = true
  const [s, sum] = await Promise.all([surveyService.byProject(props.projectId), pointService.summary(props.projectId)])
  list.value = s
  summary.value = sum
  loading.value = false
}
onMounted(load)

const SURVEY_STATUS: { value: SurveyStatus; label: string }[] = [
  { value: 'draft', label: '草稿' },
  { value: 'submitted', label: '已提交' },
  { value: 'approved', label: '已确认' },
]
const SYSTEM_OPTIONS = (Object.keys(POINT_SYSTEM_LABEL) as PointSystem[]).map((k) => ({ value: k, label: POINT_SYSTEM_LABEL[k] }))
const STEPS = [
  { n: 1, label: '基本信息' },
  { n: 2, label: '现场条件' },
  { n: 3, label: '点位与需求' },
  { n: 4, label: '材料预算' },
  { n: 5, label: '风险与结论' },
]

/* ---------------- 表单状态 ---------------- */
const open = ref(false)
const step = ref(1)
const saving = ref(false)
const readonly = ref(false)
const form = ref<Partial<Survey>>({})
/** 表单里的点位行：下拉与数字框回传的是 string，落库前统一转回模型 */
interface PointRow extends Omit<ProjectPoint, 'system' | 'status' | 'quantity' | 'cableLength'> {
  system: string
  status: string
  quantity: number | string
  cableLength?: number | string
}
const points = ref<PointRow[]>([])
const materials = ref<Material[]>([])
const uploadCount = ref(0)

const totalQty = computed(() => points.value.reduce((a, p) => a + (Number(p.quantity) || 0), 0))
const cableTotal = computed(() => points.value.reduce((a, p) => a + (Number(p.cableLength) || 0), 0))
const bomAmount = computed(() => (form.value.materials ?? []).reduce((a, m) => a + (Number(m.qty) || 0) * (Number(m.estimatePrice) || 0), 0))

function resetDraft() {
  step.value = 1
  readonly.value = false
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
    pointCount: 0,
    conclusions: '',
    materials: [],
    photoIds: [],
    attachmentIds: [],
    status: 'draft',
  }
  points.value = []
  uploadCount.value = 0
}

async function openCreate() {
  resetDraft()
  open.value = true
}

async function openEdit(s: Survey) {
  resetDraft()
  form.value = { ...s, materials: (s.materials ?? []).map((m) => ({ ...m })) }
  points.value = (await pointService.bySurvey(s.id!)) as unknown as PointRow[]
  readonly.value = s.status === 'approved'
  open.value = true
}

/* ---------------- 点位 ---------------- */
function addPoint(preset?: Partial<PointRow>) {
  points.value = [
    ...points.value,
    {
      id: uid('pt'),
      projectId: props.projectId,
      surveyId: form.value.id,
      system: 'cctv',
      name: '',
      code: '',
      location: '',
      quantity: 1,
      unit: '个',
      deviceSpec: '',
      wireSpec: '',
      cableLength: 0,
      status: 'planned',
      remark: '',
      ...preset,
    } as PointRow,
  ]
}
const PRESETS: { label: string; p: Partial<PointRow> }[] = [
  { label: '网络摄像机', p: { system: 'cctv', name: '网络摄像机', deviceSpec: '400 万枪机', wireSpec: '超五类', cableLength: 30 } },
  { label: '门禁读卡器', p: { system: 'access', name: '门禁一体机', deviceSpec: '人脸识别', wireSpec: '网线+电源', cableLength: 20 } },
  { label: '报警探测器', p: { system: 'alarm', name: '红外探测器', deviceSpec: '双鉴', wireSpec: 'RVV2*1.0', cableLength: 40 } },
  { label: '网络面板', p: { system: 'network', name: '网络信息点', deviceSpec: '六类模块', wireSpec: '六类', cableLength: 25 } },
  { label: '广播吸顶喇叭', p: { system: 'audio', name: '吸顶喇叭', deviceSpec: '6W', wireSpec: 'RVV2*1.5', cableLength: 40 } },
]
function removePoint(id: string) {
  points.value = points.value.filter((p) => p.id !== id)
}
function duplicatePoint(p: PointRow) {
  points.value = [...points.value, { ...p, id: uid('pt') } as PointRow]
}

/* ---------------- 材料 ---------------- */
const matPick = ref('')
onMounted(async () => {
  materials.value = (await materialService.list()).filter((m) => m.enabled !== false).slice(0, 500)
})
function addMatBlank() {
  form.value = {
    ...form.value,
    materials: [...(form.value.materials ?? []), { name: '', unit: '个', qty: 1, estimatePrice: 0, spec: '' } as SurveyMaterial],
  }
}
function addMatFromLib(code: string) {
  const m = materials.value.find((x) => x.code === code)
  if (!m) return
  form.value = {
    ...form.value,
    materials: [
      ...(form.value.materials ?? []),
      { name: m.name, spec: m.spec, unit: m.unit, qty: 1, estimatePrice: m.refPrice || m.unitPrice || 0 },
    ],
  }
  matPick.value = ''
}
function removeMat(i: number) {
  form.value = { ...form.value, materials: (form.value.materials ?? []).filter((_, idx) => idx !== i) }
}
const matOptions = computed(() => materials.value.map((m) => ({ value: m.code, label: `${m.name}${m.spec ? ' · ' + m.spec : ''}` })))

/* ---------------- 照片 ---------------- */
const uploading = ref(false)
async function onPhotos(e: Event) {
  const input = e.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  if (!files.length) return
  uploading.value = true
  try {
    const ids: string[] = []
    for (const f of files) {
      const photo = await photoService.upload(props.projectId, f, 'before', {
        date: form.value.date,
        remark: '勘察照片',
      })
      ids.push(photo.id)
    }
    form.value = { ...form.value, photoIds: [...(form.value.photoIds ?? []), ...ids] }
    uploadCount.value += ids.length
    toast.ok(`已上传 ${ids.length} 张勘察照片`)
  } catch (err) {
    toast.warn(err instanceof Error ? err.message : '照片上传失败')
  } finally {
    uploading.value = false
    input.value = ''
  }
}

/* ---------------- 保存 ---------------- */
async function save(status?: SurveyStatus) {
  if (!form.value.date) {
    step.value = 1
    toast.warn('请填写勘察日期')
    return
  }
  const named = points.value.filter((p) => p.name.trim())
  if (named.length !== points.value.length) {
    step.value = 3
    toast.warn('有点位未填名称，请先补全或删除')
    return
  }
  saving.value = true
  try {
    const payload = {
      ...form.value,
      projectId: props.projectId,
      pointCount: totalQty.value,
      materials: (form.value.materials ?? []).filter((m) => m.name.trim()),
      status: status ?? (form.value.status ?? 'draft'),
    } as Omit<Survey, 'id' | 'createdAt' | 'updatedAt'>
    let id = form.value.id
    if (id) await surveyService.update(id, payload)
    else {
      const created = await surveyService.create(payload)
      id = created.id
    }
    await pointService.replaceForSurvey(
      props.projectId,
      id,
      named.map((p) => ({
        ...p,
        quantity: Number(p.quantity) || 0,
        cableLength: p.cableLength === '' ? undefined : Number(p.cableLength) || undefined,
      })) as unknown as ProjectPoint[],
    )
    toast.ok(status === 'submitted' ? '勘察已提交' : '勘察已保存')
    open.value = false
    await load()
  } catch (e) {
    toast.warn(e instanceof Error ? e.message : '保存失败')
  } finally {
    saving.value = false
  }
}

async function setStatus(s: Survey, next: SurveyStatus) {
  if (next === 'approved' && (s.pointCount ?? 0) <= 0 && !s.materials.length) {
    toast.warn('点位数与材料都为空，确认前请先补全勘察内容')
    return
  }
  if (next === 'draft' && !(await confirmAction({
    title: '回退为草稿',
    message: '回退后可以继续修改。因为已经生成过施工准备，改完请点「重新同步」把改动同步到任务和材料预算。',
    confirmText: '回退为草稿',
  }))) return
  await surveyService.update(s.id!, { status: next })
  toast.ok(
    next === 'approved'
      ? '勘察已确认（锁定编辑）'
      : next === 'submitted'
        ? '勘察已提交'
        : s.generated
          ? '已回退为草稿，改完记得重新同步'
          : '已回退为草稿',
  )
  await load()
}

async function remove(s: Survey) {
  if (!(await confirmAction({
    title: '删除勘察记录',
    message: `${s.date} 的勘察记录与关联点位会一起删除，不可撤销。`,
    tone: 'danger',
  }))) return
  await pointService.replaceForSurvey(props.projectId, s.id!, [])
  await surveyService.remove(s.id!)
  toast.info('已删除')
  await load()
}

/* ---------------- 生成 / 重新同步 ---------------- */
const planOpen = ref(false)
const planSurvey = ref<Survey | null>(null)
const planMakeRisk = ref(true)
const planBusy = ref(false)
const planResult = ref<GeneratePlanResult | null>(null)

function openPlan(s: Survey) {
  planSurvey.value = s
  planMakeRisk.value = !!s.risks?.trim()
  planResult.value = null
  planOpen.value = true
}
async function runPlan() {
  const s = planSurvey.value
  if (!s) return
  planBusy.value = true
  try {
    const r = await surveyService.generatePlan(props.projectId, s.id!, { sync: true, makeRisks: planMakeRisk.value })
    planResult.value = r
    toast.ok(`同步完成：材料 ${r.bom} 项、任务 ${r.tasks} 项、风险 ${r.risks} 条`)
    await load()
  } catch (e) {
    toast.warn(e instanceof Error ? e.message : '生成失败')
  } finally {
    planBusy.value = false
  }
}
function gotoPrep() {
  planOpen.value = false
  router.push(`/projects/${props.projectId}?tab=task`)
}
</script>

<template>
  <div class="space-y-3">
    <!-- 项目点位汇总：跨勘察累计 -->
    <GlassCard v-if="summary.length" padding="lg">
      <div class="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <h3 class="t-display text-[15px] font-semibold text-ink-1">项目点位汇总</h3>
        <span class="t-num text-[12px] text-ink-4">
          共 {{ summary.reduce((a, r) => a + r.count, 0) }} 条 · {{ summary.reduce((a, r) => a + r.quantity, 0) }} 个点位 · 线缆 {{ Math.round(summary.reduce((a, r) => a + r.cableLength, 0)) }} 米
        </span>
      </div>
      <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div v-for="r in summary" :key="r.system" class="rounded-[14px] bg-nv-1 px-3 py-2">
          <p class="text-[12px] text-ink-3">{{ r.label }}</p>
          <p class="t-num text-[17px] font-semibold text-ink-1">{{ r.quantity }}<span class="ml-1 text-[11px] font-normal text-ink-4">个 / {{ r.count }} 条</span></p>
          <p v-if="r.cableLength" class="t-num text-[11px] text-ink-4">线缆 {{ Math.round(r.cableLength) }} m</p>
        </div>
      </div>
    </GlassCard>

    <GlassCard padding="lg">
      <div class="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="t-display flex items-center gap-1.5 text-[15px] font-semibold text-ink-1">
            <Binoculars class="h-4 w-4 text-accent" />现场勘察
          </h3>
          <p class="mt-0.5 text-[12px] text-ink-3">共 {{ list.length }} 次 · 点位 / 材料 / 风险可一键回写任务、材料预算、风险台账</p>
        </div>
        <GlassButton variant="primary" size="sm" @click="openCreate()"><Plus class="h-4 w-4" />新增勘察</GlassButton>
      </div>

      <GlassEmpty v-if="loading || !list.length" text="暂无勘察记录" hint="点右上角登记第一次现场勘察：填点位、列材料，保存后一键生成施工准备" />

      <ul v-else class="space-y-2">
        <li v-for="s in list" :key="s.id" class="rounded-[16px] bg-nv-1 p-3.5">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2">
                <GlassBadge
                  :label="SURVEY_STATUS.find((x) => x.value === s.status)?.label ?? s.status"
                  size="xs"
                  :tone="s.status === 'approved' ? 'ok' : s.status === 'submitted' ? 'warn' : 'idle'"
                />
                <span v-if="s.generated" class="rounded-full bg-accent/14 px-2 py-0.5 text-[12px] text-accent">已生成准备</span>
                <span class="t-num text-[12px] text-ink-4">勘察日期 {{ s.date }} · {{ s.surveyors || '未填人员' }}</span>
              </div>
              <p class="t-num mt-1 text-[12px] text-ink-4">
                点位 {{ s.pointCount ?? 0 }} 个 · 材料 {{ s.materials.length }} 项
                <template v-if="s.materials.length">
                  · 估算 {{ Math.round(s.materials.reduce((a, m) => a + m.qty * m.estimatePrice, 0)) }} 元
                </template>
                <template v-if="s.photoIds?.length"> · 照片 {{ s.photoIds.length }} 张</template>
              </p>
              <p v-if="s.customerNeeds" class="mt-1.5 line-clamp-2 text-[12px] text-ink-2">{{ s.customerNeeds }}</p>
              <p v-if="s.conclusions" class="mt-1 line-clamp-2 text-[12px] text-ink-3">结论：{{ s.conclusions }}</p>
            </div>
            <div class="flex flex-wrap items-center gap-1">
              <GlassButton size="sm" variant="ghost" @click="openEdit(s)">{{ s.status === 'approved' ? '查看' : '编辑' }}</GlassButton>
              <GlassButton v-if="s.status === 'draft'" size="sm" variant="ghost" @click="setStatus(s, 'submitted')">提交</GlassButton>
              <GlassButton v-if="s.status === 'submitted'" size="sm" variant="ghost" @click="setStatus(s, 'approved')">确认</GlassButton>
              <GlassButton v-if="s.status === 'approved'" size="sm" variant="ghost" @click="setStatus(s, 'draft')">回退</GlassButton>
              <GlassButton size="sm" :variant="s.generated ? 'secondary' : 'ghost'" @click="openPlan(s)">
                <Sparkles class="h-3.5 w-3.5" />{{ s.generated ? '重新同步' : '生成准备' }}
              </GlassButton>
              <button class="rounded-full p-1.5 text-ink-3 hover:bg-risk/10 hover:text-risk" title="删除" @click="remove(s)">
                <Trash2 class="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </li>
      </ul>
    </GlassCard>

    <!-- 五步表单 -->
    <GlassModal :open="open" :title="form.id ? (readonly ? '勘察详情（已确认锁定）' : '编辑勘察') : '现场勘察登记'" width="920px" @close="open = false">
      <!-- 步骤条 -->
      <div class="-mt-1 mb-3 flex flex-wrap items-center gap-1.5">
        <button
          v-for="s in STEPS"
          :key="s.n"
          class="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] transition"
          :class="step === s.n ? 'bg-accent/16 font-medium text-accent' : 'bg-nv-2 text-ink-3 hover:text-ink-1'"
          @click="step = s.n"
        >
          <span class="t-num inline-flex h-4 w-4 items-center justify-center rounded-full text-[10px]" :class="step === s.n ? 'bg-accent text-white' : 'bg-nv-3 text-ink-3'">{{ s.n }}</span>
          {{ s.label }}
        </button>
        <span class="ml-auto t-num text-[11px] text-ink-4">{{ step }} / {{ STEPS.length }}</span>
      </div>

      <fieldset :disabled="readonly" class="min-w-0 border-0 p-0">
        <!-- 1 基本信息 -->
        <div v-show="step === 1" class="grid gap-3 sm:grid-cols-2">
          <GlassField label="勘察日期" required>
            <GlassInput :model-value="form.date" type="date" @update:model-value="form = { ...form, date: String($event ?? '') }" />
          </GlassField>
          <GlassField label="勘察人员" hint="多人用顿号分隔">
            <GlassInput :model-value="form.surveyors" placeholder="张工、李工" @update:model-value="form = { ...form, surveyors: String($event ?? '') }" />
          </GlassField>
          <GlassField label="状态">
            <GlassInput :model-value="form.status" :options="SURVEY_STATUS" @update:model-value="form = { ...form, status: $event as SurveyStatus }" />
          </GlassField>
          <GlassField label="现场照片" :hint="`已登记 ${(form.photoIds ?? []).length} 张`">
            <div class="flex items-center gap-2">
              <label class="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-nv-2 px-3 py-1.5 text-[12px] text-ink-2 hover:bg-nv-3">
                <Camera class="h-3.5 w-3.5" />{{ uploading ? '上传中…' : '选择照片' }}
                <input type="file" accept="image/*" multiple class="hidden" :disabled="uploading || readonly" @change="onPhotos" />
              </label>
              <span v-if="uploadCount" class="text-[12px] text-ink-4">本次新增 {{ uploadCount }} 张</span>
            </div>
          </GlassField>
          <GlassField label="客户需求" :span="2">
            <GlassInput
              :model-value="form.customerNeeds"
              type="textarea"
              :rows="3"
              placeholder="要覆盖哪些区域、实现什么功能、验收标准（如 30 天存储、人脸识别开门）"
              @update:model-value="form = { ...form, customerNeeds: String($event ?? '') }"
            />
          </GlassField>
        </div>

        <!-- 2 现场条件 -->
        <div v-show="step === 2" class="grid gap-3 sm:grid-cols-2">
          <GlassField label="现场环境" :span="2" hint="建筑结构、层高、桥架、吊顶、有无强电井">
            <GlassInput :model-value="form.siteEnv" type="textarea" :rows="2" placeholder="例：5 层办公楼，层高 3.2m，弱电井每层 1 个，桥架已预埋 1/3" @update:model-value="form = { ...form, siteEnv: String($event ?? '') }" />
          </GlassField>
          <GlassField label="电源情况" hint="取电位置、容量、是否需 UPS">
            <GlassInput :model-value="form.power" placeholder="例：弱电井有 220V，需加 6kVA UPS" @update:model-value="form = { ...form, power: String($event ?? '') }" />
          </GlassField>
          <GlassField label="网络情况" hint="专线带宽、IP 规划、是否上云">
            <GlassInput :model-value="form.network" placeholder="例：已有 200M 专线，需划分 3 个 VLAN" @update:model-value="form = { ...form, network: String($event ?? '') }" />
          </GlassField>
          <GlassField label="施工条件 / 特殊要求" :span="2" hint="作业时间、高空作业、报备、临时用电">
            <GlassInput :model-value="form.conditions" type="textarea" :rows="2" placeholder="例：只能夜间施工，需办理动火证，吊顶内禁止踩踏" @update:model-value="form = { ...form, conditions: String($event ?? '') }" />
          </GlassField>
        </div>

        <!-- 3 点位与需求 -->
        <div v-show="step === 3" class="space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2 rounded-[14px] bg-nv-1 px-3 py-2">
            <span class="t-num text-[12px] text-ink-2">点位 <b>{{ points.length }}</b> 条 · 合计 <b>{{ totalQty }}</b> 个 · 线缆 <b>{{ Math.round(cableTotal) }}</b> 米</span>
            <div class="flex flex-wrap items-center gap-1.5">
              <button
                v-for="p in PRESETS"
                :key="p.label"
                class="rounded-full bg-nv-2 px-2.5 py-1 text-[12px] text-ink-2 hover:bg-accent/12 hover:text-accent"
                @click="addPoint(p.p)"
              >
                + {{ p.label }}
              </button>
              <GlassButton size="sm" variant="secondary" @click="addPoint()"><Plus class="h-3.5 w-3.5" />自定义</GlassButton>
            </div>
          </div>

          <p v-if="!points.length" class="rounded-[14px] border border-dashed border-nv-border px-3 py-6 text-center text-[12px] text-ink-4">
            还没有点位。点上面的快捷按钮快速添加，或「自定义」逐条录入。
          </p>

          <div v-for="(p, i) in points" :key="p.id" class="rounded-[14px] bg-nv-1 p-2.5">
            <div class="mb-2 flex items-center gap-2">
              <span class="t-num text-[11px] text-ink-4">#{{ i + 1 }}</span>
              <GlassInput v-model="p.system" :options="SYSTEM_OPTIONS" size="sm" class="w-[116px]" />
              <GlassInput v-model="p.name" size="sm" placeholder="点位名称，如 1F 大堂球机" class="min-w-[120px] flex-1" />
              <button class="rounded-full p-1 text-ink-3 hover:text-accent" title="复制一行" @click="duplicatePoint(p)"><Plus class="h-3.5 w-3.5" /></button>
              <button class="rounded-full p-1 text-ink-3 hover:text-risk" title="删除" @click="removePoint(p.id)"><X class="h-3.5 w-3.5" /></button>
            </div>
            <div class="grid grid-cols-2 gap-x-2 gap-y-1.5 sm:grid-cols-6">
              <label class="block"><span class="mb-0.5 block text-[11px] text-ink-4">编号</span><GlassInput v-model="p.code" size="sm" placeholder="可选" /></label>
              <label class="block"><span class="mb-0.5 block text-[11px] text-ink-4">位置</span><GlassInput v-model="p.location" size="sm" placeholder="楼栋/楼层" /></label>
              <label class="block"><span class="mb-0.5 block text-[11px] text-ink-4">数量</span><GlassInput v-model="p.quantity" size="sm" type="number" placeholder="1" /></label>
              <label class="block"><span class="mb-0.5 block text-[11px] text-ink-4">单位</span><GlassInput v-model="p.unit" size="sm" placeholder="个" /></label>
              <label class="block"><span class="mb-0.5 block text-[11px] text-ink-4">线长(m)</span><GlassInput v-model="p.cableLength" size="sm" type="number" placeholder="米" /></label>
              <label class="block"><span class="mb-0.5 block text-[11px] text-ink-4">状态</span><GlassInput v-model="p.status" size="sm" :options="Object.entries(POINT_STATUS_LABEL).map(([value, label]) => ({ value, label }))" /></label>
              <label class="col-span-2 block sm:col-span-3"><span class="mb-0.5 block text-[11px] text-ink-4">设备型号要求</span><GlassInput v-model="p.deviceSpec" size="sm" placeholder="如 400 万枪机" /></label>
              <label class="col-span-2 block sm:col-span-3"><span class="mb-0.5 block text-[11px] text-ink-4">线缆规格</span><GlassInput v-model="p.wireSpec" size="sm" placeholder="如 超五类" /></label>
            </div>
          </div>
        </div>

        <!-- 4 材料预算 -->
        <div v-show="step === 4" class="space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2 rounded-[14px] bg-nv-1 px-3 py-2">
            <span class="t-num text-[12px] text-ink-2">材料 <b>{{ (form.materials ?? []).length }}</b> 项 · 估算 <b>{{ Math.round(bomAmount) }}</b> 元</span>
            <div class="flex items-center gap-1.5">
              <GlassInput v-model="matPick" :options="matOptions" size="sm" placeholder="从物料库添加…" class="w-[190px]" @update:model-value="addMatFromLib(String($event ?? ''))" />
              <GlassButton size="sm" variant="secondary" @click="addMatBlank()"><Plus class="h-3.5 w-3.5" />空白行</GlassButton>
            </div>
          </div>
          <p class="text-[12px] text-ink-4">这里填初步预算即可，保存后可在项目「材料预算」里用模板批量导入、导出核对。</p>

          <p v-if="!(form.materials ?? []).length" class="rounded-[14px] border border-dashed border-nv-border px-3 py-6 text-center text-[12px] text-ink-4">
            还没有材料。可以从物料库挑，也可以加空白行手写。
          </p>

          <div v-for="(m, i) in form.materials ?? []" :key="i" class="grid grid-cols-2 items-end gap-2 rounded-[14px] bg-nv-1 p-2.5 sm:grid-cols-12">
            <label class="col-span-2 block sm:col-span-4"><span class="mb-0.5 block text-[11px] text-ink-4">材料名称</span><GlassInput v-model="m.name" size="sm" placeholder="如 六类网线" /></label>
            <label class="col-span-2 block sm:col-span-2"><span class="mb-0.5 block text-[11px] text-ink-4">型号</span><GlassInput v-model="m.model" size="sm" placeholder="可选" /></label>
            <label class="col-span-2 block sm:col-span-2"><span class="mb-0.5 block text-[11px] text-ink-4">规格</span><GlassInput v-model="m.spec" size="sm" placeholder="可选" /></label>
            <label class="block"><span class="mb-0.5 block text-[11px] text-ink-4">单位</span><GlassInput v-model="m.unit" size="sm" placeholder="个" /></label>
            <label class="block"><span class="mb-0.5 block text-[11px] text-ink-4">数量</span><GlassInput v-model="m.qty" size="sm" type="number" placeholder="1" /></label>
            <label class="block"><span class="mb-0.5 block text-[11px] text-ink-4">单价</span><GlassInput v-model="m.estimatePrice" size="sm" type="number" placeholder="元" /></label>
            <div class="flex items-center justify-end gap-1 sm:col-span-1">
              <span class="t-num text-[11px] text-ink-4">{{ Math.round((m.qty || 0) * (m.estimatePrice || 0)) }}</span>
              <button class="rounded-full p-1 text-ink-3 hover:text-risk" @click="removeMat(i)"><Trash2 class="h-3.5 w-3.5" /></button>
            </div>
          </div>
        </div>

        <!-- 5 风险与结论 -->
        <div v-show="step === 5" class="grid gap-3">
          <GlassField label="风险与问题" hint="保存时可勾选同步到项目风险台账">
            <GlassInput :model-value="form.risks" type="textarea" :rows="3" placeholder="例：3F 强电井空间不足需加装桥架；甲方吊顶未完工，进场时间不确定" @update:model-value="form = { ...form, risks: String($event ?? '') }" />
          </GlassField>
          <GlassField label="勘察结论">
            <GlassInput :model-value="form.conclusions" type="textarea" :rows="3" placeholder="例：具备施工条件，建议 15 个工作日内进场，先做监控与网络" @update:model-value="form = { ...form, conclusions: String($event ?? '') }" />
          </GlassField>
          <div class="rounded-[14px] bg-nv-1 px-3 py-2.5 text-[12px] text-ink-3">
            小结：点位 <b class="text-ink-1">{{ totalQty }}</b> 个 / 材料 <b class="text-ink-1">{{ (form.materials ?? []).length }}</b> 项 / 估算 <b class="text-ink-1">{{ Math.round(bomAmount) }}</b> 元 / 照片 <b class="text-ink-1">{{ (form.photoIds ?? []).length }}</b> 张
          </div>
        </div>
      </fieldset>

      <template #footer>
        <div class="flex w-full flex-wrap items-center gap-2">
          <GlassButton variant="ghost" size="sm" @click="open = false">{{ readonly ? '关闭' : '取消' }}</GlassButton>
          <span class="flex-1" />
          <template v-if="!readonly">
            <GlassButton variant="ghost" size="sm" :disabled="step === 1" @click="step = Math.max(1, step - 1)"><ArrowLeft class="h-3.5 w-3.5" />上一步</GlassButton>
            <GlassButton v-if="step < STEPS.length" variant="secondary" size="sm" @click="step = Math.min(STEPS.length, step + 1)">下一步<ArrowRight class="h-3.5 w-3.5" /></GlassButton>
            <GlassButton variant="secondary" size="sm" :disabled="saving" @click="save('draft')">{{ saving ? '保存中…' : '保存草稿' }}</GlassButton>
            <GlassButton variant="primary" size="sm" :disabled="saving" @click="save('submitted')">保存并提交</GlassButton>
          </template>
        </div>
      </template>
    </GlassModal>

    <!-- 生成 / 重新同步确认 -->
    <GlassModal :open="planOpen" :title="planSurvey?.generated ? '重新同步施工准备' : '生成施工准备'" width="520px" @close="planOpen = false">
      <div v-if="planSurvey" class="space-y-3 text-[13px] text-ink-2">
        <p class="t-num">{{ planSurvey.date }} 的勘察：点位 {{ planSurvey.pointCount ?? 0 }} 个、材料 {{ planSurvey.materials.length }} 项</p>
        <ul class="space-y-1 rounded-[14px] bg-nv-1 px-3 py-2.5 text-[12px] text-ink-3">
          <li>· 材料 → 项目材料预算（同名同规格只更新计划量，不覆盖已到货数据）</li>
          <li>· 点位系统 → 施工安装任务（按系统分组，已存在的任务不重复建）</li>
          <li>· 施工准备任务：方案交底 / 采购报验 / 现场准备</li>
        </ul>
        <label v-if="planSurvey.risks?.trim()" class="flex items-start gap-2 rounded-[14px] bg-nv-1 px-3 py-2.5">
          <input v-model="planMakeRisk" type="checkbox" class="mt-0.5" />
          <span class="text-[12px] text-ink-2">把「{{ planSurvey.risks.slice(0, 24) }}…」写成一条风险台账（待处理）</span>
        </label>
        <div v-if="planResult" class="rounded-[14px] bg-accent/10 px-3 py-2.5 text-[12px] text-accent">
          已同步：材料 {{ planResult.bom }} 项（新增 {{ planResult.created.bom }}）、任务 {{ planResult.tasks }} 项、风险 {{ planResult.risks }} 条
        </div>
        <p class="text-[12px] text-ink-4">同步后可以到「任务」「材料预算」「风险」页签核对，改动勘察后再点一次「重新同步」即可更新。</p>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="planOpen = false">关闭</GlassButton>
        <GlassButton v-if="planResult" variant="secondary" @click="gotoPrep">去看任务</GlassButton>
        <GlassButton variant="primary" :disabled="planBusy" @click="runPlan">{{ planBusy ? '同步中…' : planSurvey?.generated ? '重新同步' : '确认生成' }}</GlassButton>
      </template>
    </GlassModal>
  </div>
</template>