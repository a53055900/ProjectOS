import { db } from '@/database'
import { createRepository } from './base'
import { deleteBlob, saveBlob } from '@/database/blob'
import type { ProjectDoc } from '@/models'
import { cmpText } from '@/utils/sort'

const docRepo = createRepository<ProjectDoc>(db.docs, 'doc')

export const docService = {
  ...docRepo,

  async byProject(projectId: string): Promise<ProjectDoc[]> {
    const list = await db.docs.where('projectId').equals(projectId).toArray()
    return list.sort((a, b) => cmpText(b.uploadedAt, a.uploadedAt))
  },

  /** 上传资料：先存 Blob，再写记录 */
  async upload(projectId: string, file: File, category: ProjectDoc['category'], uploader?: string) {
    const fileId = await saveBlob(file)
    return docRepo.create({
      projectId,
      name: file.name,
      category,
      fileId,
      size: file.size,
      mime: file.type,
      uploadedBy: uploader,
      uploadedAt: new Date().toISOString().slice(0, 10),
    } as Omit<ProjectDoc, 'id' | 'createdAt' | 'updatedAt'>)
  },

  async removeDoc(id: string): Promise<void> {
    const d = await docRepo.get(id)
    if (d?.fileId) await deleteBlob(d.fileId)
    await docRepo.remove(id)
  },
}

/** 照片服务已拆分到独立模块，此处再导出保持旧引用可用 */
export { photoService } from './photoService'
