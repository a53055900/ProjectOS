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
import { useMediaQuery } from '@/composables/useResponsive'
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
import { confirmAction } from '@/composables/useConfirm'
import { drawingPathService, drawingService, drawingSymbolService, polylineLengthPx, pxToMeters } from '@/services/opsService'
import { saveBlob, resolveUrl } from '@/database/blob'
import { compressImage } from '@/utils/imageCompress'
import { detectKind, openPdf, parseDxf, renderPdfPage, type DxfDrawing, type PdfDoc } from '@/utils/drawingParsers'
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
const previewLoading = ref(false)
/** 当前页的画布坐标尺寸：图片/PDF 是渲染像素，DXF 是图纸单位 */
const canvasW = ref(0)
const canvasH = ref(0)
/** PDF 当前页 */
const page = ref(1)
/** 运行时缓存：同一份 PDF 只解析一次，切页不再读盘 */
const pdfCache = new Map<string, PdfDoc>()
/** DXF 解析结果（线 + 文字 + 图层） */
const dxf = ref<DxfDrawing | null>(null)
const hiddenLayers = ref<string[]>([])
const layerOpen = ref(false)
const unitOpen = ref(false)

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
  await loadPreview()
}

async function loadPaths() {
  paths.value = activeId.value ? await drawingPathService.byDrawing(activeId.value) : []
  symbols.value = activeId.value ? await drawingSymbolService.byDrawing(activeId.value) : []
  selectedSymbolId.value = ''
}

const isCad = computed(() => active.value?.fileKind === 'dxf')
/** 窄屏（手机）下符号库默认收起，画布直接跟在图纸选择下面 */
const isNarrow = useMediaQuery('(max-width: 1023px)')
const symOpen = ref(false)

const pageCount = computed(() => Math.max(1, active.value?.pageCount ?? 1))
/** 当前页上的路由与点位：多页 PDF 各算各的，汇总不分页 */
const pagePaths = computed(() => paths.value.filter((p) => (p.page ?? 1) === page.value))
const pageSymbols = computed(() => symbols.value.filter((s2) => (s2.page ?? 1) === page.value))
/** CAD 图宽高比，用来把画布收进一屏，避免超高图要滚很久 */
const cadAspect = computed(() => (canvasW.value && canvasH.value ? (canvasW.value / canvasH.value).toFixed(4) : ''))

/** 同名图纸（plan.pdf / plan.dxf）在下拉里要能分清，追加格式与页数 */
function drawingOptionLabel(d: OpsDrawing) {
  const kind = d.fileKind === 'pdf' ? `PDF${(d.pageCount ?? 1) > 1 ? ` ${d.pageCount}页` : ''}` : d.fileKind === 'dxf' ? 'CAD' : '图片'
  return `${d.name} · ${kind}`
}

const kindLabel = computed(() => {
  const k = active.value?.fileKind ?? 'image'
  return k === 'pdf' ? 'PDF' : k === 'dxf' ? 'CAD · DXF' : '图片'
})
const visibleShapes = computed(() => (dxf.value?.shapes ?? []).filter((sh) => !hiddenLayers.value.includes(sh.layer)))
const visibleTexts = computed(() => (dxf.value?.texts ?? []).filter((tx) => !hiddenLayers.value.includes(tx.layer)))

async function fileBytes(fileId: string): Promise<ArrayBuffer> {
  const url = await resolveUrl(fileId)
  if (!url) throw new Error('文件读取失败，请重新上传')
  const res = await fetch(url)
  if (!res.ok) throw new Error(`文件读取失败（${res.status}）`)
  return res.arrayBuffer()
}

async function loadPreview() {
  const d = active.value
  imageUrl.value = ''
  dxf.value = null
  canvasW.value = 0
  canvasH.value = 0
  if (!d?.fileId) return
  previewLoading.value = true
  try {
    const kind = d.fileKind ?? 'image'
    if (kind === 'image') {
      imageUrl.value = (await resolveUrl(d.fileId)) ?? ''
      canvasW.value = d.width
      canvasH.value = d.height
    } else if (kind === 'pdf') {
      let doc = pdfCache.get(d.id)
      if (!doc) {
        doc = await openPdf(await fileBytes(d.fileId))
        pdfCache.set(d.id, doc)
      }
      page.value = Math.min(Math.max(1, page.value), doc.numPages)
      const img = await renderPdfPage(doc, page.value)
      imageUrl.value = img.dataUrl
      canvasW.value = img.width
      canvasH.value = img.height
    } else {
      const parsed = await parseDxf(new TextDecoder('utf-8').decode(await fileBytes(d.fileId)))
      dxf.value = parsed
      canvasW.value = d.width || parsed.width
      canvasH.value = d.height || parsed.height
      hiddenLayers.value = []
    }
  } catch (e) {
    toast.warn('图纸打开失败', e instanceof Error ? e.message : '文件可能已损坏')
  } finally {
    previewLoading.value = false
  }
}

async function switchPage(p: number) {
  if (!active.value || p === page.value) return
  page.value = p
  selectedSymbolId.value = ''
  draft.value = []
  await loadPreview()
}

onMounted(loadDrawings)

/* ------------------------------ 上传图纸 ------------------------------ */
const uploading = ref(false)
async function onUpload(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  ;(e.target as HTMLInputElement).value = ''
  if (!file) return
  if (!projectId.value) return toast.warn('请先在右上角选择项目')
  const kind = detectKind(file.name)
  if (kind === 'dwg') {
    return toast.warn(
      'DWG 需要先转一下',
      '浏览器读不了 DWG 二进制。在 CAD 里「另存为 → DXF」或「打印 → PDF」再上传，出图和算量都不受影响',
    )
  }
  if (kind === 'unknown') return toast.warn('不支持这种格式', '支持 PDF、DXF、DWG（转存）、PNG/JPG/WEBP/GIF/BMP')

  uploading.value = true
  try {
    if (kind === 'image') {
      const { file: shrunk } = await compressImage(file, { maxBytes: 900 * 1024, maxSide: 3000 })
      const dims = await readSize(shrunk)
      const fileId = await saveBlob(shrunk, file.name)
      const rec = await drawingService.create({
        projectId: projectId.value,
        name: file.name.replace(/\.[^.]+$/, ''),
        fileId,
        fileName: file.name,
        fileKind: 'image',
        pageCount: 1,
        width: dims.width,
        height: dims.height,
        scalePx: 100,
        scaleM: 5,
        wastePercent: 10,
        boxMeters: 305,
        note: '',
      } as Omit<OpsDrawing, 'id' | 'createdAt' | 'updatedAt'>)
      toast.ok('图纸已上传', '下一步：标定比例尺，再画路由')
      await afterCreate(rec.id)
      return
    }

    if (kind === 'pdf') {
      const bytes = await file.arrayBuffer()
      const doc = await openPdf(bytes)
      const first = await renderPdfPage(doc, 1)
      const fileId = await saveBlob(new File([bytes], file.name, { type: 'application/pdf' }), file.name)
      const rec = await drawingService.create({
        projectId: projectId.value,
        name: file.name.replace(/\.[^.]+$/, ''),
        fileId,
        fileName: file.name,
        fileKind: 'pdf',
        pageCount: doc.numPages,
        width: first.width,
        height: first.height,
        scalePx: 100,
        scaleM: 5,
        wastePercent: 10,
        boxMeters: 305,
        note: '',
      } as Omit<OpsDrawing, 'id' | 'createdAt' | 'updatedAt'>)
      toast.ok('PDF 已上传', `共 ${doc.numPages} 页，翻页可分别量线；别忘了标定比例尺`)
      await afterCreate(rec.id)
      return
    }

    // DXF：按真实图纸单位读图，不需要标比例尺
    if (file.size > 40 * 1024 * 1024) throw new Error('DXF 超过 40MB，建议在 CAD 里只保留平面图再导出')
    const text = await file.text()
    const parsed = await parseDxf(text)
    const fileId = await saveBlob(new File([text], file.name, { type: 'application/dxf' }), file.name)
    const rec = await drawingService.create({
      projectId: projectId.value,
      name: file.name.replace(/\.[^.]+$/, ''),
      fileId,
      fileName: file.name,
      fileKind: 'dxf',
      pageCount: 1,
      unit: parsed.unit,
      unitFactor: parsed.unitFactor ?? (parsed.unit === 'mm' ? 0.001 : 1),
      width: parsed.width,
      height: parsed.height,
      scalePx: 0,
      scaleM: 0,
      wastePercent: 10,
      boxMeters: 305,
      note: parsed.unitFactor ? '' : 'CAD 文件未声明单位，按 mm 处理，可在「CAD 单位」里改',
    } as Omit<OpsDrawing, 'id' | 'createdAt' | 'updatedAt'>)
    toast.ok(
      'CAD 图纸已读入',
      `${parsed.layers.length} 个图层 · ${parsed.shapes.length} 条线 · 按 ${parsed.unit} 实际尺寸算，不用标比例尺`,
    )
    await afterCreate(rec.id)
  } catch (err) {
    toast.warn('上传失败', err instanceof Error ? err.message : '')
  } finally {
    uploading.value = false
  }
}

async function afterCreate(id: string) {
  await loadDrawings()
  activeId.value = id
  page.value = 1
  await loadPaths()
  await loadPreview()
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

/* ------------------------------ CAD 单位与图层 ------------------------------ */
const UNIT_FACTOR: Record<'mm' | 'cm' | 'm' | 'in', number> = { mm: 0.001, cm: 0.01, m: 1, in: 0.0254 }
const unitForm = ref<'mm' | 'cm' | 'm' | 'in'>('mm')

function openUnit() {
  if (!active.value) return
  unitForm.value = active.value.unit ?? 'mm'
  unitOpen.value = true
}

const unitSaving = ref(false)
async function saveUnit() {
  if (!active.value || unitSaving.value) return
  unitSaving.value = true
  try {
    const u = unitForm.value
    const factor = UNIT_FACTOR[u]
    await drawingService.update(active.value.id, { unit: u, unitFactor: factor })
    // 单位变了，已画的路由长度要跟着重算，否则汇总还是旧数
    const rows = await drawingPathService.byDrawing(active.value.id)
    for (const r of rows) {
      const meters = Math.round((r.lengthPx || 0) * factor * 100) / 100
      if (Math.abs((r.lengthM || 0) - meters) > 0.001) await drawingPathService.update(r.id, { lengthM: meters })
    }
    toast.ok('CAD 单位已更新', `1 图纸单位 = ${factor} m，已画路由长度已重算`)
    unitOpen.value = false
    await loadDrawings()
  } catch (e) {
    toast.warn('单位保存失败', e instanceof Error ? e.message : '')
  } finally {
    unitSaving.value = false
  }
}

function toggleLayer(name: string) {
  hiddenLayers.value = hiddenLayers.value.includes(name)
    ? hiddenLayers.value.filter((x) => x !== name)
    : [...hiddenLayers.value, name]
}
function toggleAllLayers(show: boolean) {
  hiddenLayers.value = show || !dxf.value ? [] : dxf.value.layers.slice()
}

/* 两点标定：在图上点两下，再输入这两点之间的实际米数 */
const calibMode = ref(false)
const calibPoints = ref<PathPoint[]>([])
const calibOpen = ref(false)
const calibForm = ref({ m: 0, px: 0 })

function startCalib() {
  if (!active.value) return
  if (active.value.fileKind === 'dxf') return toast.warn('CAD 图纸不用标定', '线条本来就是按图纸单位画的，长度直接按实际尺寸换算')
  calibMode.value = true
  calibPoints.value = []
  toast.info('请在图上点选两个已知距离的点', '点完两点后输入实际米数')
}

function onStageClick(e: MouseEvent) {
  if (!active.value || !stageEl.value) return
  const rect = stageEl.value.getBoundingClientRect()
  const w = canvasW.value || active.value.width
  const h = canvasH.value || active.value.height
  if (!w || !h) return
  const x = Math.round(((e.clientX - rect.left) / rect.width) * w)
  const y = Math.round(((e.clientY - rect.top) / rect.height) * h)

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

/** 画布坐标长度 → 实际米数：CAD 按图纸单位直算，图片/PDF 走比例尺 */
function metersOf(points: PathPoint[]): { units: number; meters: number } {
  const units = polylineLengthPx(points)
  const d = active.value
  if (!d) return { units, meters: 0 }
  if (d.fileKind === 'dxf') {
    const factor = d.unitFactor || 0.001
    return { units, meters: Math.round(units * factor * 100) / 100 }
  }
  return { units, meters: pxToMeters(units, d) }
}

const draftM = computed(() => (active.value ? metersOf(draft.value).meters : 0))

async function finishPath() {
  if (!active.value) return
  if (draft.value.length < 2) return toast.warn('至少点两个点才能成线')
  const { units: lengthPx, meters: lengthM } = metersOf(draft.value)
  await drawingPathService.create({
    drawingId: active.value.id,
    page: page.value,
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
/**
 * 图上圆点半径：按图纸「短边」自适应。
 * 图片是像素、CAD 是毫米，量纲差几十倍，所以用短边比例而不是固定像素，
 * 这样 1440px 的截图和 8000mm 的平面图上，点位看起来一样大。
 */
const symbolR = computed(() => {
  const w = canvasW.value || active.value?.width || 1200
  const h = canvasH.value || active.value?.height || 800
  const base = Math.min(w, h)
  return Math.max(8, Math.min(160, Math.round(base / 42)))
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
    page: page.value,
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
  if (!(await confirmAction({
    title: '删除点位',
    message: `点位「${s.name}」会从图纸上删除，已写入材料预算的工程量不会自动回退。`,
    tone: 'danger',
  }))) return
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
  if (!(await confirmAction({
    title: '删除路由',
    message: `路由「${p.name}」（${p.lengthM.toFixed(2)} m）会被删除，图纸总长度会同步减少。`,
    tone: 'danger',
  }))) return
  await drawingPathService.remove(p.id)
  await loadPaths()
}

async function removeDrawing() {
  if (active.value) pdfCache.delete(active.value.id)
  if (!active.value) return
  if (!(await confirmAction({
    title: '删除图纸',
    message: `图纸「${active.value.name}」及其全部路由、点位记录会一起删除，不可撤销。`,
    tone: 'danger',
  }))) return
  await drawingService.removeWithPaths(active.value.id)
  toast.ok('已删除图纸')
  activeId.value = ''
  await loadDrawings()
}

async function switchDrawing(id: string) {
  activeId.value = id
  mode.value = 'idle'
  draft.value = []
  page.value = 1
  hiddenLayers.value = []
  dxf.value = null
  selectedSymbolId.value = ''
  await loadPaths()
  await loadPreview()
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
  const lines = [
    ...rows.map((r) => `${BOM_MAP[r.kind]?.name ?? r.kind}：${r.boxes ? `${r.boxes} 箱` : `${r.withWaste} m`}`),
    ...devices.map((d) => `${d.bomName}：${d.count} ${d.unit}`),
  ]
  const go = await confirmAction({
    title: `写入材料预算（${active.value.name}）`,
    message: '同一张图纸重复写入只更新原条目数量，不会重复新增，也不动你手工录的清单。',
    items: lines,
    confirmText: '写入预算',
  })
  if (!go) return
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
        <label class="focus-ring inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-white/8 px-3 py-1.5 text-[12px] text-ink-2 hover:bg-white/12">
          <Upload class="h-3.5 w-3.5" />{{ uploading ? '上传中…' : '上传图纸' }}
          <input type="file" accept="image/*,.pdf,.dxf,.dwg" class="hidden" :disabled="uploading" @change="onUpload" />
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
      hint="支持图片（PNG/JPG/WEBP）、PDF（多页可翻页）、CAD（DXF，按实际尺寸免标定）；DWG 请在 CAD 里另存为 DXF 或打印成 PDF"
    />

    <div v-else class="grid gap-3 lg:grid-cols-[1fr_320px]">
      <div class="flex min-w-0 flex-col gap-3">
        <GlassCard padding="sm" :class="isNarrow ? 'order-1' : ''">
          <div class="flex flex-wrap items-center gap-2">
            <GlassInput
              :model-value="activeId"
              :options="drawings.map((d) => ({ value: d.id, label: drawingOptionLabel(d) }))"
              size="sm"
              class="min-w-[160px] flex-1"
              @update:model-value="(v) => switchDrawing(String(v))"
            />
            <template v-if="isCad">
              <GlassButton size="xs" variant="secondary" @click="openUnit"><Ruler class="h-3.5 w-3.5" />CAD 单位</GlassButton>
              <GlassButton size="xs" variant="ghost" @click="layerOpen = true">图层 {{ dxf?.layers.length ?? 0 }}</GlassButton>
            </template>
            <template v-else>
              <GlassButton size="xs" variant="secondary" @click="openScale"><Ruler class="h-3.5 w-3.5" />比例尺</GlassButton>
              <GlassButton size="xs" variant="ghost" @click="startCalib">两点标定</GlassButton>
            </template>
            <GlassButton size="xs" variant="ghost" @click="removeDrawing"><Trash2 class="h-3.5 w-3.5" />删图纸</GlassButton>
          </div>
          <div class="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-ink-4">
            <GlassBadge v-if="active" :label="kindLabel" tone="idle" size="xs" />
            <GlassBadge
              v-if="active && !isCad"
              :label="`图上 ${active.scalePx}px = ${active.scaleM}m`"
              tone="accent"
              size="xs"
            />
            <GlassBadge
              v-if="active && isCad"
              :label="`按实际尺寸 · ${active.unit ?? 'mm'}（1 ${active.unit ?? 'mm'} = ${active.unitFactor || 0.001} m）`"
              tone="accent"
              size="xs"
            />
            <GlassBadge v-if="active" :label="`损耗 ${active.wastePercent}% · ${active.boxMeters}m/箱`" tone="violet" size="xs" />
            <span v-if="active && !isCad" class="t-num">{{ active.width }} × {{ active.height }} px</span>
            <span v-if="active && isCad && dxf" class="t-num">{{ dxf.shapes.length }} 条线 · {{ dxf.layers.length }} 图层</span>
            <span v-if="calibMode" class="text-accent">标定模式：点选两个已知点（Esc 取消）</span>
            <span v-if="active?.note" class="text-warn">{{ active.note }}</span>
          </div>

          <!-- PDF 翻页：一套图纸几十页时按页量，汇总仍算全册 -->
          <div v-if="pageCount > 1" class="mt-2 flex flex-wrap items-center gap-2">
            <GlassInput
              :model-value="String(page)"
              :options="Array.from({ length: pageCount }, (_, i) => ({ value: String(i + 1), label: `第 ${i + 1} 页` }))"
              size="sm"
              class="w-[132px]"
              @update:model-value="(v) => switchPage(Number(v))"
            />
            <span class="text-[12px] text-ink-4">共 {{ pageCount }} 页 · 每页单独画线贴点位，汇总不分页</span>
          </div>
        </GlassCard>


        <GlassCard padding="sm" :class="isNarrow ? 'order-3' : ''">
          <div class="mb-2 flex flex-wrap items-center justify-between gap-1">
            <h3 class="text-[13px] font-medium text-ink-1">点位符号库</h3>
            <span class="hidden text-[12px] text-ink-4 lg:inline">选一个符号 → 点图面放置；图上点符号可选中</span>
            <GlassButton v-if="isNarrow" size="xs" variant="ghost" @click="symOpen = !symOpen">
              {{ symOpen ? '收起' : '选符号' }}
            </GlassButton>
          </div>
          <div v-show="!isNarrow || symOpen" class="space-y-1.5">
            <div v-for="g in SYMBOL_GROUPS" :key="g.system" class="flex flex-wrap items-center gap-1.5">
              <span class="w-[52px] shrink-0 text-[12px]" :style="{ color: systemColor(g.system) }">{{ g.system }}</span>
              <button
                v-for="d in g.items"
                :key="d.code"
                type="button"
                class="focus-ring flex items-center gap-1 rounded-full border px-2.5 py-1 text-[12px] transition-colors"
                :class="placeCode === d.code && mode === 'place' ? 'border-accent/60 bg-accent/12 text-ink-1' : 'border-glass-line text-ink-2 hover:bg-white/8'"
                @click="startPlace(d.code)"
              >
                <span class="grid h-4 w-4 shrink-0 place-items-center rounded-full text-[12px] font-semibold text-white" :style="{ background: systemColor(d.system) }">{{ d.short }}</span>
                {{ d.name }}
                <span v-if="symbols.filter((x) => x.code === d.code).length" class="t-num text-[12px] text-accent">{{ symbols.filter((x) => x.code === d.code).length }}</span>
              </button>
            </div>
          </div>
        </GlassCard>
        <GlassCard padding="sm" :class="isNarrow ? 'order-2' : ''">
          <div class="mb-2 flex flex-wrap items-center gap-2">
            <GlassSegmented v-if="mode !== 'place'" v-model="kind" :options="KIND_META.map((k) => ({ value: k.value, label: k.label }))" size="sm" />
            <GlassButton v-if="mode !== 'draw'" size="xs" variant="primary" @click="startDraw"><Pencil class="h-3.5 w-3.5" />画路由</GlassButton>
            <GlassButton v-if="mode !== 'place'" size="xs" variant="secondary" @click="startPlace()"><MapPin class="h-3.5 w-3.5" />标点位</GlassButton>
            <template v-if="mode === 'place'">
              <GlassBadge :label="`正在放置：${currentDef?.name ?? '点位'}`" tone="violet" size="xs" />
              <GlassButton size="xs" variant="ghost" @click="mode = 'idle'">退出放置</GlassButton>
            </template>
            <template v-else-if="mode === 'draw'">
              <GlassBadge v-if="draft.length" :label="`已点 ${draft.length} 点 · ${draftM.toFixed(2)} m`" tone="accent" size="xs" />
              <GlassButton v-if="draft.length" size="xs" variant="ghost" @click="undoPoint"><Undo2 class="h-3.5 w-3.5" />撤一点</GlassButton>
              <GlassButton v-if="draft.length >= 2" size="xs" variant="primary" @click="finishPath">完成这条</GlassButton>
              <GlassButton size="xs" variant="ghost" @click="cancelDraw">取消</GlassButton>
            </template>
            <span v-if="mode === 'draw'" class="hidden text-[12px] text-ink-4 lg:inline">单击加点 · Ctrl/⌘+Z 撤点 · Esc 取消</span>
            <span v-else-if="mode !== 'place' && isNarrow" class="text-[12px] text-ink-4">点「画路由」开始量线</span>
          </div>

          <div
            ref="stageEl"
            data-testid="draw-stage"
            :style="isCad && cadAspect ? { maxWidth: `calc((100vh - 280px) * ${cadAspect})` } : undefined"
            class="relative mx-auto w-full overflow-hidden rounded-xl border border-glass-line bg-black/20"
            :class="mode === 'draw' || mode === 'place' || calibMode ? 'cursor-crosshair' : ''"
            @click="onStageClick"
          >
            <img v-if="imageUrl" :src="imageUrl" alt="图纸" class="block w-full select-none" draggable="false" />
            <!-- CAD：直接画矢量线，缩放不糊；白底更像图纸 -->
            <svg
              v-else-if="dxf"
              class="block w-full bg-white"
              :viewBox="`0 0 ${canvasW} ${canvasH}`"
              :style="{ aspectRatio: `${canvasW} / ${canvasH}` }"
              preserveAspectRatio="xMidYMid meet"
            >
              <path
                v-for="(sh, i) in visibleShapes"
                :key="i"
                :d="sh.d"
                fill="none"
                :stroke="sh.color"
                :stroke-width="Math.max(canvasW / 1400, 0.6)"
                stroke-linejoin="round"
                vector-effect="non-scaling-stroke"
              />
              <text
                v-for="(tx, i) in visibleTexts"
                :key="`t${i}`"
                :x="tx.x"
                :y="tx.y"
                :font-size="tx.size"
                :fill="tx.color"
                style="user-select: none"
              >
                {{ tx.text }}
              </text>
            </svg>
            <div v-else-if="previewLoading" class="grid h-[320px] place-items-center text-[12px] text-ink-4">图纸加载中…</div>
            <div v-else-if="active" class="grid h-[320px] place-items-center text-[12px] text-ink-4">
              这张图纸没有可显示的图面
            </div>

            <svg
              v-if="active && (imageUrl || dxf)"
              class="pointer-events-none absolute inset-0 h-full w-full"
              :viewBox="`0 0 ${canvasW} ${canvasH}`"
              preserveAspectRatio="none"
            >
              <polyline
                v-for="p in pagePaths"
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
                v-for="s2 in pageSymbols"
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
            <span class="grid h-5 w-5 shrink-0 place-items-center rounded-full text-[12px] font-semibold text-white" :style="{ background: systemColor(selected.system) }">{{ symbolDef(selected.code)?.short ?? '·' }}</span>
            <span class="text-[12px] font-medium text-ink-1">{{ selected.name }}</span>
            <span class="text-[12px] text-ink-4">{{ symbolDef(selected.code)?.name }} · {{ selected.system }}</span>
            <span class="flex-1" />
            <GlassButton size="xs" variant="ghost" @click="rotateSymbol(selected)"><RotateCw class="h-3.5 w-3.5" />转 90°</GlassButton>
            <GlassButton size="xs" variant="ghost" @click="renameSymbol(selected)">重命名</GlassButton>
            <GlassButton size="xs" variant="ghost" @click="removeSymbol(selected)"><Trash2 class="h-3.5 w-3.5" />删除</GlassButton>
            <GlassButton size="xs" variant="ghost" @click="selectedSymbolId = ''">取消选中</GlassButton>
          </div>
          <p class="mt-2 text-[12px] leading-relaxed text-ink-4">
            <template v-if="isCad">
              CAD 图按图纸真实单位换算（不用标比例尺），斜线自动按直线距离累计，拐弯处多点几下即可。
              点位按符号类型统计数量，写预算时按「台 / 个 / 只」出量。
            </template>
            <template v-else>
              长度按图纸像素与比例尺换算，斜线自动按直线距离累计；绕过障碍请多点几下，别拉一条长斜线糊过去。
              点位按符号类型统计数量，写预算时按「台 / 个 / 只」出量，不用再手点。
            </template>
          </p>
        </GlassCard>
      </div>

      <aside class="space-y-3">
        <GlassCard padding="sm">
          <div class="mb-2 flex items-center justify-between">
            <h3 class="text-[13px] font-medium text-ink-1">路由清单</h3>
            <span class="t-num text-[12px] text-ink-4">
              {{ pagePaths.length }} 段{{ pageCount > 1 ? ` / 全册 ${paths.length} 段` : '' }}
            </span>
          </div>
          <GlassEmpty v-if="!pagePaths.length" compact text="本页还没画路由" hint="点「画路由」在图上点选" />
          <div v-else class="max-h-[300px] space-y-1.5 overflow-auto pr-1">
            <div v-for="p in pagePaths" :key="p.id" class="flex items-center justify-between gap-2 rounded-xl border border-glass-line px-2 py-1.5">
              <div class="min-w-0">
                <div class="flex items-center gap-1.5">
                  <span class="h-2 w-2 rounded-full" :style="{ background: p.color }" />
                  <span class="truncate text-[12px] text-ink-1">{{ p.name }}</span>
                  <span v-if="pageCount > 1" class="rounded bg-white/8 px-1 text-[12px] text-ink-4">P{{ p.page ?? 1 }}</span>
                </div>
                <span class="t-num text-[12px] text-ink-4">
                  {{ p.lengthM.toFixed(2) }} m{{ isCad ? '' : ` · ${p.lengthPx.toFixed(0)} px` }}
                </span>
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
          <GlassEmpty v-if="!pageSymbols.length" compact text="本页还没贴点位" hint="在上面选一个符号，再点图纸上的位置" />
          <div v-else class="max-h-[240px] space-y-1.5 overflow-auto pr-1">
            <div
              v-for="s2 in pageSymbols"
              :key="s2.id"
              class="flex cursor-pointer items-center justify-between gap-2 rounded-[12px] border px-2 py-1"
              :class="selectedSymbolId === s2.id ? 'border-accent/50 bg-accent/8' : 'border-glass-line'"
              @click="selectSymbol(s2)"
              @dblclick="renameSymbol(s2)"
            >
              <div class="flex min-w-0 items-center gap-1.5">
                <span class="grid h-4 w-4 shrink-0 place-items-center rounded-full text-[12px] font-semibold text-white" :style="{ background: systemColor(s2.system) }">{{ symbolDef(s2.code)?.short ?? '·' }}</span>
                <span class="truncate text-[12px] text-ink-1" :title="s2.name">{{ s2.name }}</span>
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
            <div v-for="s in summary" :key="s.kind" class="rounded-xl border border-glass-line p-2">
              <div class="flex items-center justify-between text-[12px]">
                <span class="text-ink-1">{{ s.kind }}</span>
                <span class="t-num text-ink-2">{{ s.count }} 段</span>
              </div>
              <div class="mt-1 flex items-center justify-between text-[12px] text-ink-3">
                <span class="t-num">净长 {{ s.meters.toFixed(2) }} m</span>
                <span class="t-num">含损耗 {{ s.withWaste.toFixed(2) }} m</span>
              </div>
              <div v-if="s.boxes" class="mt-0.5 text-[12px] text-accent">需 {{ s.boxes }} 箱（{{ active?.boxMeters }} m/箱）</div>
            </div>
            <div v-if="summary.length" class="hairline-t pt-2 text-[12px]">
              <div class="flex items-center justify-between"><span class="text-ink-3">总净长</span><span class="t-num text-ink-1">{{ totalMeters.toFixed(2) }} m</span></div>
              <div class="flex items-center justify-between"><span class="text-ink-3">含损耗</span><span class="t-num text-ink-1">{{ totalWithWaste.toFixed(2) }} m</span></div>
            </div>
            <div v-if="symbolSummary.length" class="hairline-t space-y-1 pt-2 text-[12px]">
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

        <GlassCard v-if="!isCad" padding="sm">
          <h3 class="mb-1.5 text-[13px] font-medium text-ink-1">比例尺怎么定</h3>
          <ul class="space-y-1 text-[12px] leading-relaxed text-ink-4">
            <li>· 图纸上有尺寸标注：量一下标注线占多少像素，填「px = m」。</li>
            <li>· 没有标注：在现场量一段已知距离（如 6 m 开间），用「两点标定」点两下即可。</li>
            <li>· A1 图幅 1:100 时，图纸上 1 cm ≈ 实际 1 m，换算成像素按导出分辨率算。</li>
            <li>· 标定后所有已画路由的长度会跟着重算。</li>
          </ul>
        </GlassCard>

        <GlassCard v-else padding="sm">
          <h3 class="mb-1.5 text-[13px] font-medium text-ink-1">CAD 图纸怎么看长度</h3>
          <ul class="space-y-1 text-[12px] leading-relaxed text-ink-4">
            <li>· DXF 里存的是真实坐标，画线长度直接换算，<span class="text-ink-2">不用标比例尺</span>。</li>
            <li>· 当前按 1 {{ active?.unit ?? 'mm' }} = {{ active?.unitFactor ?? 0.001 }} m 换算；量出来明显不对就去「CAD 单位」改。</li>
            <li>· 图层多的图，先在「图层」里关掉无关层，画线更准也更流畅。</li>
            <li>· 建议在 CAD 里只导出平面图；超过 6 万个实体会自动截断。</li>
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

    <GlassSheet :open="unitOpen" title="CAD 图纸单位" subtitle="图纸里的 1 个单位实际是多大，决定长度换算" @close="unitOpen = false">
      <div class="grid grid-cols-4 gap-2">
        <button
          v-for="u in (['mm', 'cm', 'm', 'in'] as const)"
          :key="u"
          type="button"
          class="focus-ring rounded-xl border px-2 py-2 text-[13px]"
          :class="unitForm === u ? 'border-accent/60 bg-accent/12 text-ink-1' : 'border-glass-line text-ink-3 hover:bg-white/8'"
          @click="unitForm = u"
        >
          {{ u }}
        </button>
      </div>
      <p class="mt-2 text-[12px] leading-relaxed text-ink-4">
        国内建筑与弱电平面图一般按 mm 画（一张 A1 图框约 841000 单位）。选错会出现「几万米」这种离谱长度，
        改完点保存，已画的路由会按新单位重算。
      </p>
      <template #footer>
        <GlassButton variant="ghost" @click="unitOpen = false">取消</GlassButton>
        <GlassButton variant="primary" :disabled="unitSaving" @click="saveUnit">{{ unitSaving ? '保存中…' : '保存' }}</GlassButton>
      </template>
    </GlassSheet>

    <GlassSheet :open="layerOpen" title="图层显示" subtitle="大图先关掉无关图层，画线更准也更快" @close="layerOpen = false">
      <div class="mb-2 flex items-center gap-2">
        <GlassButton size="xs" variant="ghost" @click="toggleAllLayers(true)">全部显示</GlassButton>
        <GlassButton size="xs" variant="ghost" @click="toggleAllLayers(false)">全部隐藏</GlassButton>
        <span class="text-[12px] text-ink-4">已隐藏 {{ hiddenLayers.length }} 个</span>
      </div>
      <div class="max-h-[46vh] space-y-1 overflow-auto pr-1">
        <label
          v-for="l in dxf?.layers ?? []"
          :key="l"
          class="flex cursor-pointer items-center gap-2 rounded-lg border border-glass-line px-2 py-1.5 text-[12px]"
        >
          <input type="checkbox" :checked="!hiddenLayers.includes(l)" @change="toggleLayer(l)" />
          <span class="truncate text-ink-2">{{ l }}</span>
        </label>
      </div>
      <template #footer>
        <GlassButton variant="primary" @click="layerOpen = false">完成</GlassButton>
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