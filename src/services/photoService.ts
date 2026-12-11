import { db } from '@/database'
import { deleteBlob, saveBlob } from '@/database/blob'
import { createRepository } from './base'
import type { Photo } from '@/models'

const repo = createRepository<Photo>(db.photos, 'pho')

export const photoService = {
  ...repo,

  async byProject(projectId: string): Promise<Photo[]> {
    const list = await db.photos.where('projectId').equals(projectId).toArray()
    return list.sort((a, b) => b.date.localeCompare(a.date))
  },

  async byCategory(category: Photo['category']): Promise<Photo[]> {
    return db.photos.where('category').equals(category).toArray()
  },

  /** 上传施工照片：先存 Blob，再写记录 */
  async upload(
    projectId: string,
    file: File,
    category: Photo['category'],
    meta: { date?: string; employeeId?: string; taskId?: string } = {},
  ) {
    const fileId = await saveBlob(file)
    return repo.create({
      projectId,
      name: file.name,
      category,
      fileId,
      date: meta.date ?? new Date().toISOString().slice(0, 10),
      employeeId: meta.employeeId,
      taskId: meta.taskId,
      size: file.size,
    } as Omit<Photo, 'id' | 'createdAt' | 'updatedAt'>)
  },

  /** 删除照片：同时清理 Blob，避免 IndexedDB 残留 */
  async removePhoto(id: string): Promise<void> {
    const p = await repo.get(id)
    if (p?.fileId) await deleteBlob(p.fileId)
    await repo.remove(id)
  },
}
