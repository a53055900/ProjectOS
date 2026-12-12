/**
 * 图片压缩（上传前）
 * 现场用手机拍转账回单，一张动辄 3–8MB，弱网传半天还容易超时。
 * 这里在浏览器里缩到长边 1600px、压到 300KB 以内再上传，肉眼仍看得清金额与印章。
 * 只处理位图；PDF、GIF、SVG 原样返回。
 */

export interface CompressResult {
  file: File
  /** 是否真的压过（没过阈值就是原文件） */
  compressed: boolean
  fromBytes: number
  toBytes: number
}

const defaultOpts = { maxBytes: 300 * 1024, maxSide: 1600 }

function rename(name: string, ext: string): string {
  const base = name.replace(/\.[^.]+$/, '')
  return `${base}.${ext}`
}

async function decode(file: File): Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file)
      return {
        width: bmp.width,
        height: bmp.height,
        draw: (ctx, w, h) => ctx.drawImage(bmp, 0, 0, w, h),
      }
    } catch {
      /* 部分浏览器 / HEIC 不支持，退回到 <img> 解码 */
    }
  }
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('这张图浏览器解不开'))
      el.src = url
    })
    return {
      width: img.naturalWidth,
      height: img.naturalHeight,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
    }
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 5000)
  }
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('压缩失败'))), type, quality)
  })
}

export async function compressImage(file: File, opts: Partial<typeof defaultOpts> = {}): Promise<CompressResult> {
  const { maxBytes, maxSide } = { ...defaultOpts, ...opts }
  const raw: CompressResult = { file, compressed: false, fromBytes: file.size, toBytes: file.size }
  if (!file.type.startsWith('image/')) return raw
  if (/svg|gif/i.test(file.type)) return raw

  let decoded: Awaited<ReturnType<typeof decode>>
  try {
    decoded = await decode(file)
  } catch {
    return raw
  }

  const scale = Math.min(1, maxSide / Math.max(decoded.width, decoded.height))
  // 尺寸与体积都在范围内，不折腾画质
  if (scale >= 1 && file.size <= maxBytes) return raw

  let side = scale
  let quality = 0.86
  for (let round = 0; round < 3; round += 1) {
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(decoded.width * side))
    canvas.height = Math.max(1, Math.round(decoded.height * side))
    const ctx = canvas.getContext('2d')
    if (!ctx) return raw
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    decoded.draw(ctx, canvas.width, canvas.height)

    let blob = await toBlob(canvas, 'image/jpeg', quality)
    while (blob.size > maxBytes && quality > 0.5) {
      quality -= 0.1
      blob = await toBlob(canvas, 'image/jpeg', quality)
    }
    if (blob.size <= maxBytes) {
      const out = new File([blob], rename(file.name, 'jpg'), { type: 'image/jpeg', lastModified: Date.now() })
      // 压完反而更大就别用了
      if (out.size >= file.size) return raw
      return { file: out, compressed: true, fromBytes: file.size, toBytes: out.size }
    }
    side *= 0.8
    quality = 0.8
  }
  return raw
}

export function kb(n: number): string {
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`
}