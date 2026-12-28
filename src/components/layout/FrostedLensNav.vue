<script setup lang="ts">
/**
 * 磨砂透镜底部导航（Canvas 2D）
 *
 * 材质：磨砂底座（DOM backdrop-filter 真模糊）+ 一枚折射透镜（Canvas 矢量绘制）。
 * 动作：透镜横移时圆内以它为放大中心重绘图标（矢量 + 线宽反向补偿，放大后线不变粗）；
 *      落定后透镜由圆形渐变成黄瓷翻片，选中图标先响应，底座与邻居稍后让位。
 * 落点：easeOutBack，接近目标减速，停稳前轻微回弹。
 * 交互：点按 / 横向拖动预览（松手才确认）/ 鼠标悬停预览 / 键盘 ← → Home End Enter。
 *      再次点选同一入口有按压反馈（图标压缩 + 涟漪）。
 * 性能：rAF 只在动画期间跑；不用 ctx.filter；低配自动降 DPR、去噪点、去阴影与色散。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'

export interface LensNavItem {
  label: string
  /** 24×24 viewBox 的 stroke 路径，可多段 */
  paths: string[]
  badge?: number
}

const props = withDefaults(
  defineProps<{
    items: LensNavItem[]
    modelValue?: number
    sound?: boolean
    quality?: 'auto' | 'high' | 'low'
  }>(),
  { modelValue: 0, sound: false, quality: 'auto' },
)
const emit = defineEmits<{
  (e: 'update:modelValue', v: number): void
  (e: 'select', v: number): void
  (e: 'repress', v: number): void
}>()

const uid = Math.random().toString(36).slice(2, 6)
const wrap = ref<HTMLDivElement | null>(null)
const cv = ref<HTMLCanvasElement | null>(null)

/* ---------------- 环境判定 ---------------- */
const lowEnd = ref(false)
function detectLow() {
  if (props.quality === 'low') return true
  if (props.quality === 'high') return false
  const nav = navigator as Navigator & { deviceMemory?: number }
  const cores = nav.hardwareConcurrency || 4
  const mem = nav.deviceMemory || 4
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  return reduce || cores <= 2 || mem <= 2
}
lowEnd.value = detectLow()

/* ---------------- 绘制基础 ---------------- */
const TAU = Math.PI * 2
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v)
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
/** 落点曲线：末端速度趋零，超出目标约 5% 再回落 —— 轻微回弹 */
function easeOutBack(t: number) {
  const c1 = 1.16
  const c3 = c1 + 1
  const p = t - 1
  return 1 + c3 * p * p * p + c1 * p * p
}

interface Geo {
  w: number
  h: number
  baseTop: number
  baseH: number
  cellW: number
  pad: number
  radius: number
  iconSize: number
  labelSize: number
  labelY: number
}

let ctx: CanvasRenderingContext2D | null = null
let geo: Geo = {
  w: 0,
  h: 0,
  baseTop: 0,
  baseH: 0,
  cellW: 0,
  pad: 0,
  radius: 24,
  iconSize: 20,
  labelSize: 11,
  labelY: 0,
}
let dpr = 1
let noise: CanvasPattern | null = null

/* 状态：lens.x 永远是"当前真实位置"，动画只是把它往目标拉 */
const st = {
  x: 0,
  motion: null as null | { from: number; to: number; t0: number; dur: number },
  std: 0, // 已确认的入口
  preview: 0, // 拖动 / 悬停预览
  drag: null as null | { id: number; startX: number; startY: number; offset: number; moved: boolean },
  press: null as null | { i: number; t0: number; dur: number },
  spark: [] as { i: number; t0: number }[],
  /** 0 = 玻璃圆透镜，1 = 落定的黄瓷片 */
  morph: 0,
  /** 键盘/读屏焦点落在第几格（-1 表示没有） */
  focusAt: -1,
}
let raf = 0
let lastNow = 0
/** 帧耗时看门狗：低配机不靠 UA 猜，真跑起来掉帧就降档 */
const perf = { n: 0, sum: 0, done: false }
function watchdog(dt: number) {
  if (perf.done || lowEnd.value || dt <= 0 || dt > 220) return
  perf.n++
  perf.sum += dt
  if (perf.n < 36) return
  const avg = perf.sum / perf.n
  perf.n = 0
  perf.sum = 0
  if (avg > 24) {
    perf.done = true
    degrade()
  }
}
function degrade() {
  lowEnd.value = true
  noise = null
  st.spark.length = 0
  fit()
}
/** 邻居让位用的"慢半拍"位置：透镜已经到点了，邻居还在后头让 */
let lagX = 0

/* ---------------- 配色 ---------------- */
const palette = {
  ink: 'rgb(30,32,38)',
  inkSoft: 'rgba(58,62,72,0.74)',
  inkLabel: 'rgba(58,62,72,0.62)',
  inkOnTile: 'rgb(74,52,6)',
  tileA: '#FFFAE9',
  tileB: '#F9DFA1',
  tileC: '#E7BC61',
  tileEdge: 'rgba(255,255,255,0.78)',
  band: '0,113,227',
  shadow: '22,36,64',
}
function readTheme() {
  const dark = document.documentElement.dataset.theme === 'dark'
  palette.ink = dark ? 'rgb(246,246,248)' : 'rgb(30,32,38)'
  palette.inkSoft = dark ? 'rgba(238,238,242,0.76)' : 'rgba(58,62,72,0.74)'
  palette.inkLabel = dark ? 'rgba(238,238,242,0.6)' : 'rgba(58,62,72,0.62)'
  palette.inkOnTile = dark ? 'rgb(60,42,4)' : 'rgb(74,52,6)'
  palette.tileA = dark ? '#F3E3B8' : '#FFFAE9'
  palette.tileB = dark ? '#CFA860' : '#F9DFA1'
  palette.tileC = dark ? '#A57D34' : '#E7BC61'
  palette.tileEdge = dark ? 'rgba(255,255,255,0.5)' : 'rgba(255,255,255,0.78)'
}

/* ---------------- 尺寸 ---------------- */
let ro: ResizeObserver | null = null
function fit() {
  const host = wrap.value
  const c = cv.value
  if (!host || !c) return
  const rect = host.getBoundingClientRect()
  const w = Math.round(rect.width)
  const h = Math.round(rect.height)
  if (w < 60 || h < 32) return
  dpr = lowEnd.value ? 1 : Math.min(2, window.devicePixelRatio || 1)
  c.width = Math.round(w * dpr)
  c.height = Math.round(h * dpr)
  ctx = c.getContext('2d', { alpha: true })
  if (!ctx) return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

  const baseEl = host.querySelector<HTMLElement>('.lens-base')
  const baseH = Math.max(36, Math.round(baseEl ? baseEl.offsetHeight : h / 1.17))
  const baseTop = h - baseH
  // 底座是 pill，两端圆角会吃掉内容宽度：把入口收进"安全内边距"里排布
  const inset = Math.min(baseH * 0.52, w * 0.09)
  const cellW = (w - inset * 2) / Math.max(1, props.items.length)
  const radius = Math.max(10, Math.min(baseH * 0.4, cellW * 0.46))
  geo = {
    w,
    h,
    baseTop,
    baseH,
    cellW,
    pad: inset,
    radius,
    iconSize: clamp(baseH * 0.335, 17, 27),
    labelSize: clamp(baseH * 0.165, 10, 12.5),
    labelY: baseTop + baseH * 0.845,
  }
  st.x = clamp(st.x || cellX(st.std), cellX(0), cellX(Math.max(0, props.items.length - 1)))
  lagX = st.x
  noise = null
  buildNoise()
  ;(window as unknown as Record<string, unknown>).__lensState = () => ({
    x: Number(st.x.toFixed(1)),
    std: st.std,
    preview: st.preview,
    morph: Number(st.morph.toFixed(3)),
    sparks: st.spark.length,
    now: Math.round(performance.now()),
    uid: uid,
    raf: raf,
    chars: props.items.length,
  })
  ;(window as unknown as Record<string, unknown>).__lensGeo = () => ({
    ...geo,
    cvCss: `${cv.value?.clientWidth}x${cv.value?.clientHeight}`,
    cvBuf: `${cv.value?.width}x${cv.value?.height}`,
    morph: Number(st.morph.toFixed(3)),
  })
  request()
}

function cellX(i: number) {
  return geo.pad + geo.cellW * (i + 0.5)
}
/** 图标与透镜共用的中心线 */
function lensCY() {
  return geo.baseTop + geo.baseH * 0.38
}

function buildNoise() {
  if (lowEnd.value || !ctx) return
  const size = 64
  const off = document.createElement('canvas')
  off.width = off.height = size
  const o = off.getContext('2d')
  if (!o) return
  const img = o.createImageData(size, size)
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 214 + Math.random() * 41
    img.data[i] = v
    img.data[i + 1] = v
    img.data[i + 2] = v
    img.data[i + 3] = 14 + Math.random() * 16
  }
  o.putImageData(img, 0, 0)
  noise = ctx.createPattern(off, 'repeat')
}

/* ---------------- 图标 ---------------- */
const pathCache: Path2D[][] = []
function pathsFor(i: number) {
  if (!pathCache[i]) pathCache[i] = (props.items[i]?.paths ?? []).map((d) => new Path2D(d))
  return pathCache[i]!
}
/** 在 (x,y) 画 size 大小的图标；lw 是换算回 24 坐标前的屏幕线宽，保证缩放后线宽稳定 */
function strokeIcon(
  c: CanvasRenderingContext2D,
  i: number,
  x: number,
  y: number,
  size: number,
  lw: number,
  color: string,
  alpha = 1,
) {
  const k = size / 24
  c.save()
  // path 是 24×24 的绝对坐标，先挪半个图标宽，让 (x, y) 落在图标中心
  c.translate(x - size / 2, y - size / 2)
  c.scale(k, k)
  c.lineWidth = lw / k
  c.lineCap = 'round'
  c.lineJoin = 'round'
  c.globalAlpha = alpha
  c.strokeStyle = color
  for (const p of pathsFor(i)) c.stroke(p)
  c.restore()
}

/* ---------------- 音效 ---------------- */
let ac: AudioContext | null = null
function audio() {
  if (!props.sound) return null
  if (!ac) {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return null
    ac = new Ctor()
  }
  if (ac.state === 'suspended') void ac.resume()
  return ac
}
function ping(kind: 'tap' | 'tile') {
  const a = audio()
  if (!a) return
  const t = a.currentTime
  const g = a.createGain()
  g.connect(a.destination)
  if (kind === 'tap') {
    const o = a.createOscillator()
    o.type = 'sine'
    o.frequency.setValueAtTime(560, t)
    o.frequency.exponentialRampToValueAtTime(860, t + 0.07)
    g.gain.setValueAtTime(0.0001, t)
    g.gain.linearRampToValueAtTime(0.13, t + 0.012)
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16)
    o.connect(g)
    o.start(t)
    o.stop(t + 0.18)
  } else {
    const len = Math.round(a.sampleRate * 0.06)
    const buf = a.createBuffer(1, len, a.sampleRate)
    const ch = buf.getChannelData(0)
    for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3)
    const src = a.createBufferSource()
    src.buffer = buf
    const bp = a.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.value = 2400
    bp.Q.value = 0.9
    g.gain.setValueAtTime(0.1, t)
    src.connect(bp)
    bp.connect(g)
    src.start(t)
  }
}

/* ---------------- 动画队列 ---------------- */
function request() {
  if (raf) return
  raf = requestAnimationFrame(frame)
}

function commit(i: number, opts: { silent?: boolean } = {}) {
  const idx = clamp(Math.round(i), 0, props.items.length - 1)
  const now = performance.now()
  const prev = st.std
  st.std = idx
  st.preview = idx
  st.motion = { from: st.x, to: cellX(idx), t0: now, dur: 470 }
  // 途经项：短暂翻起再落下，形成"瓷片相继翻起"
  const span = Math.abs(idx - prev)
  if (span > 1 && !lowEnd.value) {
    for (let k = 0; k < props.items.length; k++) {
      if (k === idx || k === prev) continue
      const mid = idx > prev ? k > prev && k < idx : k > idx && k < prev
      if (mid) st.spark.push({ i: k, t0: now + 60 + 60 * Math.abs(k - prev) })
    }
  }
  if (!opts.silent) ping('tap')
  emit('update:modelValue', idx)
  emit('select', idx)
  request()
}

function repress(i: number) {
  st.press = { i, t0: performance.now(), dur: lowEnd.value ? 220 : 330 }
  ping('tap')
  emit('repress', i)
  request()
}

/* ---------------- 指针 ---------------- */
function localX(e: PointerEvent) {
  const host = wrap.value
  if (!host) return 0
  return e.clientX - host.getBoundingClientRect().left
}
function hitIndex(x: number) {
  return clamp(Math.floor((x - geo.pad) / Math.max(1, geo.cellW)), 0, props.items.length - 1)
}

function onDown(e: PointerEvent) {
  if (e.button !== undefined && e.button !== 0) return
  const x = localX(e)
  const id = hitIndex(x)
  st.drag = { id, startX: x, startY: e.clientY, offset: x - st.x, moved: false }
  st.motion = null // 手指接管：立刻停止惯性，从当前姿态继续
  ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
  st.press = { i: id, t0: performance.now(), dur: 260 }
  request()
}

function onMove(e: PointerEvent) {
  const d = st.drag
  if (!d) return
  const x = localX(e)
  if (!d.moved && Math.abs(x - d.startX) > 5) d.moved = true
  if (!d.moved) return
  const raw = clamp(x - d.offset, cellX(0) - 8, cellX(props.items.length - 1) + 8)
  // 软吸附：离落点越近吸得越实，拖起来不会在两格之间黏住
  st.x = lerp(raw, cellX(hitIndex(raw)), 0.2)
  const next = hitIndex(st.x)
  if (next !== st.preview) st.preview = next
  st.press = null
  request()
}

function onUp(e: PointerEvent) {
  const d = st.drag
  st.drag = null
  if (!d) return
  if (!d.moved) {
    if (d.id === st.std) repress(d.id)
    else commit(d.id)
    return
  }
  // 拖动结束：确认途经到的那个入口（松手才确认）
  commit(st.preview)
  void e
}

function onCancel() {
  st.drag = null
  st.motion = { from: st.x, to: cellX(st.std), t0: performance.now(), dur: 380 }
  request()
}

function onLeave() {
  if (st.drag) return
  if (st.preview !== st.std) {
    st.preview = st.std
    st.motion = { from: st.x, to: cellX(st.std), t0: performance.now(), dur: 340 }
    request()
  }
}

function onKey(e: KeyboardEvent) {
  const n = props.items.length
  let next = -1
  if (e.key === 'ArrowRight') next = st.std + 1
  else if (e.key === 'ArrowLeft') next = st.std - 1
  else if (e.key === 'Home') next = 0
  else if (e.key === 'End') next = n - 1
  else if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault()
    if (st.preview === st.std) repress(st.std)
    else commit(st.preview)
    return
  } else return
  e.preventDefault()
  commit(clamp(next, 0, n - 1))
}

/* ---------------- 帧 ---------------- */
function frame(now: number) {
  raf = 0
  let alive = false
  if (lastNow) watchdog(now - lastNow)
  lastNow = now
  const host = wrap.value
  if (host && (Math.abs(host.clientWidth - geo.w) > 1 || Math.abs(host.clientHeight - geo.h) > 1)) {
    fit()
    return
  }

  // 邻居让位滞后：选中项用真实位置（先响应），邻居用 lagX（稍后让）
  const lagDelta = st.x - lagX
  if (Math.abs(lagDelta) > 0.25) {
    lagX = lerp(lagX, st.x, lowEnd.value ? 0.55 : 0.26)
    alive = true
  } else lagX = st.x

  const m = st.motion
  if (m) {
    const p = clamp((now - m.t0) / m.dur, 0, 1)
    st.x = lerp(m.from, m.to, easeOutBack(p))
    if (p >= 1) {
      st.x = m.to
      st.motion = null
    } else alive = true
  }

  // 落定 → 玻璃圆变黄瓷片（指数逼近，不做跳变）
  const mt = morphTarget()
  if (Math.abs(mt - st.morph) > 0.004) {
    st.morph = lerp(st.morph, mt, 0.26)
    alive = true
  } else st.morph = mt

  const pr = st.press
  if (pr) {
    if (now - pr.t0 < pr.dur + 60) alive = true
    else st.press = null
  }

  if (st.spark.length) {
    st.spark = st.spark.filter((s) => now - s.t0 < 420)
    if (st.spark.length) alive = true
  }

  paint(now)
  if (alive) request()
}

function morphTarget() {
  if (!geo.w || st.drag || st.motion) return 0
  const d = Math.abs(st.x - cellX(focusIndex()))
  return clamp(1 - d / (geo.cellW * 0.24), 0, 1)
}

/* ---------------- 绘制 ---------------- */
function roundRectPath(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  begin = true,
) {
  const rr = Math.max(0.5, Math.min(r, w / 2, h / 2))
  if (begin) c.beginPath()
  else c.moveTo(x + rr, y)
  if (begin) c.moveTo(x + rr, y)
  c.arcTo(x + w, y, x + w, y + h, rr)
  c.arcTo(x + w, y + h, x, y + h, rr)
  c.arcTo(x, y + h, x, y, rr)
  c.arcTo(x, y, x + w, y, rr)
  c.closePath()
}

/** 透镜形状：m=0 是圆，m=1 是黄瓷片；挖洞与绘制共用，保证严丝合缝 */
function lensShape(cx: number, cy: number, R: number, m: number) {
  // 瓷片要"盖住图标还有余量"，所以比圆更宽更高；圆角和宽度同源插值，形变不跳
  const tw = Math.min(geo.cellW * 0.98, R * 3.02)
  const th = R * 1.26
  const sw = lerp(R * 2, tw, m)
  const sh = lerp(R * 2, th, m)
  const sr = lerp(R, Math.min(tw, th) * 0.46, m)
  return { x: cx - sw / 2, y: cy - sh / 2, w: sw, h: sh, r: sr }
}

function paint(now: number) {
  const c = ctx
  if (!c) return
  const { w, h, baseTop, baseH, radius } = geo
  c.clearRect(0, 0, w, h)

  const cx = st.x
  const cy = lensCY()
  const R = Math.max(8, radius)
  const m = clamp(st.morph, 0, 1)

  /* 1. 底座内的凹槽：让"磨砂台面"有一条可辨的轨道 */
  drawTrough(c, w, baseTop, baseH)
  drawBand(c, cx, R, w, baseTop, baseH)
  drawNeighborTiles(c, now)

  /* 2. 透镜投影（压在底座上） */
  drawLensShadow(c, cx, cy, R, m)

  /* 3. 底座图标 + 文字（把透镜形状整块挖掉，交给透镜重绘，避免双影） */
  const shape = lensShape(cx, cy, R, m)
  const holeIn = 4 * m
  c.save()
  c.beginPath()
  c.rect(0, 0, w, h)
  roundRectPath(
    c,
    shape.x + holeIn,
    shape.y + holeIn,
    Math.max(1, shape.w - holeIn * 2),
    Math.max(1, shape.h - holeIn * 2),
    Math.max(0.5, shape.r - holeIn),
    false,
  )
  c.closePath()
  c.clip('evenodd')
  for (let i = 0; i < props.items.length; i++) drawSlot(c, i, now)
  c.restore()

  /* 4. 透镜（落定后退化成黄瓷片） */
  drawLens(c, cx, cy, R, m, now)

  /* 5. 键盘焦点环：只在用 Tab 进来时出现，鼠标点不留框 */
  if (st.focusAt >= 0) drawFocusRing(c, st.focusAt, m)
}

function drawFocusRing(c: CanvasRenderingContext2D, i: number, m: number) {
  const { cellW, baseH } = geo
  const bw = cellW * 0.94
  const bh = baseH * 0.78
  const bx = cellX(i) - bw / 2
  const by = lensCY() - bh / 2
  c.save()
  roundRectPath(c, bx, by, bw, bh, Math.min(bh, bw) * 0.36)
  c.strokeStyle = m > 0.4 ? 'rgba(120,80,10,0.55)' : 'rgba(0,113,227,0.62)'
  c.lineWidth = 1.6
  c.stroke()
  c.restore()
}

function onSrClick(i: number) {
  if (i === st.std) repress(i)
  else commit(i)
}
function onSrFocus(i: number) {
  st.focusAt = i
  st.preview = i
  if (!st.drag && Math.abs(st.x - cellX(i)) > 0.5) {
    st.motion = { from: st.x, to: cellX(i), t0: performance.now(), dur: 320 }
  }
  request()
}
function onSrBlur() {
  st.focusAt = -1
  request()
}

function drawTrough(c: CanvasRenderingContext2D, w: number, baseTop: number, baseH: number) {
  const pad = Math.max(3, baseH * 0.09)
  const ty = baseTop + baseH * 0.05
  const th = baseH * 0.9
  roundRectPath(c, pad, ty, w - pad * 2, th, th / 2)
  const g = c.createLinearGradient(0, ty, 0, ty + th)
  g.addColorStop(0, 'rgba(28,42,72,0.12)')
  g.addColorStop(0.16, 'rgba(28,42,72,0.04)')
  g.addColorStop(0.62, 'rgba(255,255,255,0.06)')
  g.addColorStop(1, 'rgba(255,255,255,0.42)')
  c.fillStyle = g
  c.fill()
  // 内缘：上暗下亮，一条就够，多了像描边
  c.strokeStyle = 'rgba(255,255,255,0.26)'
  c.lineWidth = 1
  c.stroke()
}

function drawBand(c: CanvasRenderingContext2D, cx: number, R: number, w: number, baseTop: number, baseH: number) {
  if (lowEnd.value) return
  const pad = Math.max(3, baseH * 0.09)
  const ty = baseTop + baseH * 0.05
  const th = baseH * 0.9
  c.save()
  roundRectPath(c, pad, ty, w - pad * 2, th, th / 2)
  c.clip()
  // 光带跟着透镜走：一团暖光斜压在底座上，不横贯整条，免得两端被裁出断层
  const cxl = clamp(cx, pad + R * 0.9, w - pad - R * 0.9)
  const gw = Math.max(baseH * 1.9, R * 4.2)
  const gy = lensCY() + R * 0.62
  const gh = baseH * 0.62
  const g = c.createRadialGradient(cxl, gy, 0, cxl, gy, gw)
  g.addColorStop(0, 'rgba(233,186,95,0.34)')
  g.addColorStop(0.32, 'rgba(233,186,95,0.18)')
  g.addColorStop(0.66, 'rgba(233,186,95,0.06)')
  g.addColorStop(1, 'rgba(233,186,95,0)')
  c.save()
  c.translate(0, gy)
  c.scale(1, gh / gw)
  c.translate(0, -gy)
  c.fillStyle = g
  c.fillRect(0, gy - gw, w, gw * 2)
  c.restore()
  // 贴着底座上缘的一条细亮线，让光"打"在玻璃上
  const lg = c.createLinearGradient(cxl - gw * 0.6, 0, cxl + gw * 0.6, 0)
  lg.addColorStop(0, 'rgba(255,255,255,0)')
  lg.addColorStop(0.5, 'rgba(255,255,255,0.55)')
  lg.addColorStop(1, 'rgba(255,255,255,0)')
  c.fillStyle = lg
  c.fillRect(0, ty + 0.5, w, 1)
  c.restore()
}

/** 非焦点项的瓷片：拖动经过、切换途中短暂翻起 */
/** 途经项的小瓷片：透镜掠过时相继翻起，落回底座 */
function drawNeighborTiles(c: CanvasRenderingContext2D, now: number) {
  if (!st.spark.length) return
  const fi = focusIndex()
  for (const s of st.spark) {
    if (s.i === fi) continue
    const p = clamp((now - s.t0) / 320, 0, 1)
    const v = Math.sin(p * Math.PI) * 0.62
    if (v > 0.02) drawNeighborTile(c, s.i, v)
  }
}

function drawNeighborTile(c: CanvasRenderingContext2D, i: number, v: number) {
  const { cellW, baseH } = geo
  const cy = lensCY()
  const p = easeOutBack(clamp(v, 0, 1))
  const tw = Math.min(cellW * 0.6, baseH * 0.9)
  const th = baseH * 0.5
  const sy = clamp(0.08 + 0.92 * p, 0.08, 1.04)
  c.save()
  c.globalAlpha = clamp(0.3 + 0.7 * v, 0, 1)
  c.translate(cellX(i), cy)
  c.scale(1, sy)
  const g = c.createLinearGradient(0, -th / 2, 0, th / 2)
  g.addColorStop(0, palette.tileA)
  g.addColorStop(1, palette.tileC)
  c.fillStyle = g
  roundRectPath(c, -tw / 2, -th / 2, tw, th, Math.min(tw, th) * 0.32)
  c.fill()
  c.strokeStyle = palette.tileEdge
  c.lineWidth = 1
  c.stroke()
  c.restore()
}

function drawLensShadow(c: CanvasRenderingContext2D, cx: number, cy: number, R: number, m: number) {
  if (lowEnd.value) return
  const r = R * 1.25
  const squash = 0.46
  c.save()
  c.translate(cx, cy + R * 0.56)
  c.scale(1, squash)
  const g = c.createRadialGradient(0, 0, 0, 0, 0, r)
  g.addColorStop(0, `rgba(${palette.shadow},${0.3 * (1 - m * 0.4)})`)
  g.addColorStop(0.55, `rgba(${palette.shadow},${0.12 * (1 - m * 0.4)})`)
  g.addColorStop(1, `rgba(${palette.shadow},0)`)
  c.fillStyle = g
  c.beginPath()
  c.arc(0, 0, r, 0, TAU)
  c.fill()
  c.restore()
}

/** 口径：选中先响应（1.16），邻居按与透镜的距离轻微让位 */
function focusIndex() {
  return st.drag ? st.preview : st.std
}

function slotScale(i: number, now: number) {
  const active = i === focusIndex()
  let k = active ? 1.2 : 1
  const dist = Math.abs(cellX(i) - lagX) / Math.max(1, geo.cellW)
  const near = clamp(1 - dist, 0, 1)
  if (!active) k = 1 + near * near * 0.055 - (near > 0.3 ? 0.035 : 0)
  return k * pressFactor(i, now)
}

function pressFactor(i: number, now: number) {
  const pr = st.press
  if (!pr || pr.i !== i) return 1
  const p = clamp((now - pr.t0) / pr.dur, 0, 1)
  return 1 - 0.08 * Math.sin(p * Math.PI)
}

/** 一个入口的图标与文字；带 lens 时只画图标，位置按放大中心显式计算 */
function drawSlot(
  c: CanvasRenderingContext2D,
  i: number,
  now: number,
  lens?: { cx: number; cy: number; mag: number; m: number; j: number; R: number },
) {
  const active = i === focusIndex()
  const y = lensCY()

  if (lens) {
    // 命中格钉在透镜中心附近（留一点滑动感），其余往圆外推，形成"透过镜片看过去"的层次
    const ix =
      i === lens.j
        ? lens.cx + clamp((cellX(i) - lens.cx) * 0.5, -lens.R * 0.26, lens.R * 0.26)
        : lens.cx + (cellX(i) - lens.cx) * 2.3
    const iy = lens.cy
    const size = geo.iconSize * lerp(lens.mag, 1.22, lens.m) * pressFactor(i, now)
    // 线宽不乘放大倍数 —— 放大镜下线不跟着变粗
    const strong = active || i === lens.j
    strokeIcon(c, i, ix, iy, size, active ? 2.05 : strong ? 1.85 : 1.62, active ? tileInk(lens.m) : strong ? palette.ink : palette.inkSoft, strong ? 1 : 0.9)
    return
  }

  const s = slotScale(i, now)
  strokeIcon(
    c,
    i,
    cellX(i),
    y,
    geo.iconSize * s,
    active ? 2.05 : 1.62,
    active ? palette.ink : palette.inkSoft,
    active ? 1 : 0.92,
  )

  // 文字
  c.save()
  c.font = `${active ? 650 : 500} ${active ? geo.labelSize * 1.04 : geo.labelSize}px -apple-system, "PingFang SC", "Microsoft YaHei", system-ui, sans-serif`
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.fillStyle = active ? palette.ink : palette.inkLabel
  c.fillText(props.items[i]?.label ?? '', cellX(i), geo.labelY)
  c.restore()

  const badge = props.items[i]?.badge
  if (badge && badge > 0) drawBadge(c, cellX(i) + geo.iconSize * 0.62, y - geo.iconSize * 0.58, badge)
}

/** 瓷面上图标要更深一点（琥珀墨） */
function tileInk(m: number) {
  if (m < 0.02) return palette.ink
  const a = parseColor(palette.ink)
  const b = parseColor(palette.inkOnTile)
  if (!a || !b) return palette.ink
  return `rgb(${Math.round(lerp(a[0], b[0], m))},${Math.round(lerp(a[1], b[1], m))},${Math.round(lerp(a[2], b[2], m))})`
}
function parseColor(v: string): [number, number, number] | null {
  const m = v.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/)
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
}

function drawBadge(c: CanvasRenderingContext2D, x: number, y: number, n: number) {
  const r = clamp(geo.baseH * 0.1, 5, 8)
  c.save()
  c.fillStyle = '#FF3B30'
  c.beginPath()
  c.arc(x, y, r, 0, TAU)
  c.fill()
  c.fillStyle = '#fff'
  c.font = `600 ${Math.round(r * 1.3)}px -apple-system, system-ui, sans-serif`
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.fillText(n > 99 ? '99+' : String(n), x, y + 0.5)
  c.restore()
}

/**
 * 透镜本体。m = 0 玻璃圆（折射、放大图标）；m = 1 黄瓷片（落定）。
 * 形状、圆角、底色、高光、边缘全按 m 插值，所以看起来是"圆变瓷片"而不是两个东西叠着。
 */
function drawLens(c: CanvasRenderingContext2D, cx: number, cy: number, R: number, m: number, now: number) {
  const shape = lensShape(cx, cy, R, m)
  const { x: sx, y: sy0, w: sw, h: sh, r: sr } = shape
  const mag = lerp(1.55, 1.18, m)

  c.save()
  roundRectPath(c, sx, sy0, sw, sh, sr)
  c.clip()

  // 底：玻璃（白冷调）与瓷（暖黄）交叉
  if (m < 0.99) {
    const glass = c.createRadialGradient(cx - R * 0.34, cy - R * 0.38, R * 0.06, cx, cy, R * 1.12)
    glass.addColorStop(0, 'rgba(255,255,255,0.98)')
    glass.addColorStop(0.52, 'rgba(252,253,255,0.93)')
    glass.addColorStop(1, 'rgba(236,241,249,0.9)')
    c.globalAlpha = 1 - m * 0.96
    c.fillStyle = glass
    c.fillRect(sx, sy0, sw, sh)
  }
  if (m > 0.01) {
    const tile = c.createLinearGradient(0, cy - sh / 2, 0, cy + sh / 2)
    tile.addColorStop(0, palette.tileA)
    tile.addColorStop(0.48, palette.tileB)
    tile.addColorStop(1, palette.tileC)
    c.globalAlpha = m
    c.fillStyle = tile
    c.fillRect(sx, sy0, sw, sh)
  }
  c.globalAlpha = 1

  if (noise) {
    c.globalAlpha = 0.34 * (1 - m)
    c.fillStyle = noise
    c.fillRect(sx, sy0, sw, sh)
    c.globalAlpha = 1
  }

  // 镜内图标：以透镜中心为放大中心显式重绘
  const j = clamp(Math.round((cx - geo.pad) / geo.cellW - 0.5), 0, props.items.length - 1)
  const i0 = clamp(j - 1, 0, props.items.length - 1)
  const i1 = clamp(j + 1, 0, props.items.length - 1)
  for (let i = i0; i <= i1; i++) drawSlot(c, i, now, { cx, cy, mag, m, j, R })

  // 瓷面：上缘釉光 + 斜向釉线 + 下缘厚度，三层叠出一片真瓷片
  if (m > 0.01) {
    const gloss = c.createLinearGradient(0, cy - sh / 2, 0, cy + sh * 0.08)
    gloss.addColorStop(0, `rgba(255,255,255,${0.52 * m})`)
    gloss.addColorStop(1, 'rgba(255,255,255,0)')
    c.fillStyle = gloss
    roundRectPath(c, sx, sy0, sw, sh * 0.52, sr)
    c.fill()

    const diag = c.createLinearGradient(sx, sy0, sx + sw, sy0 + sh)
    diag.addColorStop(0, `rgba(255,255,255,${0.3 * m})`)
    diag.addColorStop(0.26, 'rgba(255,255,255,0)')
    diag.addColorStop(0.76, 'rgba(255,255,255,0)')
    diag.addColorStop(1, `rgba(255,255,255,${0.16 * m})`)
    c.fillStyle = diag
    c.fillRect(sx, sy0, sw, sh)

    const thick = c.createLinearGradient(0, sy0 + sh * 0.68, 0, sy0 + sh)
    thick.addColorStop(0, 'rgba(120,80,10,0)')
    thick.addColorStop(1, `rgba(120,80,10,${0.24 * m})`)
    c.fillStyle = thick
    c.fillRect(sx, sy0 + sh * 0.66, sw, sh * 0.34)
  }

  // 镜面冷光 + 边缘折射圈（玻璃态）
  if (m < 0.98) {
    const spec = c.createLinearGradient(cx, cy - R, cx, cy + R * 0.15)
    spec.addColorStop(0, `rgba(255,255,255,${0.5 * (1 - m)})`)
    spec.addColorStop(0.4, 'rgba(255,255,255,0)')
    c.fillStyle = spec
    c.fillRect(sx, sy0, sw, sh * 0.7)

    if (!lowEnd.value) {
      const rim = c.createRadialGradient(cx, cy, R * 0.58, cx, cy, R)
      rim.addColorStop(0, 'rgba(255,255,255,0)')
      rim.addColorStop(0.6, `rgba(120,140,175,${0.1 * (1 - m)})`)
      rim.addColorStop(0.87, `rgba(255,255,255,${0.24 * (1 - m)})`)
      rim.addColorStop(1, `rgba(255,255,255,${0.8 * (1 - m)})`)
      c.fillStyle = rim
      c.fillRect(sx, sy0, sw, sh)
    }
  }
  c.restore()

  // 轮廓：玻璃态是亮环，瓷态是白瓷边（别太白，太白像贴纸）+ 一圈暖暗边压住
  c.save()
  roundRectPath(c, sx + 0.5, sy0 + 0.5, sw - 1, sh - 1, Math.max(0.5, sr - 0.5))
  c.strokeStyle = `rgba(255,255,255,${0.88 - 0.56 * m})`
  c.lineWidth = 1.2
  c.stroke()
  if (m > 0.02) {
    roundRectPath(c, sx - 0.4, sy0 - 0.4, sw + 0.8, sh + 0.8, sr + 0.4)
    c.strokeStyle = `rgba(150,104,20,${0.16 * m})`
    c.lineWidth = 1
    c.stroke()
  }
  c.restore()

  if (m < 0.6 && !lowEnd.value) {
    // 外圈极细暗边：让玻璃有厚度，不至于糊在底座上
    c.save()
    c.beginPath()
    c.arc(cx, cy, Math.max(1, R + 0.4), 0, TAU)
    c.strokeStyle = `rgba(24,38,64,${0.1 * (1 - m / 0.6)})`
    c.lineWidth = 1
    c.stroke()
    c.restore()

    // 顶部球面高光弧（一小段，别画满）
    c.save()
    c.beginPath()
    c.arc(cx, cy, Math.max(1, R - 2.6), Math.PI * 1.2, Math.PI * 1.8)
    c.strokeStyle = `rgba(255,255,255,${0.95 * (1 - m / 0.6)})`
    c.lineWidth = 2.2
    c.lineCap = 'round'
    c.stroke()
    c.restore()

    // 色散：左下冷、右上暖，极淡
    c.save()
    c.beginPath()
    c.arc(cx, cy, Math.max(1, R - 1.4), Math.PI * 0.55, Math.PI * 0.95)
    c.strokeStyle = `rgba(90,160,255,${0.2 * (1 - m / 0.6)})`
    c.lineWidth = 1.4
    c.stroke()
    c.beginPath()
    c.arc(cx, cy, Math.max(1, R - 1.4), Math.PI * 1.55, Math.PI * 1.95)
    c.strokeStyle = `rgba(255,180,120,${0.18 * (1 - m / 0.6)})`
    c.stroke()
    c.restore()
  }

  // 按压波纹：再点同一项时从瓷面轮廓散开一圈就收，形状同源，不会冒出底座
  const pr = st.press
  if (pr && pr.i === focusIndex()) {
    const p = clamp((now - pr.t0) / (pr.dur + 120), 0, 1)
    if (p < 1) {
      const k = 1 + p * 0.16
      c.save()
      roundRectPath(c, cx - (sw / 2) * k, cy - (sh / 2) * k, sw * k, sh * k, sr * k)
      c.globalAlpha = (1 - p) * 0.32
      c.strokeStyle = 'rgba(214,166,74,0.95)'
      c.lineWidth = 1.5
      c.stroke()
      c.restore()
    }
  }
}

/* ---------------- 生命周期 ---------------- */
const stdIndex = computed(() => clamp(props.modelValue, 0, props.items.length - 1))
const previewStd = computed(() => clamp(st.preview, 0, props.items.length - 1))

function tabDomId(i: number) {
  return `lens-tab-${i}`
}

watch(
  () => props.modelValue,
  (v) => {
    const idx = clamp(v, 0, props.items.length - 1)
    if (idx !== st.std) commit(idx, { silent: true })
  },
)

// 画质档位变了要真生效：重新判定 + 重设画布分辨率，不能只换个按钮高亮
watch(
  () => props.quality,
  () => {
    lowEnd.value = detectLow()
    noise = null
    st.spark.length = 0
    fit()
  },
)

watch(
  () => props.items.length,
  () => {
    pathCache.length = 0
    fit()
  },
)

let mo: MutationObserver | null = null

onMounted(() => {
  readTheme()
  st.x = 0
  fit()
  ro = new ResizeObserver(() => fit())
  if (wrap.value) ro.observe(wrap.value)
  mo = new MutationObserver(() => {
    readTheme()
    request()
  })
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  request()
})

onBeforeUnmount(() => {
  ro?.disconnect()
  mo?.disconnect()
  if (raf) cancelAnimationFrame(raf)
  raf = 0
  ac?.close().catch(() => {})
  ac = null
})
</script>

<template>
  <div
    ref="wrap"
    class="lens-nav"
    :class="[lowEnd ? 'is-low' : '']"
    role="tablist"
    aria-label="主要功能"
    tabindex="0"
    :aria-activedescendant="tabDomId(previewStd)"
    @keydown="onKey"
    @pointerdown="onDown"
    @pointermove="onMove"
    @pointerup="onUp"
    @pointercancel="onCancel"
    @pointerleave="onLeave"
  >
    <div class="lens-base" aria-hidden="true"></div>
    <canvas ref="cv" class="lens-cv" aria-hidden="true"></canvas>
    <div class="lens-sr">
      <button
        v-for="(it, i) in items"
        :id="tabDomId(i)"
        :key="i"
        type="button"
        role="tab"
        class="lens-sr-btn"
        :aria-selected="i === stdIndex"
        :aria-label="it.badge ? `${it.label}，${it.badge} 条待处理` : it.label"
        @click="onSrClick(i)"
        @focus="onSrFocus(i)"
        @blur="onSrBlur()"
      >
        {{ it.label }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.lens-nav {
  position: relative;
  width: 100%;
  --lens-base-h: clamp(62px, 16.5vw, 76px);
  /* 底座高度 + 顶部给透镜凸出留的余量（0.17 倍） */
  height: calc(var(--lens-base-h) * 1.17);
  touch-action: pan-y;
  user-select: none;
  -webkit-user-select: none;
  -webkit-tap-highlight-color: transparent;
  outline: none;
  contain: layout paint;
}
.lens-nav:focus-visible .lens-base {
  box-shadow:
    0 0 0 2px var(--accent, #0071e3),
    var(--lg-sh2, 0 16px 36px -22px rgba(18, 32, 64, 0.42));
}

.lens-base {
  position: absolute;
  inset-inline: 0;
  bottom: 0;
  height: var(--lens-base-h);
  border-radius: 999px;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.84), rgba(246, 248, 252, 0.72));
  -webkit-backdrop-filter: blur(26px) saturate(1.9);
  backdrop-filter: blur(26px) saturate(1.9);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.96),
    inset 0 -1px 0 rgba(255, 255, 255, 0.5),
    0 0 0 0.5px rgba(12, 24, 48, 0.12),
    0 18px 40px -18px rgba(18, 32, 64, 0.46);
}
/* 不支持背景模糊的设备：退回实色，别留半透明脏底 */
@supports not ((backdrop-filter: blur(2px)) or (-webkit-backdrop-filter: blur(2px))) {
  .lens-base {
    background: rgba(250, 250, 253, 0.97);
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.96),
      0 0 0 0.5px rgba(12, 24, 48, 0.12),
      0 18px 40px -18px rgba(18, 32, 64, 0.46);
  }
}
.is-low .lens-base {
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
  background: rgba(250, 250, 253, 0.96);
}

.lens-cv {
  position: absolute;
  inset: 0;
  display: block;
  /* canvas 的 width/height 属性会被当成 presentational hint 参与布局，
     高 DPR 下会把元素按像素尺寸撑爆，必须用 CSS 压回容器大小 */
  width: 100% !important;
  height: 100% !important;
  pointer-events: none;
}

.lens-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.lens-sr-btn {
  display: block;
  width: 1px;
  height: 1px;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
}
</style>

<!-- 深色：必须放在非 scoped 块里。Vue 对 `:global(...) .cls` 这种组合会编译坏，
     规则会挂到 html 上，底座反而拿不到样式。 -->
<style>
[data-theme='dark'] .lens-base {
  background: linear-gradient(180deg, rgba(48, 48, 54, 0.9), rgba(22, 22, 26, 0.84));
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.16),
    inset 0 -1px 0 rgba(255, 255, 255, 0.07),
    0 0 0 0.5px rgba(255, 255, 255, 0.1),
    0 18px 40px -20px rgba(0, 0, 0, 0.72);
}
[data-theme='dark'] .lens-nav.is-low .lens-base {
  background: rgba(30, 30, 34, 0.96);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.12),
    0 0 0 0.5px rgba(255, 255, 255, 0.1),
    0 18px 40px -20px rgba(0, 0, 0, 0.72);
}
</style>
