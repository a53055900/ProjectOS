/**
 * HEIC/HEIF 服务端转码 + 通用缩略图（r201）
 *
 * 手机默认拍 HEIC：安卓/Chrome 里 <img> 显示不出来，列表缩略图更是空白。
 * 这里在上传落地前把 HEIC 解成 JPEG（纯 JS，无原生依赖，容器里可直接跑），
 * 并顺手生成一张长边 640 的缩略图，列表页用它，省流量也不再「上传了没图标」。
 */
import { createRequire } from 'node:module'

/**
 * 取一个 require：
 *  - 开发/测试（ESM，tsx/vitest）走 createRequire(import.meta.url)
 *  - 生产（esbuild 打成 cjs）没有 import.meta.url，直接用 CJS 的 require
 * 早先写死 createRequire(import.meta.url)，打包成 cjs 后 import.meta 变成空对象，
 * createRequire(undefined) 直接抛 ERR_INVALID_ARG_VALUE，整个服务起不来。
 */
const load: NodeRequire = (() => {
  try {
    const r = createRequire(import.meta.url)
    if (typeof r === 'function') return r
  } catch {
    /* cjs 产物里 import.meta.url 不存在，落到下面 */
  }
  return require
})()

/** 懒加载：只有真的遇到图片时才把 wasm 解码器读进来 */
let heicDecode: ((o: { buffer: Buffer }) => Promise<{ width: number; height: number; data: Uint8ClampedArray }>) | null = null
let jpegLib: {
  decode: (b: Buffer, o?: { useTArray?: boolean }) => { width: number; height: number; data: Uint8Array }
  encode: (i: { data: Uint8Array | Buffer; width: number; height: number }, q: number) => { data: Buffer }
} | null = null

function libs() {
  if (!heicDecode) heicDecode = load('heic-decode')
  if (!jpegLib) jpegLib = load('jpeg-js')
  return { heicDecode: heicDecode!, jpegLib: jpegLib! }
}

const HEIC_EXT = new Set(['.heic', '.heif', '.hif'])
const HEIC_MIME = new Set(['image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence'])

export function isHeic(name: string, mime: string): boolean {
  const ext = (name.match(/\.[A-Za-z0-9]+$/) || [''])[0].toLowerCase()
  return HEIC_MIME.has((mime || '').toLowerCase()) || HEIC_EXT.has(ext)
}

/** 最长边限制：手机原图 4000+ 像素，存下来没必要，列表和打印都用不到 */
const MAX_EDGE = 2560
const THUMB_EDGE = 640

type Raw = { width: number; height: number; data: Uint8Array }

/** 双线性降采样：比最近邻干净，纯 JS 在 2500px 图上约几十毫秒 */
function resize(src: Raw, maxEdge: number): Raw {
  const scale = Math.min(1, maxEdge / Math.max(src.width, src.height))
  if (scale >= 1) return src
  const w = Math.max(1, Math.round(src.width * scale))
  const h = Math.max(1, Math.round(src.height * scale))
  const out = new Uint8Array(w * h * 4)
  const xr = src.width / w
  const yr = src.height / h
  for (let y = 0; y < h; y++) {
    const sy = Math.min(src.height - 1, (y + 0.5) * yr - 0.5)
    const y0 = Math.max(0, Math.floor(sy))
    const y1 = Math.min(src.height - 1, y0 + 1)
    const fy = sy - y0
    for (let x = 0; x < w; x++) {
      const sx = Math.min(src.width - 1, (x + 0.5) * xr - 0.5)
      const x0 = Math.max(0, Math.floor(sx))
      const x1 = Math.min(src.width - 1, x0 + 1)
      const fx = sx - x0
      const i00 = (y0 * src.width + x0) * 4
      const i10 = (y0 * src.width + x1) * 4
      const i01 = (y1 * src.width + x0) * 4
      const i11 = (y1 * src.width + x1) * 4
      const o = (y * w + x) * 4
      for (let c = 0; c < 4; c++) {
        const top = src.data[i00 + c] * (1 - fx) + src.data[i10 + c] * fx
        const bot = src.data[i01 + c] * (1 - fx) + src.data[i11 + c] * fx
        out[o + c] = Math.round(top * (1 - fy) + bot * fy)
      }
    }
  }
  return { width: w, height: h, data: out }
}

/** HEIC → JPEG（顺带把超长边压到 2560） */
export async function heicToJpeg(buf: Buffer): Promise<{ data: Buffer; width: number; height: number }> {
  const { heicDecode: decode, jpegLib: jpeg } = libs()
  const img = await decode({ buffer: buf })
  const raw: Raw = { width: img.width, height: img.height, data: new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength) }
  const sized = resize(raw, MAX_EDGE)
  const out = jpeg.encode({ data: Buffer.from(sized.data), width: sized.width, height: sized.height }, 82)
  return { data: Buffer.from(out.data), width: sized.width, height: sized.height }
}

/** JPEG → 缩略图；非 JPEG 返回 null（PNG 等先用原图，不强求） */
export function makeThumb(jpegBuf: Buffer, maxEdge = THUMB_EDGE): Buffer | null {
  try {
    const { jpegLib: jpeg } = libs()
    const img = jpeg.decode(jpegBuf, { useTArray: true })
    if (!img || !img.width) return null
    const sized = resize({ width: img.width, height: img.height, data: img.data }, maxEdge)
    if (sized.width === img.width && sized.height === img.height && jpegBuf.length < 200 * 1024) return null
    const out = jpeg.encode({ data: Buffer.from(sized.data), width: sized.width, height: sized.height }, 72)
    return Buffer.from(out.data)
  } catch {
    return null
  }
}

export function isJpeg(name: string, mime: string): boolean {
  const ext = (name.match(/\.[A-Za-z0-9]+$/) || [''])[0].toLowerCase()
  return (mime || '').toLowerCase() === 'image/jpeg' || ['.jpg', '.jpeg'].includes(ext)
}

/** PNG 解码器：懒加载，只有真的上传 PNG 才读进来 */
let pngLib: { PNG: { sync: { read: (b: Buffer) => { width: number; height: number; data: Buffer } } } } | null = null
function pngjs() {
  if (!pngLib) pngLib = load('pngjs') as typeof pngLib
  return pngLib!
}

/**
 * 通用缩略图（r207）：JPEG 走 jpeg-js，PNG 走 pngjs，统一输出 JPEG 缩略图。
 * 之前只有 JPEG 能出缩略图，手机截图 / 设计导出的 PNG 一律退回原图，
 * 相册列表里就是几 MB 的大图，滚动明显卡。
 */
export function makeThumbOf(buf: Buffer, extOrMime: string, maxEdge = THUMB_EDGE): Buffer | null {
  const kind = String(extOrMime || '').toLowerCase()
  const isPng = kind === 'png' || kind === '.png' || kind === 'image/png'
  if (isPng) {
    try {
      const { jpegLib: jpeg } = libs()
      const img = pngjs().PNG.sync.read(buf)
      if (!img || !img.width) return null
      // pngjs 给的是 RGBA，转 RGB 再交给 jpeg 编码（丢弃 alpha，缩略图不需要透明）
      const rgb = new Uint8Array(img.width * img.height * 3)
      for (let i = 0, j = 0; i < img.data.length; i += 4, j += 3) {
        rgb[j] = img.data[i]!
        rgb[j + 1] = img.data[i + 1]!
        rgb[j + 2] = img.data[i + 2]!
      }
      const sized = resize({ width: img.width, height: img.height, data: rgb }, maxEdge)
      const out = jpeg.encode({ data: Buffer.from(sized.data), width: sized.width, height: sized.height }, 72)
      return Buffer.from(out.data)
    } catch {
      return null
    }
  }
  return makeThumb(buf, maxEdge)
}

export function isPng(mime: string, ext: string): boolean {
  return (mime || '').toLowerCase() === 'image/png' || ext.toLowerCase() === '.png'
}
