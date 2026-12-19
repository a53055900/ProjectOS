import Dexie, { type Table } from 'dexie'
import { photoService } from '@/services/photoService'
import { reportService } from '@/services/reportService'
import { costService } from '@/services/costService'
import { checkInService } from '@/services/checkinService'
import { uid } from '@/utils'
import type { DailyReport, Photo } from '@/models'

/**
 * 现场兜底队列（弱网 / 断网）
 *
 * 服务端适配层是「远程优先」，断网时写接口会直接失败。一线在工地常见的情况是：
 * 拍完照发现没信号、交日报时网断了。这里用独立的本地 IndexedDB 存一份待上传队列，
 * 联网后由 QuickDock 统一 flush，先落库再上传，避免一线白填。
 *
 * 与主数据库（db）分开：主库在浏览器里是远程表适配器，不适合存二进制。
 */

export type OutboxKind = 'photo' | 'report' | 'cost' | 'checkin'

export interface OutboxItem {
  id: string
  kind: OutboxKind
  /** 照片：projectId / category / remark / date / employeeId；日报：完整提交体 */
  payload: Record<string, unknown>
  /** 照片二进制 */
  file?: Blob
  fileName?: string
  createdAt: string
  tries: number
  lastError?: string
}

class FieldQueueDB extends Dexie {
  outbox!: Table<OutboxItem, string>
  constructor() {
    super('projectos-field')
    this.version(1).stores({ outbox: 'id, kind, createdAt' })
  }
}

export const fieldDb = new FieldQueueDB()

export async function enqueuePhoto(file: File, meta: Omit<Photo, 'id' | 'createdAt' | 'updatedAt' | 'fileId' | 'name' | 'size'>): Promise<string> {
  const id = uid('oq')
  await fieldDb.outbox.add({
    id,
    kind: 'photo',
    payload: { ...meta },
    file,
    fileName: file.name,
    createdAt: new Date().toISOString(),
    tries: 0,
  })
  return id
}

export async function enqueueReport(body: Omit<DailyReport, 'id' | 'createdAt' | 'updatedAt'>): Promise<string> {
  const id = uid('oq')
  await fieldDb.outbox.add({
    id,
    kind: 'report',
    payload: { ...body },
    createdAt: new Date().toISOString(),
    tries: 0,
  })
  return id
}

export async function enqueueCost(payload: Record<string, unknown>): Promise<string> {
  const id = uid('oq')
  await fieldDb.outbox.add({
    id,
    kind: 'cost',
    payload: { ...payload },
    createdAt: new Date().toISOString(),
    tries: 0,
  })
  return id
}

/**
 * 签到入队。
 *
 * 工地经常没信号：现场点了签到、定位和照片都在手上了，网络传不上去。
 * 直接丢一条打卡记录比"让人回办公室补签"更接近事实，所以断网时先落本地队列。
 * 注意 payload 里的 at / latitude / longitude 是**点击时刻**的值，不是补传时刻，
 * 补传后时间与坐标不会漂移。
 */
export async function enqueueCheckin(payload: Record<string, unknown>): Promise<string> {
  const id = uid('oq')
  await fieldDb.outbox.add({
    id,
    kind: 'checkin',
    payload: { ...payload },
    createdAt: new Date().toISOString(),
    tries: 0,
  })
  return id
}

export async function pendingItems(): Promise<OutboxItem[]> {
  return fieldDb.outbox.orderBy('createdAt').toArray()
}

export async function pendingCount(): Promise<number> {
  return fieldDb.outbox.count()
}

export async function clearQueue(): Promise<void> {
  await fieldDb.outbox.clear()
}

export interface FlushResult {
  done: number
  failed: number
  errors: string[]
}

/** 逐条补传；失败的保留在队列里，下次再试 */
export async function flushQueue(): Promise<FlushResult> {
  const items = await pendingItems()
  let done = 0
  const errors: string[] = []
  for (const it of items) {
    try {
      if (it.kind === 'photo' && it.file) {
        await photoService.upload(
          String(it.payload.projectId),
          new File([it.file], it.fileName ?? 'photo.jpg', { type: it.file.type || 'image/jpeg' }),
          it.payload.category as Photo['category'],
          {
            date: String(it.payload.date ?? ''),
            employeeId: it.payload.employeeId as string | undefined,
            remark: it.payload.remark as string | undefined,
            lat: it.payload.lat as number | undefined,
            lng: it.payload.lng as number | undefined,
            accuracy: it.payload.accuracy as number | undefined,
          },
        )
      } else if (it.kind === 'report') {
        await reportService.create(it.payload as unknown as Omit<DailyReport, 'id' | 'createdAt' | 'updatedAt'>)
      } else if (it.kind === 'cost') {
        await costService.create(it.payload as never)
      } else if (it.kind === 'checkin') {
        await checkInService.create(it.payload as never)
      }
      await fieldDb.outbox.delete(it.id)
      done += 1
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      const KIND_LABEL: Record<OutboxKind, string> = { photo: '照片', report: '日报', cost: '成本', checkin: '签到' }
      errors.push(`${KIND_LABEL[it.kind] ?? it.kind}：${message}`)
      await fieldDb.outbox.update(it.id, { tries: it.tries + 1, lastError: message })
    }
  }
  return { done, failed: items.length - done, errors }
}

/** 图片压缩：长边 1920、JPEG 0.82，落在 1MB 以内（一线手机 4G 上传友好） */
export async function compressImage(file: File, maxEdge = 1920, quality = 0.82): Promise<File> {
  if (!file.type.startsWith('image/')) return file
  const isHeic = /heic|heif/i.test(file.type) || /\.(heic|heif)$/i.test(file.name)
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height))
    if (scale >= 0.92 && file.size < 800 * 1024) return file
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    const ctx = canvas.getContext('2d')
    if (!ctx) return file
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
    if (!blob) return file
    return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' })
  } catch {
    // HEIC 这类浏览器解不开的格式不再静默放过：存进去就是一张打不开的图
    if (isHeic) throw new Error('这张照片是 HEIC 格式，当前浏览器解不开。请在手机「相机 → 格式」里选「兼容性最佳」，或先转成 JPG 再上传。')
    return file
  }
}