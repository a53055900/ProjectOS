<script setup lang="ts">
/**
 * 运维中心 · 图纸算量
 * 把平面图当量尺用：上传图纸 → 标定比例尺 → 沿路由画折线 → 自动算长度 / 箱数 → 一键写入材料预算。
 * 这是「运维杂记」里最实用的一块，也是 ProjectOS 原来缺的「图纸 → 工程量」闭环。
 *
 * 说明：路径点存的是图纸原始像素坐标，缩放窗口不会让长度漂移；
 * 长度 = 折线像素长 × (实际米数 / 标定像素数)，箱数按损耗率和每箱米数向上取整。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import { useAppStore } from '@/stores/app'
import { useToast } from '@/composables/useToast'
import { drawingPathService, drawingService, polylineLengthPx, pxToMeters } from '@/services/opsService'
import { saveBlob, resolveUrl } from '@/database/blob'
import { compressImage } from '@/utils/imageCompress'
import { bomService } from '@/services/bomService'
import type { OpsDrawing, OpsDrawingPath, PathKind, PathPoint } from '@/models'
import { ImagePlus, Pencil, Ruler, Trash2, Undo2, Upload } from '@lucide/vue'

const app = useAppStore()
const toast = useToast()

const projectId = computed(() => app.settings.currentProjectId)

const drawings = ref<OpsDrawing[]>([])
const activeId = ref('')
const paths = ref<OpsDrawingPath[]>([])
const imageUrl = ref('')
const loading = ref(false)

const active = computed(() => drawings.value.find((d) => d.id === activeId.value))

async function loadDrawings() {
  if (!projectId.value) {
    drawings.value = []
    activeId.value = ''
    return
  }
  loading.value = true
  try {
    drawings.value = await drawingService.byProject(projectId.value)
    if (!drawings.value.some((d) => d.id === activeId.value)) activeId.value = drawings.value[0]?.id ?? ''
  } finally {
    loading.value = false
  }
  await loadPaths()
  await loadImage()
}

async function loadPaths() {
  paths.value = activeId.value ? await drawingPathService.byDrawing(activeId.value) : []
}

async function loadImage() {
  if (!active.value?.fileId) {
    imageUrl.value = ''
    return
  }
  imageUrl.value = (await resolveUrl(active.value.fileId)) ?? ''
}

onMounted(loadDrawings)

/* ------------------------------ 上传图纸 ------------------------------ */
const uploading = ref(false)
async function onUpload(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  ;(e.target as HTMLInputElement).value = ''
  if (!file) return
  if (!projectId.value) return toast.warn('请先在右上角选择项目')
  if (!file.type.startsWith('image/')) return toast.warn('目前只支持图片格式', 'PDF 请先导出成 PNG/JPG 再上传')
  uploading.value = true
  try {
    const { file: shrunk } = await compressImage(file, { maxBytes: 900 * 1024, maxSide: 3000 })
    const dims = await readSize(shrunk)
    const fileId = await saveBlob(shrunk, file.name)
    const rec = await drawingService.create({
      projectId: projectId.value,
      name: file.name.replace(/\.[^.]+$/, ''),
      fileId,
      fileName: file.name,
      width: dims.width,
      height: dims.height,
      /** 默认比例 100 px = 5 m，上传后可按图框尺寸改 */
      scalePx: 100,
      scaleM: 5,
      wastePercent: 10,
      boxMeters: 305,
      note: '',
    } as Omit<OpsDrawing, 'id' | 'createdAt' | 'updatedAt'>)
    toast.ok('图纸已上传', '下一步：标定比例尺，再画路由')
    await loadDrawings()
    activeId.value = rec.id
    await loadPaths()
    await loadImage()
  } catch (err) {
    toast.warn('上传失败', err instanceof Error ? err.message : '')
  } finally {
    uploading.value = false
  }
}

function readSize(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      resolve({ width: img.naturalWidth, height: img.naturalHeight })
      URL.revokeObjectURL(url)
    }
    img.onerror = () => {
      reject(new Error('图片解码失败'))
      URL.revokeObjectURL(url)
    }
    img.src = url
  })
}

/* ------------------------------ 比例尺 ------------------------------ */
const scaleOpen = ref(false)
const scaleForm = ref({ px: 100, m: 5 })

function openScale() {
  if (!active.value) return
  scaleForm.value = { px: active.value.scalePx || 100, m: active.value.scaleM || 5 }
  scaleOpen.value = true
}

const scaleSaving = ref(false)
async function saveScale() {
  if (!active.value || scaleSaving.value) return
  const px = Number(scaleForm.value.px)
  const m = Number(scaleForm.value.m)
  if (!(px > 0) || !(m > 0)) return toast.warn('比例尺必须大于 0')
  scaleSaving.value = true
  try {
    await drawingService.update(active.value.id, { scalePx: px, scaleM: m })
    toast.ok('比例尺已更新', `图上 ${px} px = 实际 ${m} m`)
    scaleOpen.value = false
    await loadDrawings()
  } catch (e) {
    toast.warn('比例尺保存失败', e instanceof Error ? e.message : '请稍后重试')
  } finally {
    scaleSaving.value = false
  }
}

/* 两点标定：在图上点两下，再输入这两点之间的实际米数 */
const calibMode = ref(false)
const calibPoints = ref<PathPoint[]>([])
const calibOpen = ref(false)
const calibForm = ref({ m: 0, px: 0 })

function startCalib() {
  if (!active.value) return
  calibMode.value = true
  calibPoints.value = []
  toast.info('请在图上点选两个已知距离的点', '点完两点后输入实际米数')
}

function onStageClick(e: MouseEvent) {
  if (!active.value || !stageEl.value) return
  const rect = stageEl.value.getBoundingClientRect()
  const x = Math.round(((e.clientX - rect.left) / rect.width) * active.value.width)
  const y = Math.round(((e.clientY - rect.top) / rect.height) * active.value.height)

  if (calibMode.value) {
    calibPoints.value = [...calibPoints.value, { x, y }].slice(0, 2)
    if (calibPoints.value.length === 2) {
      const [a, b] = calibPoints.value as [PathPoint, PathPoint]
      calibForm.value = { px: Math.round(Math.hypot(b.x - a.x, b.y - a.y)), m: 5 }
      calibOpen.value = true
      calibMode.value = false
    }
    return
  }
  if (mode.value !== 'draw') return
  draft.value = [...draft.value, { x, y }]
}

async function applyCalib() {
  if (!active.value) return
  const px = Number(calibForm.value.px)
  const m = Number(calibForm.value.m)
  if (!(px > 0) || !(m > 0)) return toast.warn('请填写有效距离')
  await drawingService.update(active.value.id, { scalePx: px, scaleM: m })
  toast.ok('已按两点标定比例尺', `${px} px = ${m} m`)
  calibOpen.value = false
  calibPoints.value = []
  await loadDrawings()
}

/* ------------------------------ 画线 ------------------------------ */
const mode = ref<'idle' | 'draw'>('idle')
const kind = ref<PathKind>('网线')
const draft = ref<PathPoint[]>([])
const stageEl = ref<HTMLElement | null>(null)

const KIND_META: Array<{ value: PathKind; label: string; color: string }> = [
  { value: '网线', label: '网线', color: '#0A84FF' },
  { value: '光纤', label: '光纤', color: '#40C8E0' },
  { value: '桥架', label: '桥架', color: '#FF9F0A' },
  { value: '其他', label: '其他', color: '#BF5AF2' },
]
function colorOf(k: string) {
  return KIND_META.find((m) => m.value === k)?.color ?? '#8E8E93'
}

function startDraw() {
  mode.value = 'draw'
  draft.value = []
}
function undoPoint() {
  draft.value = draft.value.slice(0, -1)
}
function cancelDraw() {
  draft.value = []
  mode.value = 'idle'
}

const draftPx = computed(() => polylineLengthPx(draft.value))
const draftM = computed(() => (active.value ? pxToMeters(draftPx.value, active.value) : 0))

async function finishPath() {
  if (!active.value) return
  if (draft.value.length < 2) return toast.warn('至少点两个点才能成线')
  const lengthPx = polylineLengthPx(draft.value)
  const lengthM = pxToMeters(lengthPx, active.value)
  await drawingPathService.create({
    drawingId: active.value.id,
    kind: kind.value,
    name: `${kind.value}-${paths.value.filter((p) => p.kind === kind.value).length + 1}`,
    points: [...draft.value],
    color: colorOf(kind.value),
    lengthPx,
    lengthM,
  } as Omit<OpsDrawingPath, 'id' | 'createdAt' | 'updatedAt'>)
  toast.ok('已记录一段路由', `${lengthM.toFixed(2)} m`)
  draft.value = []
  await loadPaths()
}

async function removePath(p: OpsDrawingPath) {
  if (!confirm(`删除路由「${p.name}」（${p.lengthM.toFixed(2)} m）？`)) return
  await drawingPathService.remove(p.id)
  await loadPaths()
}

async function removeDrawing() {
  if (!active.value) return
  if (!confirm(`删除图纸「${active.value.name}」及其全部路由记录？`)) return
  await drawingService.removeWithPaths(active.value.id)
  toast.ok('已删除图纸')
  activeId.value = ''
  await loadDrawings()
}

async function switchDrawing(id: string) {
  activeId.value = id
  mode.value = 'idle'
  draft.value = []
  await loadPaths()
  await loadImage()
}

/* ------------------------------ 汇总与写入 BOM ------------------------------ */
const summary = computed(() => (active.value ? drawingPathService.summary(paths.value, active.value) : []))

const totalMeters = computed(() => summary.value.reduce((a, s) => a + s.meters, 0))
const totalWithWaste = computed(() => summary.value.reduce((a, s) => a + s.withWaste, 0))

const BOM_MAP: Record<string, { name: string; unit: '箱' | '米' }> = {
  网线: { name: '六类网线（图纸算量）', unit: '箱' },
  光纤: { name: '光缆（图纸算量）', unit: '箱' },
  桥架: { name: '桥架 / 线槽（图纸算量）', unit: '米' },
  其他: { name: '线材（图纸算量）', unit: '米' },
}

const pushing = ref(false)
async function pushToBom() {
  if (!active.value || !summary.value.length) return toast.warn('先画几段路由再写入')
  const rows = summary.value.filter((s) => s.meters > 0)
  if (!rows.length) return toast.warn('没有可写入的工程量')
  const desc = rows.map((r) => `${BOM_MAP[r.kind]?.name ?? r.kind}：${r.boxes ? `${r.boxes} 箱` : `${r.withWaste} m`}`).join('\n')
  if (!confirm(`将以下工程量写入项目材料预算？\n\n${desc}\n\n同名的“图纸算量”条目会新增一条，不会改动你手工录的清单。`)) return
  pushing.value = true
  try {
    for (const r of rows) {
      const map = BOM_MAP[r.kind] ?? BOM_MAP['其他']!
      await bomService.create({
        projectId: active.value.projectId,
        kind: 'material',
        name: map.name,
        unit: map.unit,
        planQty: map.unit === '箱' ? r.boxes : Math.ceil(r.withWaste),
        planPrice: 0,
        arrivedQty: 0,
        installedQty: 0,
        debuggedQty: 0,
        acceptedQty: 0,
        critical: false,
        remark: `图纸「${active.value.name}」算量 · 含 ${active.value.wastePercent}% 损耗`,
      } as never)
    }
    toast.ok('已写入材料预算', '去项目 → 材料预算核对单价即可')
  } catch (e) {
    toast.warn('写入失败', e instanceof Error ? e.message : '')
  } finally {
    pushing.value = false
  }
}

/* ------------------------------ 键盘撤销 ------------------------------ */
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    if (calibMode.value) {
      calibMode.value = false
      calibPoints.value = []
    } else if (mode.value === 'draw') cancelDraw()
  }
  if ((e.key === 'z' || e.key === 'Z') && (e.metaKey || e.ctrlKey) && mode.value === 'draw') {
    e.preventDefault()
    undoPoint()
  }
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div class="page-surface anim-in">
    <PageHeader title="图纸算量" subtitle="在平面图上画路由，长度和箱数自动算，结果直接进材料预算">
      <template #actions>
        <label class="focus-ring inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-white/8 px-3 py-1.5 text-[12.5px] text-ink-2 hover:bg-white/12">
          <Upload class="h-3.5 w-3.5" />{{ uploading ? '上传中…' : '上传图纸' }}
          <input type="file" accept="image/*" class="hidden" :disabled="uploading" @change="onUpload" />
        </label>
      </template>
    </PageHeader>

    <GlassEmpty
      v-if="!projectId"
      text="请先在右上角选择项目"
      hint="图纸算量按项目归档，选定项目后才能上传图纸"
    />
    <GlassEmpty
      v-else-if="!loading && !drawings.length"
      text="这个项目还没有图纸"
      hint="点右上角「上传图纸」导入平面图（JPG / PNG），再标定比例尺"
    />

    <div v-else class="grid gap-3 lg:grid-cols-[1fr_320px]">
      <div class="min-w-0 space-y-3">
        <GlassCard padding="sm">
          <div class="flex flex-wrap items-center gap-2">
            <GlassInput
              :model-value="activeId"
              :options="drawings.map((d) => ({ value: d.id, label: d.name }))"
              size="sm"
              class="min-w-[160px] flex-1"
              @update:model-value="(v) => switchDrawing(String(v))"
            />
            <GlassButton size="xs" variant="secondary" @click="openScale"><Ruler class="h-3.5 w-3.5" />比例尺</GlassButton>
            <GlassButton size="xs" variant="ghost" @click="startCalib">两点标定</GlassButton>
            <GlassButton size="xs" variant="ghost" @click="removeDrawing"><Trash2 class="h-3.5 w-3.5" />删图纸</GlassButton>
          </div>
          <div class="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-ink-4">
            <GlassBadge v-if="active" :label="`图上 ${active.scalePx}px = ${active.scaleM}m`" tone="accent" size="xs" />
            <GlassBadge v-if="active" :label="`损耗 ${active.wastePercent}% · ${active.boxMeters}m/箱`" tone="violet" size="xs" />
            <span v-if="active" class="t-num">{{ active.width }} × {{ active.height }} px</span>
            <span v-if="calibMode" class="text-accent">标定模式：点选两个已知点（Esc 取消）</span>
          </div>
        </GlassCard>

        <GlassCard padding="sm">
          <div class="mb-2 flex flex-wrap items-center gap-2">
            <GlassSegmented v-model="kind" :options="KIND_META.map((k) => ({ value: k.value, label: k.label }))" size="sm" />
            <GlassButton v-if="mode !== 'draw'" size="xs" variant="primary" @click="startDraw"><Pencil class="h-3.5 w-3.5" />画路由</GlassButton>
            <template v-else>
              <GlassBadge :label="`已点 ${draft.length} 点 · ${draftM.toFixed(2)} m`" tone="accent" size="xs" />
              <GlassButton size="xs" variant="ghost" :disabled="!draft.length" @click="undoPoint"><Undo2 class="h-3.5 w-3.5" />撤一点</GlassButton>
              <GlassButton size="xs" variant="primary" :disabled="draft.length < 2" @click="finishPath">完成这条</GlassButton>
              <GlassButton size="xs" variant="ghost" @click="cancelDraw">取消</GlassButton>
            </template>
            <span v-if="mode === 'draw'" class="text-[11.5px] text-ink-4">单击加点 · Ctrl/⌘+Z 撤点 · Esc 取消</span>
          </div>

          <div
            ref="stageEl"
            class="relative w-full overflow-hidden rounded-xl border border-hairline bg-black/20"
            :class="mode === 'draw' || calibMode ? 'cursor-crosshair' : ''"
            @click="onStageClick"
          >
            <img v-if="imageUrl" :src="imageUrl" alt="图纸" class="block w-full select-none" draggable="false" />
            <div v-else class="grid h-[320px] place-items-center text-[12.5px] text-ink-4">图纸加载中…</div>

            <svg
              v-if="active && imageUrl"
              class="pointer-events-none absolute inset-0 h-full w-full"
              :viewBox="`0 0 ${active.width} ${active.height}`"
              preserveAspectRatio="none"
            >
              <polyline
                v-for="p in paths"
                :key="p.id"
                :points="p.points.map((pt) => `${pt.x},${pt.y}`).join(' ')"
                fill="none"
                :stroke="p.color"
                stroke-width="2.5"
                stroke-linejoin="round"
                stroke-linecap="round"
                vector-effect="non-scaling-stroke"
                opacity="0.9"
              />
              <polyline
                v-if="draft.length > 1"
                :points="draft.map((pt) => `${pt.x},${pt.y}`).join(' ')"
                fill="none"
                :stroke="colorOf(kind)"
                stroke-width="2.5"
                stroke-dasharray="6 4"
                vector-effect="non-scaling-stroke"
              />
              <circle v-for="(pt, i) in draft" :key="i" :cx="pt.x" :cy="pt.y" r="3" :fill="colorOf(kind)" vector-effect="non-scaling-stroke" />
              <circle v-for="(pt, i) in calibPoints" :key="`c${i}`" :cx="pt.x" :cy="pt.y" r="5" fill="#FFD60A" />
            </svg>
          </div>
          <p class="mt-2 text-[11.5px] leading-relaxed text-ink-4">
            长度按图纸像素与比例尺换算，斜线自动按直线距离累计；绕过障碍请多点几下，别拉一条长斜线糊过去。
          </p>
        </GlassCard>
      </div>

      <aside class="space-y-3">
        <GlassCard padding="sm">
          <div class="mb-2 flex items-center justify-between">
            <h3 class="text-[13px] font-medium text-ink-1">路由清单</h3>
            <span class="t-num text-[12px] text-ink-4">{{ paths.length }} 段</span>
          </div>
          <GlassEmpty v-if="!paths.length" compact text="还没画路由" hint="点「画路由」在图上点选" />
          <div v-else class="max-h-[300px] space-y-1.5 overflow-auto pr-1">
            <div v-for="p in paths" :key="p.id" class="flex items-center justify-between gap-2 rounded-xl border border-hairline px-2 py-1.5">
              <div class="min-w-0">
                <div class="flex items-center gap-1.5">
                  <span class="h-2 w-2 rounded-full" :style="{ background: p.color }" />
                  <span class="truncate text-[12.5px] text-ink-1">{{ p.name }}</span>
                </div>
                <span class="t-num text-[11.5px] text-ink-4">{{ p.lengthM.toFixed(2) }} m · {{ p.lengthPx.toFixed(0) }} px</span>
              </div>
              <button type="button" class="focus-ring grid h-7 w-7 place-items-center rounded-full text-ink-4 hover:bg-risk/12 hover:text-risk" title="删除" @click="removePath(p)">
                <Trash2 class="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </GlassCard>

        <GlassCard padding="sm">
          <h3 class="mb-2 text-[13px] font-medium text-ink-1">算量汇总</h3>
          <GlassEmpty v-if="!summary.length" compact text="暂无工程量" />
          <div v-else class="space-y-2">
            <div v-for="s in summary" :key="s.kind" class="rounded-xl border border-hairline p-2">
              <div class="flex items-center justify-between text-[12.5px]">
                <span class="text-ink-1">{{ s.kind }}</span>
                <span class="t-num text-ink-2">{{ s.count }} 段</span>
              </div>
              <div class="mt-1 flex items-center justify-between text-[12px] text-ink-3">
                <span class="t-num">净长 {{ s.meters.toFixed(2) }} m</span>
                <span class="t-num">含损耗 {{ s.withWaste.toFixed(2) }} m</span>
              </div>
              <div v-if="s.boxes" class="mt-0.5 text-[12px] text-accent">需 {{ s.boxes }} 箱（{{ active?.boxMeters }} m/箱）</div>
            </div>
            <div class="hairline-t pt-2 text-[12.5px]">
              <div class="flex items-center justify-between"><span class="text-ink-3">总净长</span><span class="t-num text-ink-1">{{ totalMeters.toFixed(2) }} m</span></div>
              <div class="flex items-center justify-between"><span class="text-ink-3">含损耗</span><span class="t-num text-ink-1">{{ totalWithWaste.toFixed(2) }} m</span></div>
            </div>
            <GlassButton size="sm" variant="primary" class="w-full" :disabled="pushing" @click="pushToBom">
              <ImagePlus class="h-3.5 w-3.5" />写入材料预算
            </GlassButton>
          </div>
        </GlassCard>

        <GlassCard padding="sm">
          <h3 class="mb-1.5 text-[13px] font-medium text-ink-1">比例尺怎么定</h3>
          <ul class="space-y-1 text-[12px] leading-relaxed text-ink-4">
            <li>· 图纸上有尺寸标注：量一下标注线占多少像素，填「px = m」。</li>
            <li>· 没有标注：在现场量一段已知距离（如 6 m 开间），用「两点标定」点两下即可。</li>
            <li>· A1 图幅 1:100 时，图纸上 1 cm ≈ 实际 1 m，换算成像素按导出分辨率算。</li>
            <li>· 标定后所有已画路由的长度会跟着重算。</li>
          </ul>
        </GlassCard>
      </aside>
    </div>

    <GlassSheet :open="scaleOpen" title="设置比例尺" subtitle="图上多少像素等于实际多少米" @close="scaleOpen = false">
      <div class="grid gap-3 sm:grid-cols-2">
        <GlassInput v-model="scaleForm.px" type="number" label="图上像素" suffix="px" />
        <GlassInput v-model="scaleForm.m" type="number" label="实际长度" suffix="m" />
      </div>
      <p class="mt-2 text-[12px] text-ink-4">例：图上一段走廊 600 px，现场实测 30 m，就填 600 px = 30 m。</p>
      <template #footer>
        <GlassButton variant="ghost" @click="scaleOpen = false">取消</GlassButton>
        <GlassButton variant="primary" :disabled="scaleSaving" @click="saveScale">{{ scaleSaving ? '保存中…' : '保存' }}</GlassButton>
      </template>
    </GlassSheet>

    <GlassSheet :open="calibOpen" title="两点标定" subtitle="刚才点选的两点距离" @close="calibOpen = false">
      <div class="grid gap-3 sm:grid-cols-2">
        <GlassInput v-model="calibForm.px" type="number" label="图上像素距离" suffix="px" disabled />
        <GlassInput v-model="calibForm.m" type="number" label="实际长度" suffix="m" />
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="calibOpen = false">取消</GlassButton>
        <GlassButton variant="primary" @click="applyCalib">应用</GlassButton>
      </template>
    </GlassSheet>
  </div>
</template>