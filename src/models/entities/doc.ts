// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
import type { BaseEntity } from './base'

/* ============================== 资料 / 附件 ============================== */

export type DocCategory =
  | 'contract'
  | 'tech'
  | 'construction'
  | 'survey'
  | 'deviceList'
  | 'materialList'
  | 'topology'
  | 'ipTable'
  | 'log'
  | 'debug'
  | 'acceptance'
  | 'training'
  | 'aftersale'
  | 'other'

export interface ProjectDoc extends BaseEntity {
  projectId: string
  name: string
  category: DocCategory
  /** Blobs 表中的文件 id */
  fileId?: string
  size: number
  mime?: string
  uploadedBy?: string
  uploadedAt: string
  version?: string
  remark?: string
}

export type PhotoCategory = 'before' | 'during' | 'after' | 'device' | 'issue' | 'acceptance'

export interface Photo extends BaseEntity {
  projectId: string
  name: string
  category: PhotoCategory
  /** Blobs 表中的文件 id */
  fileId: string
  date: string
  employeeId?: string
  taskId?: string
  size: number
  remark?: string
  /** 拍摄/上传定位：纬度（WGS84），没取到就是空 */
  latitude?: number
  /** 拍摄/上传定位：经度（WGS84） */
  longitude?: number
  /** 水平精度（米） */
  accuracy?: number
}

/** 二进制大对象（图片 / 附件）：统一存 IndexedDB Blob */
export interface BlobRecord {
  id: string
  name: string
  mime: string
  size: number
  blob: Blob
  createdAt: string
}
