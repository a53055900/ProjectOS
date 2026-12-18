/**
 * 电子签章（公章）处理工具
 *
 * 现场拍/扫出来的章几乎都是「白底红字」，直接贴到单据上会把签字栏和表格线糊掉，
 * 所以入库前做一次「去白底」：按像素里绿/蓝通道的最小值推算红色浓度，
 * 白底（三通道都高）→ 全透明；章体（红高、绿蓝低）→ 不透明；边缘抗锯齿像素 → 半透明。
 *
 * 尺寸上限与 logo 同一思路：设置对象随单据同步，太大每次保存都在传整张图。
 */
import { dataUrlBytes } from './logo'

/** 签章落库上限（data URL 字节） */
export const SEAL_MAX_BYTES = 300 * 1024
/** 打印约 38mm 宽，600px 已够 300dpi */
export const SEAL_MAX_SIDE = 600

/** 逐级降档的边长，超限就再小一档 */
const SIDES = [600, 520, 440, 360, 300]

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('这不是能识别的图片文件'))
    img.src = src
  })
}

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('图片读取失败'))
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.readAsDataURL(file)
  })
}

/**
 * 去白底：alpha 由「绿、蓝通道的最小值」决定。
 * 纯白 (255,255,255) → 0；纯红 (190,30,40) → 接近 255；浅红边缘 → 半透明。
 * 再乘一个 1.15 的增益，让细笔画（扫描偏淡的部分）不至于被打成半消失。
 */
function knockoutWhite(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const img = ctx.getImageData(0, 0, w, h)
  const d = img.data
  for (let i = 0; i < d.length; i += 4) {
    const g = d[i + 1]!
    const b = d[i + 2]!
    const srcA = d[i + 3]!
    const m = Math.min(g, b)
    // 原图本身已经是透明底时，绝不能把透明像素当「白底」处理：
    // 透明像素读出来是 (0,0,0,0)，只看 RGB 会算成「深色不透明」，整张图变黑。
    let a = srcA < 8 ? 0 : Math.round((255 - m) * 1.15)
    if (a !== 0) a = Math.min(a, srcA)
    if (a <= 6) a = 0
    else if (a > 250) a = Math.min(255, a)
    // 半透明像素提一点饱和度，避免边缘发灰
    if (a > 0 && a < 255) {
      const boost = Math.min(255, d[i]! + 20)
      d[i] = boost
    }
    d[i + 3] = a
  }
  ctx.putImageData(img, 0, 0)
}

/** 把用户选的图转成「透明底 + 限尺寸 + 限体积」的签章 data URL */
export async function fileToSealDataUrl(file: Blob): Promise<{ dataUrl: string; width: number; height: number }> {
  const raw = await readAsDataUrl(file)
  const img = await loadImage(raw)
  const natural = Math.max(img.naturalWidth, img.naturalHeight) || 1

  for (const side of SIDES) {
    const scale = Math.min(1, side / natural)
    const width = Math.max(1, Math.round(img.naturalWidth * scale))
    const height = Math.max(1, Math.round(img.naturalHeight * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error('当前浏览器不支持图片处理')
    ctx.clearRect(0, 0, width, height)
    ctx.drawImage(img, 0, 0, width, height)
    knockoutWhite(ctx, width, height)
    const dataUrl = canvas.toDataURL('image/png')
    if (dataUrlBytes(dataUrl) <= SEAL_MAX_BYTES) return { dataUrl, width, height }
    if (Math.min(img.naturalWidth, img.naturalHeight) <= 1) break
  }
  throw new Error('签章图片太复杂，压缩到 300px 仍超 300KB，请换一张更清晰的章图（纯白底、单色章）')
}

/** 兼容旧数据：只认图片 data URL，避免设置里塞外链 */
export function isSealDataUrl(value?: string | null): boolean {
  return typeof value === 'string' && /^data:image\/(png|webp);base64,/i.test(value)
}