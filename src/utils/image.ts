/**
 * 图片小工具：上传前在浏览器本地压缩，避免把几 MB 的原图直接塞进服务端。
 * 只用于头像这类小图；现场照片走 photoService 的原图逻辑。
 */

export const AVATAR_MAX_BYTES = 5 * 1024 * 1024
export const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/bmp']

export function isAvatarFile(file: File): boolean {
  if (file.type && AVATAR_TYPES.includes(file.type)) return true
  return /\.(jpe?g|png|webp|gif|bmp)$/i.test(file.name)
}

function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('图片无法解析，换一张试试'))
    }
    img.src = url
  })
}

/**
 * 居中裁成正方形并缩放到 size×size，输出 JPEG。
 * 这样头像在任何尺寸下都不会变形，单张通常 20–40KB。
 */
export async function makeAvatarBlob(file: File, size = 256): Promise<Blob> {
  const img = await loadImage(file)
  const side = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height)
  if (!side) throw new Error('图片尺寸异常，换一张试试')
  const sx = ((img.naturalWidth || img.width) - side) / 2
  const sy = ((img.naturalHeight || img.height) - side) / 2

  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) return file
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size)

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88))
  return blob ?? file
}