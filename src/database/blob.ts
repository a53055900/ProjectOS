import { db } from './db'
import { remoteBlobHeaders, remoteBlobUrl, remoteThumbUrl, uploadRemoteBlob } from '@/data/remote'
import { fetchWithRetry } from '@/data/connection'
import { uid } from '@/utils'
import type { BlobRecord } from '@/models'

/** 保存二进制文件（图片 / 附件）到 IndexedDB */
export async function saveBlob(file: File | Blob, name?: string): Promise<string> {
  if (typeof window !== 'undefined' && db.name === 'server') {
    const uploaded = await uploadRemoteBlob(file, name ?? (file as File).name ?? 'unnamed')
    return uploaded.id
  }
  const id = uid('file')
  const fname = name ?? (file as File).name ?? 'unnamed'
  const rec: BlobRecord = {
    id,
    name: fname,
    mime: file.type || 'application/octet-stream',
    size: file.size,
    blob: file,
    createdAt: new Date().toISOString(),
  }
  await db.blobs.put(rec)
  return id
}

/** 统一取文件的二进制内容：本地读 IndexedDB，服务器模式走 /blobs 接口 */
export async function fetchBlob(id?: string): Promise<{ blob: Blob; mime: string; name?: string } | undefined> {
  if (!id) return undefined
  if (typeof window !== 'undefined' && db.name === 'server') {
    try {
      const response = await fetchWithRetry(remoteBlobUrl(id), {
        credentials: 'same-origin',
        headers: remoteBlobHeaders(),
      }, { timeoutMs: 30_000, retries: 1 })
      if (!response.ok) return undefined
      const blob = await response.blob()
      return { blob, mime: blob.type || 'application/octet-stream' }
    } catch {
      return undefined
    }
  }
  const rec = await db.blobs.get(id)
  if (!rec) return undefined
  return { blob: rec.blob, mime: rec.mime || 'application/octet-stream', name: rec.name }
}

export async function getBlob(id?: string): Promise<BlobRecord | undefined> {
  if (!id) return undefined
  if (typeof window !== 'undefined' && db.name === 'server') return undefined
  return db.blobs.get(id)
}

export async function deleteBlob(id?: string): Promise<void> {
  if (!id) return
  revokeUrl(id)
  if (db.name !== 'server') await db.blobs.delete(id)
}

/* --------------------- 内存中的 ObjectURL 缓存 --------------------- */

const urlCache = new Map<string, string>()

export function objectUrl(id?: string): string | undefined {
  return id ? urlCache.get(id) : undefined
}

/**
 * 异步获取可展示的图片地址（带缓存）。
 * variant='thumb' 用服务端 640px 缩略图；'full' 用原图。
 * 服务端模式直接返回接口地址，让浏览器自己缓存——以前是把整张图 fetch 成
 * objectURL 塞进内存，一屏 30 张手机照片能把标签页撑到几百 MB。
 */
export async function resolveUrl(id?: string, variant: 'thumb' | 'full' = 'thumb'): Promise<string | undefined> {
  if (!id) return undefined
  const key = variant === 'thumb' ? id : `${id}:full`
  if (typeof window !== 'undefined' && db.name === 'server') {
    const cachedRemote = urlCache.get(key)
    if (cachedRemote) return cachedRemote
    const url = variant === 'thumb' ? remoteThumbUrl(id) : remoteBlobUrl(id)
    urlCache.set(key, url)
    return url
  }
  const cached = urlCache.get(key)
  if (cached) return cached
  const rec = await db.blobs.get(id)
  if (!rec) return undefined
  const url = URL.createObjectURL(rec.blob)
  urlCache.set(key, url)
  return url
}

export function revokeUrl(id: string) {
  for (const key of [id, `${id}:full`]) {
    const url = urlCache.get(key)
    if (url) {
      // 服务端模式存的是接口地址，不是 blob: URL，不能 revoke
      if (url.startsWith('blob:')) URL.revokeObjectURL(url)
      urlCache.delete(key)
    }
  }
}

export function clearUrlCache() {
  urlCache.forEach((u) => URL.revokeObjectURL(u))
  urlCache.clear()
}

/** 生成一个占位图片（纯本地绘制，无网络请求），用于演示数据 */
export function makePlaceholderImage(text: string, hue: number, w = 800, h = 600): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  const g = ctx.createLinearGradient(0, 0, w, h)
  g.addColorStop(0, `hsl(${hue}, 34%, 26%)`)
  g.addColorStop(0.55, `hsl(${(hue + 28) % 360}, 30%, 17%)`)
  g.addColorStop(1, `hsl(${(hue + 60) % 360}, 26%, 11%)`)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, w, h)

  // 玻璃网格装饰
  ctx.strokeStyle = 'rgba(255,255,255,0.06)'
  ctx.lineWidth = 1
  for (let x = 0; x < w; x += 40) {
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, h)
    ctx.stroke()
  }
  for (let y = 0; y < h; y += 40) {
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(w, y)
    ctx.stroke()
  }
  // 光斑
  const r = ctx.createRadialGradient(w * 0.78, h * 0.2, 10, w * 0.78, h * 0.2, w * 0.5)
  r.addColorStop(0, `hsla(${hue + 30}, 90%, 70%, 0.30)`)
  r.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = r
  ctx.fillRect(0, 0, w, h)

  ctx.fillStyle = 'rgba(255,255,255,0.9)'
  ctx.font = `600 ${Math.round(h * 0.075)}px -apple-system, "PingFang SC", sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, w / 2, h / 2)

  ctx.fillStyle = 'rgba(255,255,255,0.42)'
  ctx.font = `400 ${Math.round(h * 0.038)}px -apple-system, "PingFang SC", sans-serif`
  ctx.fillText('弱电项目工作台 · 施工现场', w / 2, h / 2 + h * 0.1)

  return new Promise<Blob>((resolve) => {
    canvas.toBlob((b) => resolve(b ?? new Blob([], { type: 'image/jpeg' })), 'image/jpeg', 0.86)
  })
}
