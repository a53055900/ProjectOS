import type { BaseEntity } from './base'

/** 签到类型：上班 / 下班 / 补签 */
export type CheckInKind = 'in' | 'out' | 'patch'

/**
 * 现场签到记录。
 * 定位与照片时间戳以拍摄时刻为准（服务端不可信时以本机时间为准，前端展示时会标注设备时间）。
 */
export interface CheckIn extends BaseEntity {
  employeeId: string
  kind: CheckInKind
  /** 归属项目，可空（外出办事无项目） */
  projectId?: string
  /** 业务日期 YYYY-MM-DD */
  date: string
  /** 打卡时刻 ISO */
  at: string
  latitude: number
  longitude: number
  /** GPS 精度（米） */
  accuracy?: number
  /** 逆地理地址，取不到时退化为坐标文本 */
  address?: string
  /** 现场照片（Blobs 表 id） */
  photoId?: string
  /** 备注（外出事由） */
  remark?: string
  /** 设备信息，便于排查异常打卡 */
  device?: string
}
