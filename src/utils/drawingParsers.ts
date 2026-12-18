/**
 * 图纸格式解析：PDF 渲染 + CAD（DXF）读图。
 *
 * 为什么放在前端：
 * - PDF 用 pdf.js 在浏览器把某一页画成位图，坐标以「渲染像素」为准，量线逻辑和图片完全一致；
 * - DXF 是文本格式，前端直接解析几何，坐标就是图纸真实单位（mm/cm/m），
 *   长度不需要标定比例尺，也不会因为导出图片被缩放导致量错。
 * - DWG 是闭源二进制，浏览器解析不了，需要用户在 CAD 里另存为 DXF 或打印成 PDF。
 */

export type DrawingFileKind = 'image' | 'pdf' | 'dxf'

export type DetectedKind = DrawingFileKind | 'dwg' | 'unknown'

/** 按扩展名判断类型（服务端 mime 不可靠，尤其 dwg/dxf） */
export function detectKind(fileName: string): DetectedKind {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? ''
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'avif'].includes(ext)) return 'image'
  if (ext === 'pdf') return 'pdf'
  if (ext === 'dxf') return 'dxf'
  if (ext === 'dwg') return 'dwg'
  return 'unknown'
}

/* -------------------------------- PDF -------------------------------- */

export interface PdfDoc {
  numPages: number
  /** 原始页面尺寸（pt），用于估算渲染尺寸 */
  firstPageSize: { width: number; height: number }
  /** pdf.js 文档对象，不参与响应式，只是运行时缓存 */
  raw: unknown
}

/** pdf.js 只在第一次用到时动态加载，避免把 1MB+ 的解析器塞进首屏 */
let pdfjsReady: Promise<typeof import('pdfjs-dist')> | null = null

/**
 * pdf.js 的 worker 是 .mjs，部分 nginx 会按 octet-stream 返回，
 * 浏览器会拒绝动态 import（报 Setting up fake worker failed）。
 * 这里把 worker 源码取回来包成 Blob URL，worker 用经典脚本方式启动，绕开 MIME 限制。
 */
async function loadPdfjs() {
  if (pdfjsReady) return pdfjsReady
  pdfjsReady = (async () => {
    const lib = await import('pdfjs-dist')
    const gwo = (lib as unknown as { GlobalWorkerOptions: { workerSrc: string } }).GlobalWorkerOptions
    try {
      const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default as string
      const res = await fetch(workerUrl)
      if (!res.ok) throw new Error(`worker ${res.status}`)
      const text = await res.text()
      gwo.workerSrc = URL.createObjectURL(new Blob([text], { type: 'text/javascript' }))
    } catch {
      const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default as string
      gwo.workerSrc = workerUrl
    }
    return lib
  })()
  return pdfjsReady
}

export async function openPdf(data: ArrayBuffer): Promise<PdfDoc> {
  const lib = await loadPdfjs()
  // pdf.js 会把 ArrayBuffer 转移给 worker（detach），原件要留给别处保存，必须传副本
  const copy = new Uint8Array(data.slice(0))
  const doc = await lib.getDocument({ data: copy }).promise
  const page = await doc.getPage(1)
  const vp = page.getViewport({ scale: 1 })
  return { numPages: doc.numPages, firstPageSize: { width: vp.width, height: vp.height }, raw: doc }
}

/** 目标宽度（像素）：宽图也给到 1600~2400，保证放大看线还清楚 */
const PDF_TARGET_WIDTH = 2000

export interface RenderedPage {
  dataUrl: string
  width: number
  height: number
}

/** 把某一页渲染成位图；同一份图纸每页都按同一缩放，坐标口径一致 */
export async function renderPdfPage(doc: PdfDoc, pageNo: number, targetWidth = PDF_TARGET_WIDTH): Promise<RenderedPage> {
  const raw = doc.raw as {
    getPage: (n: number) => Promise<{
      getViewport: (o: { scale: number }) => { width: number; height: number }
      render: (o: Record<string, unknown>) => { promise: Promise<void> }
    }>
  }
  const page = await raw.getPage(pageNo)
  const base = page.getViewport({ scale: 1 })
  const scale = Math.min(3, Math.max(1, targetWidth / base.width))
  const vp = page.getViewport({ scale })
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(vp.width)
  canvas.height = Math.round(vp.height)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('浏览器不支持 Canvas，无法渲染 PDF')
  ctx.fillStyle = '#FFFFFF'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise
  return { dataUrl: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height }
}

/* -------------------------------- DXF -------------------------------- */

export interface DxfShape {
  layer: string
  color: string
  /** SVG path 数据，已翻转到屏幕坐标（y 向下） */
  d: string
  /** 用非缩放描边，缩放图面线宽不变 */
  width: number
}

export interface DxfText {
  layer: string
  color: string
  x: number
  y: number
  size: number
  text: string
}

export interface DxfDrawing {
  width: number
  height: number
  shapes: DxfShape[]
  texts: DxfText[]
  layers: string[]
  /** 图纸单位换算：1 图纸单位 = ? 米；无法判定时为 null（需要人工确认） */
  unitFactor: number | null
  unit: 'mm' | 'cm' | 'm' | 'in'
  /** 解析过程中被跳过的实体数（块参照、样条等） */
  skipped: number
}

type Pt = [number, number]

/** 只声明用到的字段，dxf-parser 的实体字段随类型不同而变 */
interface DxfEntity {
  type: string
  layer?: string
  colorNumber?: number
  vertices?: Array<{ x: number; y: number; bulge?: number }>
  center?: { x: number; y: number }
  radius?: number
  startAngle?: number
  endAngle?: number
  majorAxisEndPoint?: { x: number; y: number }
  axisRatio?: number
  startPoint?: { x: number; y: number }
  position?: { x: number; y: number }
  height?: number
  text?: string
  name?: string
  rotation?: number
  xScale?: number
  yScale?: number
  shape?: boolean
}

/** ACI 颜色 → 屏幕用色（CAD 图面按白底画，索引 7 用近黑） */
const ACI: Record<number, string> = {
  1: '#E23B3B',
  2: '#C9A227',
  3: '#2E9E5B',
  4: '#1FA3B8',
  5: '#2F6FD0',
  6: '#B24BC0',
  7: '#1B1F27',
  8: '#6B7280',
  9: '#9CA3AF',
}
function aciColor(n: number | undefined): string {
  if (!n) return '#1B1F27'
  return ACI[n] ?? '#1B1F27'
}

/** 图纸单位：INSUNITS 码 → 单位与「一单位多少米」 */
function decodeUnits(code: number | undefined): { unit: DxfDrawing['unit']; factor: number | null } {
  switch (code) {
    case 1:
      return { unit: 'in', factor: 0.0254 }
    case 4:
      return { unit: 'mm', factor: 0.001 }
    case 5:
      return { unit: 'cm', factor: 0.01 }
    case 6:
      return { unit: 'm', factor: 1 }
    case 0:
    case undefined:
      // 无单位是最常见的情况：国内建筑图基本按 mm 画
      return { unit: 'mm', factor: null }
    default:
      return { unit: 'mm', factor: null }
  }
}

type Mat = [number, number, number, number, number, number] // a b c d e f

const IDENTITY: Mat = [1, 0, 0, 1, 0, 0]

function mul(m: Mat, n: Mat): Mat {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ]
}

function apply(m: Mat, p: Pt): Pt {
  return [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]]
}

/** 用 bulge 把两点之间的圆弧采样成折线（门口弧线常用） */
function arcFromBulge(p1: Pt, p2: Pt, bulge: number, seg = 16): Pt[] {
  if (!bulge) return [p2]
  const dx = p2[0] - p1[0]
  const dy = p2[1] - p1[1]
  const chord = Math.hypot(dx, dy)
  if (!chord) return [p2]
  const theta = 4 * Math.atan(bulge)
  const r = chord / (2 * Math.sin(Math.abs(theta) / 2))
  const mid: Pt = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2]
  const h = Math.sqrt(Math.max(0, r * r - (chord / 2) * (chord / 2)))
  const nx = -dy / chord
  const ny = dx / chord
  const sign = bulge > 0 ? 1 : -1
  const center: Pt = [mid[0] + nx * h * sign, mid[1] + ny * h * sign]
  const a0 = Math.atan2(p1[1] - center[1], p1[0] - center[0])
  const a1 = Math.atan2(p2[1] - center[1], p2[0] - center[0])
  let delta = a1 - a0
  if (theta > 0 && delta < 0) delta += Math.PI * 2
  if (theta < 0 && delta > 0) delta -= Math.PI * 2
  const out: Pt[] = []
  for (let i = 1; i <= seg; i += 1) {
    const a = a0 + (delta * i) / seg
    out.push([center[0] + r * Math.cos(a), center[1] + r * Math.sin(a)])
  }
  return out
}

function circlePts(c: Pt, r: number, seg = 32): Pt[] {
  const out: Pt[] = []
  for (let i = 0; i <= seg; i += 1) {
    const a = (Math.PI * 2 * i) / seg
    out.push([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)])
  }
  return out
}

interface RawPoly {
  pts: Pt[]
  closed: boolean
  layer: string
  color: string
}
interface RawText {
  x: number
  y: number
  size: number
  text: string
  layer: string
  color: string
}

/** 上限：超过这个实体数就截断，避免一张几万线的大图把浏览器点卡死 */
const MAX_ENTITIES = 60000

export async function parseDxf(text: string): Promise<DxfDrawing> {
  const mod = await import('dxf-parser')
  // 兼容 default / 命名导出两种打包形态
  const Parser = (mod as unknown as { default?: new () => { parseSync: (s: string) => unknown } }).default
    ?? (mod as unknown as { DxfParser: new () => { parseSync: (s: string) => unknown } }).DxfParser
  const parser = new Parser()
  const doc = parser.parseSync(text) as {
    entities?: DxfEntity[]
    blocks?: Record<string, { entities?: DxfEntity[] }>
    header?: Record<string, unknown>
    tables?: { layer?: { layers?: Record<string, { color?: number; name?: string }> } }
  }
  if (!doc?.entities) throw new Error('DXF 里没读到图形实体，可能是不受支持的版本')

  const layersTable = doc.tables?.layer?.layers ?? {}
  const layerColor = (name: string) => aciColor(layersTable[name]?.color)
  const polys: RawPoly[] = []
  const texts: RawText[] = []
  const layerSet = new Set<string>()
  let skipped = 0
  let count = 0

  const pushPoly = (pts: Pt[], closed: boolean, layer: string, color: string) => {
    if (pts.length < 2) return
    polys.push({ pts, closed, layer, color })
  }

  const visit = (entities: DxfEntity[], m: Mat, depth: number) => {
    for (const e of entities) {
      if (count >= MAX_ENTITIES) return
      count += 1
      const layer = e.layer ?? '0'
      layerSet.add(layer)
      const color = e.colorNumber ? aciColor(e.colorNumber) : layerColor(layer)
      switch (e.type) {
        case 'LINE': {
          const v = e.vertices ?? []
          if (v.length >= 2) pushPoly([apply(m, [v[0]!.x, v[0]!.y]), apply(m, [v[1]!.x, v[1]!.y])], false, layer, color)
          break
        }
        case 'LWPOLYLINE':
        case 'POLYLINE': {
          const verts = e.vertices ?? []
          if (!verts.length) break
          let pts: Pt[] = [apply(m, [verts[0]!.x, verts[0]!.y])]
          for (let i = 1; i < verts.length; i += 1) {
            const prev = verts[i - 1]!
            const cur = verts[i]!
            const a = apply(m, [prev.x, prev.y])
            const b = apply(m, [cur.x, cur.y])
            if (prev.bulge) {
              // bulge 只在本体坐标里成立，缩放后按比例缩放弧高即可近似
              pts = pts.concat(arcFromBulge(a, b, prev.bulge))
            } else {
              pts.push(b)
            }
          }
          pushPoly(pts, !!e.shape || e.type === 'POLYLINE', layer, color)
          break
        }
        case 'CIRCLE': {
          if (e.center && e.radius) {
            const c = apply(m, [e.center.x, e.center.y])
            pushPoly(circlePts(c, e.radius * Math.abs(m[0] || 1)), true, layer, color)
          }
          break
        }
        case 'ARC': {
          if (e.center && typeof e.radius === 'number' && typeof e.startAngle === 'number') {
            const seg = 24
            const a0 = e.startAngle
            let a1 = e.endAngle ?? a0 + Math.PI * 2
            if (a1 < a0) a1 += Math.PI * 2
            const pts: Pt[] = []
            for (let i = 0; i <= seg; i += 1) {
              const a = a0 + ((a1 - a0) * i) / seg
              pts.push(apply(m, [e.center.x + e.radius * Math.cos(a), e.center.y + e.radius * Math.sin(a)]))
            }
            pushPoly(pts, false, layer, color)
          }
          break
        }
        case 'ELLIPSE': {
          if (e.center && e.majorAxisEndPoint) {
            const rx = Math.hypot(e.majorAxisEndPoint.x, e.majorAxisEndPoint.y)
            const ry = rx * (e.axisRatio ?? 1)
            const rot = Math.atan2(e.majorAxisEndPoint.y, e.majorAxisEndPoint.x)
            const seg = 32
            const pts: Pt[] = []
            for (let i = 0; i <= seg; i += 1) {
              const a = (Math.PI * 2 * i) / seg
              const x = rx * Math.cos(a)
              const y = ry * Math.sin(a)
              pts.push(
                apply(m, [
                  e.center.x + x * Math.cos(rot) - y * Math.sin(rot),
                  e.center.y + x * Math.sin(rot) + y * Math.cos(rot),
                ]),
              )
            }
            pushPoly(pts, true, layer, color)
          }
          break
        }
        case 'TEXT':
        case 'MTEXT': {
          const p = e.startPoint ?? e.position
          const t = (e.text ?? '').replace(/\\P/g, ' ').trim()
          if (p && t) {
            const q = apply(m, [p.x, p.y])
            texts.push({ x: q[0], y: q[1], size: Math.max(1, (e.height ?? 2.5) * Math.abs(m[0] || 1)), text: t.slice(0, 80), layer, color })
          }
          break
        }
        case 'INSERT': {
          if (depth > 4) {
            skipped += 1
            break
          }
          const block = e.name ? doc.blocks?.[e.name] : undefined
          if (!block?.entities?.length || !e.position) {
            skipped += 1
            break
          }
          const sx = e.xScale ?? 1
          const sy = e.yScale ?? 1
          const rot = ((e.rotation ?? 0) * Math.PI) / 180
          const cos = Math.cos(rot)
          const sin = Math.sin(rot)
          // 插入点 + 块内坐标系
          const local: Mat = [sx * cos, sx * sin, -sy * sin, sy * cos, e.position.x, e.position.y]
          visit(block.entities, mul(m, local), depth + 1)
          break
        }
        default:
          skipped += 1
      }
      if (count >= MAX_ENTITIES) return
    }
  }

  visit(doc.entities, IDENTITY, 0)
  if (!polys.length && !texts.length) throw new Error('DXF 里没有可显示的线或文字，可能只包含未展开的块')

  // 计算外包框（世界坐标），再整体翻转成屏幕坐标
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of polys) {
    for (const pt of p.pts) {
      if (pt[0] < minX) minX = pt[0]
      if (pt[0] > maxX) maxX = pt[0]
      if (pt[1] < minY) minY = pt[1]
      if (pt[1] > maxY) maxY = pt[1]
    }
  }
  for (const t of texts) {
    if (t.x < minX) minX = t.x
    if (t.x > maxX) maxX = t.x
    if (t.y < minY) minY = t.y
    if (t.y > maxY) maxY = t.y
  }
  if (!Number.isFinite(minX)) throw new Error('DXF 外包框计算失败')
  const width = Math.max(1, maxX - minX)
  const height = Math.max(1, maxY - minY)

  const shapes: DxfShape[] = polys.map((p) => {
    const d = p.pts
      .map((pt, i) => `${i === 0 ? 'M' : 'L'}${(pt[0] - minX).toFixed(2)} ${(maxY - pt[1]).toFixed(2)}`)
      .join(' ')
    return { layer: p.layer, color: p.color, d: p.closed ? `${d} Z` : d, width: 1 }
  })
  const dxfTexts: DxfText[] = texts.map((t) => ({
    layer: t.layer,
    color: t.color,
    x: t.x - minX,
    y: maxY - t.y,
    size: t.size,
    text: t.text,
  }))

  const { unit, factor } = decodeUnits(typeof doc.header?.['$INSUNITS'] === 'number' ? (doc.header['$INSUNITS'] as number) : undefined)
  return {
    width: Math.round(width * 100) / 100,
    height: Math.round(height * 100) / 100,
    shapes,
    texts: dxfTexts,
    layers: [...layerSet].sort(),
    unitFactor: factor,
    unit,
    skipped,
  }
}