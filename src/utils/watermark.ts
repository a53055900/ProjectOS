/**
 * 施工照片水印
 *
 * 为什么把字烙进像素而不是写 EXIF：
 * 微信 / 钉钉 / QQ 转发图片时会剥掉 EXIF，甲方在手机上看到的就只剩一张"没来源的照片"。
 * 隐蔽工程验收、材料进场、整改回复这几类照片，一旦没有时间与项目归属，事后很难自证。
 *
 * 实现上把「压缩」和「水印」合并成一次 canvas 绘制，避免二次编解码（手机端省一半内存与耗时）。
 */

export const WATERMARK_STORAGE_KEY = 'projectos.watermark.enabled'

/** 水印默认开启：需要关掉时在拍照面板里手动关，选择会记住 */
export function isWatermarkEnabled(): boolean {
  try {
    return localStorage.getItem(WATERMARK_STORAGE_KEY) !== '0'
  } catch {
    return true
  }
}

export function setWatermarkEnabled(on: boolean): void {
  try {
    localStorage.setItem(WATERMARK_STORAGE_KEY, on ? '1' : '0')
  } catch {
    /* 隐私模式下不可写，忽略即可，下次仍按默认开启 */
  }
}

export interface WatermarkOptions {
  /** 长边上限，默认 1920（一线手机 4G 上传友好） */
  maxEdge?: number
  /** JPEG 质量，默认 0.82 */
  quality?: number
}

/** HEIC 解不开时给用户的指引：不要说「上传失败」，要说清楚怎么改设置 */
export const HEIC_HINT = '这张照片是 HEIC 格式，当前浏览器解不开。请在手机「相机 → 格式」里选「兼容性最佳」，或先把照片存成 JPG 再上传。'

/**
 * 生成带水印的图片文件。
 * - 非图片原样返回
 * - HEIC/HEIF 不再静默放过：以前是原样上传，结果存进去一张打不开的图，
 *   用户看到的是「上传成功但没图」。现在先尝试解码（Safari 能解）并转成 JPEG，
 *   解不开就抛出可读提示，宁可当场拦住，也不留一张坏图在库里。
 * - 文字用 maxWidth 压缩绘制而不是换行，保证多行水印不会溢出画布
 */
export async function watermarkImage(file: File, lines: string[], opts: WatermarkOptions = {}): Promise<File> {
  const { maxEdge = 1920, quality = 0.82 } = opts
  if (!file.type.startsWith('image/')) return file
  const isHeic = /heic|heif/i.test(file.type) || /\.(heic|heif)$/i.test(file.name)

  const clean = lines.map((s) => s.trim()).filter(Boolean)
  if (!clean.length) return file

  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height))
    const width = Math.round(bitmap.width * scale)
    const height = Math.round(bitmap.height * scale)
    if (width < 2 || height < 2) return file

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) return file

    ctx.drawImage(bitmap, 0, 0, width, height)
    bitmap.close?.()

    const fontSize = Math.max(13, Math.min(34, Math.round(width * 0.021)))
    const pad = Math.round(fontSize * 0.9)
    const lineHeight = Math.round(fontSize * 1.5)
    const blockHeight = clean.length * lineHeight + pad * 2
    const fadeHeight = Math.min(height, blockHeight + Math.round(fontSize * 2.4))

    // 底部渐隐黑条：亮照片（白墙、天空）上也能看清白字
    const grad = ctx.createLinearGradient(0, height - fadeHeight, 0, height)
    grad.addColorStop(0, 'rgba(0,0,0,0)')
    grad.addColorStop(0.55, 'rgba(0,0,0,0.42)')
    grad.addColorStop(1, 'rgba(0,0,0,0.68)')
    ctx.fillStyle = grad
    ctx.fillRect(0, height - fadeHeight, width, fadeHeight)

    ctx.font = `600 ${fontSize}px system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`
    ctx.textBaseline = 'top'
    ctx.textAlign = 'left'
    ctx.fillStyle = 'rgba(255,255,255,0.96)'
    ctx.shadowColor = 'rgba(0,0,0,0.6)'
    ctx.shadowBlur = Math.round(fontSize * 0.35)
    ctx.shadowOffsetY = 1

    const startY = height - blockHeight + pad
    clean.forEach((text, i) => {
      ctx.fillText(text, pad, startY + i * lineHeight, width - pad * 2)
    })

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
    if (!blob) return file

    const name = file.name.replace(/\.\w+$/, '') || 'photo'
    return new File([blob], `${name}.jpg`, { type: 'image/jpeg', lastModified: Date.now() })
  } catch {
    // HEIC/HEIF 解不开时不能原样放过：存进去就是一张打不开的图。
    // 当场拦住并告诉用户怎么改，比留下坏数据好。
    if (isHeic) throw new Error(HEIC_HINT)
    // 其他格式（内存不足 / 罕见编码）仍按原图上传，不耽误干活
    return file
  }
}