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
import { drawingPathService, drawingService, drawingSymbolService, polylineLengthPx, pxToMeters } from '@/services/opsService'
import { saveBlob, resolveUrl } from '@/database/blob'
import { compressImage } from '@/utils/imageCompress'
import { bomService } from '@/services/bomService'
import type { OpsDrawing, OpsDrawingPath, OpsDrawingSymbol, PathKind, PathPoint } from '@/models'
import { SYMBOL_GROUPS, SYMBOL_LIB, symbolDef, systemColor } from '@/constants/opsSymbols'
import { ImagePlus, MapPin, Pencil, RotateCw, Ruler, Trash2, Undo2, Upload } from '@lucide/vue'

const app = useAppStore()
const toast = useToast()

const projectId = computed(() => app.settings.currentProjectId)

const drawings = ref<OpsDrawing[]>([])
const activeId = ref('')
const paths = ref<OpsDrawingPath[]>([])
const symbols = ref<OpsDrawingSymbol[]>([])
const selectedSymbolId = ref('')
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
  symbols.value = activeId.value ? await drawingSymbolService.byDrawing(activeId.value) : []
  selectedSymbolId.value = ''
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
  if (mode.value === 'place') {
    void addSymbol(x, y)
    return
  }
  selectedSymbolId.value = ''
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
const mode = ref<'idle' | 'draw' | 'place'>('idle')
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

/* ------------------------------ 点位（图例符号） ------------------------------ */
const placeCode = ref(SYMBOL_LIB[0]!.code)

const currentDef = computed(() => symbolDef(placeCode.value))
const symbolSummary = computed(() => drawingSymbolService.summary(symbols.value))
const symbolTotal = computed(() => symbols.value.length)
/** 图上圆点半径：按图纸宽度自适应，小图不至于糊成一片，大图也不至于看不见 */
const symbolR = computed(() => {
  const w = active.value?.width ?? 1200
  return Math.min(42, Math.max(14, Math.round(w / 55)))
})
const symbolFont = computed(() => Math.round(symbolR.value * 0.95))
/** 编号标签底衬宽度：中英文混排按字符数估，够用即可 */
function labelW(name: string) {
  return Math.max(symbolFont.value * 2.2, name.length * symbolFont.value * 0.92 + symbolFont.value * 0.8)
}

function startPlace(code?: string) {
  if (!active.value) return toast.warn('请先上传或选择图纸')
  if (code) placeCode.value = code
  mode.value = 'place'
  draft.value = []
  toast.info(`点击图面放置「${currentDef.value?.name ?? '点位'}」`, '放完按 Esc 退出；点已放置的符号可删除或旋转')
}

async function addSymbol(x: number, y: number) {
  if (!active.value) return
  const def = currentDef.value
  if (!def) return
  const idx = drawingSymbolService.nextIndex(symbols.value, def.code)
  const rec = await drawingSymbolService.create({
    drawingId: active.value.id,
    system: def.system,
    code: def.code,
    name: `${def.name}-${idx}`,
    x,
    y,
    rotation: 0,
  } as Omit<OpsDrawingSymbol, 'id' | 'createdAt' | 'updatedAt'>)
  symbols.value = [...symbols.value, rec]
}

const selected = computed(() => symbols.value.find((x) => x.id === selectedSymbolId.value) ?? null)

function selectSymbol(s: OpsDrawingSymbol) {
  selectedSymbolId.value = selectedSymbolId.value === s.id ? '' : s.id
}

async function removeSymbol(s: OpsDrawingSymbol) {
  if (!confirm(`删除点位「${s.name}」？`)) return
  await drawingSymbolService.remove(s.id)
  symbols.value = symbols.value.filter((x) => x.id !== s.id)
  if (selectedSymbolId.value === s.id) selectedSymbolId.value = ''
}

async function rotateSymbol(s: OpsDrawingSymbol) {
  const rotation = ((s.rotation ?? 0) + 90) % 360
  await drawingSymbolService.update(s.id, { rotation })
  symbols.value = symbols.value.map((x) => (x.id === s.id ? { ...x, rotation } : x))
}

async function renameSymbol(s: OpsDrawingSymbol) {
  const next = prompt('点位编号 / 名称', s.name)
  if (!next || next.trim() === s.name) return
  const name = next.trim().slice(0, 24)
  await drawingSymbolService.update(s.id, { name })
  symbols.value = symbols.value.map((x) => (x.id === s.id ? { ...x, name } : x))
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
  selectedSymbolId.value = ''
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
  if (!active.value) return
  const rows = summary.value.filter((s) => s.meters > 0)
  const devices = symbolSummary.value.filter((d) => d.count > 0)
  if (!rows.length && !devices.length) return toast.warn('先画路由或贴点位再写入')
  const desc = [
    ...rows.map((r) => `${BOM_MAP[r.kind]?.name ?? r.kind}：${r.boxes ? `${r.boxes} 箱` : `${r.withWaste} m`}`),
    ...devices.map((d) => `${d.bomName}：${d.count} ${d.unit}`),
  ].join('\n')
  if (!confirm(`将以下工程量写入项目材料预算？\n\n${desc}\n\n同一张图纸重复写入会更新原条目数量，不会重复新增，也不动你手工录的清单。`)) return
  pushing.value = true
  try {
    const projectId = active.value.projectId
    const drawingName = active.value.name
    const existing = await bomService.byProject(projectId)
    /** 同图同名的条目视为同一条，重复写入只更新数量，避免预算里堆一串重复行 */
    const upsert = async (name: string, unit: string, qty: number, remark: string) => {
      const hit = existing.find((b) => b.name === name && (b.remark ?? '') === remark)
      if (hit) {
        if (Number(hit.planQty) !== qty) await bomService.update(hit.id, { planQty: qty })
        return false
      }
      await bomService.create({
        projectId,
        kind: 'material',
        name,
        unit,
        planQty: qty,
        planPrice: 0,
        arrivedQty: 0,
        installedQty: 0,
        debuggedQty: 0,
        acceptedQty: 0,
        critical: false,
        remark,
      } as never)
      return true
    }
    for (const r of rows) {
      const map = BOM_MAP[r.kind] ?? BOM_MAP['其他']!
      await upsert(map.name, map.unit, map.unit === '箱' ? r.boxes : Math.ceil(r.withWaste), `图纸「${drawingName}」算量 · 含 ${active.value.wastePercent}% 损耗`)
    }
    for (const d of devices) {
      await upsert(d.bomName, d.unit, d.count, `图纸「${drawingName}」点位统计 · ${d.system}`)
    }
    toast.ok('已写入材料预算', `线缆 ${rows.length} 项 · 设备 ${devices.length} 项，去核对单价`)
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
    else if (mode.value === 'place') mode.value = 'idle'
    selectedSymbolId.value = ''
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && selectedSymbolId.value) {
    const hit = symbols.value.find((x) => x.id === selectedSymbolId.value)
    if (hit) {
      e.preventDefault()
      void removeSymbol(hit)
    }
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
    <PageHeader title="图纸算量" subtitle="在平面图上画路由算长度、贴点位算设备数量，结果一起进材料预算">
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
          <div class="mb-2 flex flex-wrap items-center justify-between gap-1">
            <h3 class="text-[13px] font-medium text-ink-1">点位符号库</h3>
            <span class="text-[11.5px] text-ink-4">选一个符号 → 点图面放置；图上点符号可选中</span>
          </div>
          <div class="space-y-1.5">
            <div v-for="g in SYMBOL_GROUPS" :key="g.system" class="flex flex-wrap items-center gap-1.5">
              <span class="w-[52px] shrink-0 text-[11.5px]" :style="{ color: systemColor(g.system) }">{{ g.system }}</span>
              <button
                v-for="d in g.items"
                :key="d.code"
                type="button"
                class="focus-ring flex items-center gap-1 rounded-full border px-2.5 py-1 text-[12px] transition-colors"
                :class="placeCode === d.code && mode === 'place' ? 'border-accent/60 bg-accent/12 text-ink-1' : 'border-hairline text-ink-2 hover:bg-white/8'"
                @click="startPlace(d.code)"
              >
                <span class="grid h-4 w-4 shrink-0 place-items-center rounded-full text-[9px] font-semibold text-white" :style="{ background: systemColor(d.system) }">{{ d.short }}</span>
                {{ d.name }}
                <span v-if="symbols.filter((x) => x.code === d.code).length" class="t-num text-[11px] text-accent">{{ symbols.filter((x) => x.code === d.code).length }}</span>
              </button>
            </div>
          </div>
        </GlassCard>
        <GlassCard padding="sm">
          <div class="mb-2 flex flex-wrap items-center gap-2">
            <GlassSegmented v-if="mode !== 'place'" v-model="kind" :options="KIND_META.map((k) => ({ value: k.value, label: k.label }))" size="sm" />
            <GlassButton v-if="mode !== 'draw'" size="xs" variant="primary" @click="startDraw"><Pencil class="h-3.5 w-3.5" />画路由</GlassButton>
            <GlassButton v-if="mode !== 'place'" size="xs" variant="secondary" @click="startPlace()"><MapPin class="h-3.5 w-3.5" />标点位</GlassButton>
            <template v-if="mode === 'place'">
              <GlassBadge :label="`正在放置：${currentDef?.name ?? '点位'}`" tone="violet" size="xs" />
              <GlassButton size="xs" variant="ghost" @click="mode = 'idle'">退出放置</GlassButton>
            </template>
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
            :class="mode === 'draw' || mode === 'place' || calibMode ? 'cursor-crosshair' : ''"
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
              <!-- 设备点位：圆点 + 两字标记（随旋转），编号标签始终水平并带底衬，压在图上也能看清 -->
              <g
                v-for="s2 in symbols"
                :key="s2.id"
                class="pointer-events-auto cursor-pointer"
                :transform="`translate(${s2.x} ${s2.y})`"
                @click.stop="selectSymbol(s2)"
              >
                <title>{{ s2.name }} · {{ symbolDef(s2.code)?.name }}</title>
                <g :transform="`rotate(${s2.rotation ?? 0})`">
                  <circle
                    :r="symbolR"
                    :fill="systemColor(s2.system)"
                    :fill-opacity="selectedSymbolId === s2.id ? 0.95 : 0.8"
                    :stroke="selectedSymbolId === s2.id ? '#FFD60A' : '#FFFFFF'"
                    :stroke-width="selectedSymbolId === s2.id ? Math.max(3, symbolR / 5) : Math.max(1.5, symbolR / 9)"
                  />
                  <text
                    :y="symbolFont * 0.35"
                    text-anchor="middle"
                    fill="#FFFFFF"
                    :font-size="symbolFont"
                    font-weight="600"
                    style="pointer-events: none; user-select: none"
                  >
                    {{ symbolDef(s2.code)?.short ?? '·' }}
                  </text>
                </g>
                <rect
                  :x="-labelW(s2.name) / 2"
                  :y="symbolR + symbolFont * 0.2"
                  :width="labelW(s2.name)"
                  :height="symbolFont * 1.55"
                  :rx="symbolFont * 0.5"
                  fill="rgba(15,17,22,.62)"
                  style="pointer-events: none"
                />
                <text
                  :y="symbolR + symbolFont * 1.32"
                  text-anchor="middle"
                  fill="#FFFFFF"
                  :font-size="symbolFont * 0.92"
                  font-weight="500"
                  style="pointer-events: none; user-select: none"
                >
                  {{ s2.name }}
                </text>
              </g>
            </svg>
          </div>

          <!-- 选中某个点位后，就地给操作，手机端不用滚到右边清单 -->
          <div v-if="selected" class="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-accent/40 bg-accent/8 px-2.5 py-1.5">
            <span class="grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10px] font-semibold text-white" :style="{ background: systemColor(selected.system) }">{{ symbolDef(selected.code)?.short ?? '·' }}</span>
            <span class="text-[12.5px] font-medium text-ink-1">{{ selected.name }}</span>
            <span class="text-[11.5px] text-ink-4">{{ symbolDef(selected.code)?.name }} · {{ selected.system }}</span>
            <span class="flex-1" />
            <GlassButton size="xs" variant="ghost" @click="rotateSymbol(selected)"><RotateCw class="h-3.5 w-3.5" />转 90°</GlassButton>
            <GlassButton size="xs" variant="ghost" @click="renameSymbol(selected)">重命名</GlassButton>
            <GlassButton size="xs" variant="ghost" @click="removeSymbol(selected)"><Trash2 class="h-3.5 w-3.5" />删除</GlassButton>
            <GlassButton size="xs" variant="ghost" @click="selectedSymbolId = ''">取消选中</GlassButton>
          </div>
          <p class="mt-2 text-[11.5px] leading-relaxed text-ink-4">
            长度按图纸像素与比例尺换算，斜线自动按直线距离累计；绕过障碍请多点几下，别拉一条长斜线糊过去。
            点位按符号类型统计数量，写预算时按「台 / 个 / 只」出量，不用再手点。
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
              <button type="button" class="focus-ring grid h-6 w-6 place-items-center rounded-md text-ink-4 hover:bg-risk/12 hover:text-risk" title="删除" @click="removePath(p)">
                <Trash2 class="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </GlassCard>


        <GlassCard padding="sm">
          <div class="mb-2 flex items-center justify-between">
            <h3 class="text-[13px] font-medium text-ink-1">点位清单</h3>
            <span class="t-num text-[12px] text-ink-4">{{ symbolTotal }} 个</span>
          </div>
          <GlassEmpty v-if="!symbols.length" compact text="还没贴点位" hint="在上面选一个符号，再点图纸上的位置" />
          <div v-else class="max-h-[240px] space-y-1.5 overflow-auto pr-1">
            <div
              v-for="s2 in symbols"
              :key="s2.id"
              class="flex cursor-pointer items-center justify-between gap-2 rounded-[10px] border px-2 py-1"
              :class="selectedSymbolId === s2.id ? 'border-accent/50 bg-accent/8' : 'border-hairline'"
              @click="selectSymbol(s2)"
              @dblclick="renameSymbol(s2)"
            >
              <div class="flex min-w-0 items-center gap-1.5">
                <span class="grid h-4 w-4 shrink-0 place-items-center rounded-full text-[9px] font-semibold text-white" :style="{ background: systemColor(s2.system) }">{{ symbolDef(s2.code)?.short ?? '·' }}</span>
                <span class="truncate text-[12.5px] text-ink-1" :title="s2.name">{{ s2.name }}</span>
              </div>
              <div class="flex shrink-0 items-center gap-0.5">
                <button type="button" class="focus-ring grid h-6 w-6 place-items-center rounded-md text-ink-4 hover:bg-white/10 hover:text-ink-1" title="旋转 90°" @click.stop="rotateSymbol(s2)">
                  <RotateCw class="h-3.5 w-3.5" />
                </button>
                <button type="button" class="focus-ring grid h-6 w-6 place-items-center rounded-md text-ink-4 hover:bg-risk/12 hover:text-risk" title="删除" @click.stop="removeSymbol(s2)">
                  <Trash2 class="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </GlassCard>
        <GlassCard padding="sm">
          <h3 class="mb-2 text-[13px] font-medium text-ink-1">算量汇总</h3>
          <GlassEmpty v-if="!summary.length && !symbolSummary.length" compact text="暂无工程量" hint="画路由算线缆，贴点位算设备" />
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
            <div v-if="summary.length" class="hairline-t pt-2 text-[12.5px]">
              <div class="flex items-center justify-between"><span class="text-ink-3">总净长</span><span class="t-num text-ink-1">{{ totalMeters.toFixed(2) }} m</span></div>
              <div class="flex items-center justify-between"><span class="text-ink-3">含损耗</span><span class="t-num text-ink-1">{{ totalWithWaste.toFixed(2) }} m</span></div>
            </div>
            <div v-if="symbolSummary.length" class="hairline-t space-y-1 pt-2 text-[12.5px]">
              <div class="flex items-center justify-between">
                <span class="text-ink-3">设备合计</span>
                <span class="t-num text-ink-1">{{ symbolTotal }} 台/个</span>
              </div>
              <div v-for="row in symbolSummary" :key="row.code" class="flex items-center justify-between text-[12px]">
                <span class="truncate text-ink-3">{{ row.name }}</span>
                <span class="t-num text-ink-2">{{ row.count }} {{ row.unit }}</span>
              </div>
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