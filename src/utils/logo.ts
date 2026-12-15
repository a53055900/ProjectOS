/** Logo 落库上限：设置对象随单据一起同步，太大每次保存都在传整张图 */
export const LOGO_MAX_BYTES = 200 * 1024
/** 打印时表头 logo 约 40mm 宽，480px 已接近 300dpi，再大只是徒增体积 */
export const LOGO_MAX_SIDE = 480

/**
 * 等比缩放到最长边不超过 maxSide。宽高非法时返回 1×1，避免调用方算出 0 画不出图。
 */
export function fitLogoSize(width: number, height: number, maxSide = LOGO_MAX_SIDE) {
  const w = Math.max(1, Math.round(width || 0))
  const h = Math.max(1, Math.round(height || 0))
  const longest = Math.max(w, h)
  if (longest <= maxSide) return { width: w, height: h, scale: 1 }
  const scale = maxSide / longest
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)), scale }
}

/** 只接受图片 data URL：设置里存的就是这串，渲染时不发外链请求 */
export function isImageDataUrl(value?: string | null): boolean {
  return typeof value === 'string' && /^data:image\/(png|jpe?g|webp|svg\+xml);base64,/i.test(value)
}

/** 粗略估算 data URL 的字节数（base64 每 4 字符 3 字节） */
export function dataUrlBytes(value?: string | null): number {
  if (!value) return 0
  const comma = value.indexOf(',')
  const b64 = comma >= 0 ? value.slice(comma + 1) : ''
  return Math.floor((b64.length * 3) / 4)
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}