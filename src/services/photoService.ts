import { db } from '@/database'
import { deleteBlob, saveBlob } from '@/database/blob'
import { createRepository } from './base'
import { isWatermarkEnabled, watermarkImage } from '@/utils/watermark'
import { ensureLocation, formatGeoLine, type GeoPoint } from '@/utils/geo'
import { getStoredServerSession } from '@/data/serverSession'
import type { Photo } from '@/models'
import { cmpText } from '@/utils/sort'

const repo = createRepository<Photo>(db.photos, 'pho')

/**
 * 读当前操作人姓名：优先设置里的「操作人」，其次服务端登录账号。
 * 管理员默认没有 operatorName，不兜底的话水印里就少一行"谁传的"，事后追责会缺角。
 */
async function currentOperator(): Promise<string> {
  try {
    const row = (await db.settings.get('app')) as { value?: { operatorName?: string } } | undefined
    const fromSettings = row?.value?.operatorName?.trim()
    if (fromSettings) return fromSettings
  } catch {
    /* 读不到设置就往下走 */
  }
  const session = getStoredServerSession() as { username?: string } | null
  return session?.username?.trim() ?? ''
}

/**
 * 定位：调用方传来就用（拍照那一刻的坐标最准），没传就现取。
 * 取不到不阻塞上传 —— 现场地库里没信号也要能把照片传上去。
 */
async function resolveGeo(meta: { lat?: number; lng?: number; accuracy?: number }): Promise<GeoPoint | null> {
  if (typeof meta.lat === 'number' && typeof meta.lng === 'number' && Number.isFinite(meta.lat) && Number.isFinite(meta.lng)) {
    if (!(meta.lat === 0 && meta.lng === 0)) {
      return { lat: meta.lat, lng: meta.lng, accuracy: meta.accuracy, at: Date.now() }
    }
  }
  return ensureLocation()
}

export const photoService = {
  ...repo,

  async byProject(projectId: string): Promise<Photo[]> {
    const list = await db.photos.where('projectId').equals(projectId).toArray()
    return list.sort((a, b) => cmpText(b.date, a.date))
  },

  async byCategory(category: Photo['category']): Promise<Photo[]> {
    return db.photos.where('category').equals(category).toArray()
  },

  /**
   * 上传施工照片：先加水印（可选）→ 存 Blob → 写记录。
   * 水印在这里统一做，现场抽屉 / 照片页 / 项目详情 / 离线补传四个入口自动都带上。
   */
  async upload(
    projectId: string,
    file: File,
    category: Photo['category'],
    meta: {
      date?: string
      employeeId?: string
      taskId?: string
      remark?: string
      lat?: number
      lng?: number
      accuracy?: number
    } = {},
  ) {
    const date = meta.date ?? new Date().toISOString().slice(0, 10)
    let payload = file
    let watermarkNote: string | undefined
    // 定位无论水印开不开都要取：水印只是画在像素上，记录里的坐标是可检索的元数据
    const point: GeoPoint | null = await resolveGeo(meta)

    if (isWatermarkEnabled()) {
      const project = await db.projects.get(projectId)
      const operator = await currentOperator()
      const clock = new Date()
      const time = `${String(clock.getHours()).padStart(2, '0')}:${String(clock.getMinutes()).padStart(2, '0')}`
      const lines = [
        project?.name ? `项目：${project.name}` : '',
        `${date} ${time}`,
        operator ? `上传：${operator}` : '',
        formatGeoLine(point),
      ]
      const stamped = await watermarkImage(file, lines)
      if (stamped !== file && stamped.size > 0) {
        payload = stamped
        watermarkNote = lines.filter(Boolean).join(' · ')
      }
    }

    const fileId = await saveBlob(payload)
    return repo.create({
      projectId,
      name: payload.name,
      category,
      fileId,
      date,
      employeeId: meta.employeeId,
      taskId: meta.taskId,
      size: payload.size,
      remark: meta.remark?.trim() || watermarkNote,
      // 定位同时落到记录上：图片被转发压缩后像素里的字会糊，记录里的坐标不会
      latitude: point?.lat,
      longitude: point?.lng,
      accuracy: point?.accuracy,
    } as Omit<Photo, 'id' | 'createdAt' | 'updatedAt'>)
  },

  /** 删除照片：同时清理 Blob，避免 IndexedDB 残留 */
  async removePhoto(id: string): Promise<void> {
    const p = await repo.get(id)
    if (p?.fileId) await deleteBlob(p.fileId)
    await repo.remove(id)
  },
}