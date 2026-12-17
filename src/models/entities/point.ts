// 点位明细：弱电项目的「米数」——勘察一次录入，任务 / 报价 / 验收都共用
import type { BaseEntity } from './base'

/** 弱电系统分类 */
export type PointSystem = 'cctv' | 'access' | 'alarm' | 'network' | 'audio' | 'parking' | 'room' | 'other'

/** 点位状态 */
export type PointStatus = 'planned' | 'installed' | 'accepted'

/** 现场点位：一个点位一行（同型号同位置可合并数量） */
export interface ProjectPoint extends BaseEntity {
  projectId: string
  /** 来源勘察记录（可空：后期补录） */
  surveyId?: string
  /** 所属系统 */
  system: PointSystem
  /** 点位编号，例如 CAM-1F-01 */
  code?: string
  /** 点位名称，例如 1F 大堂球机 */
  name: string
  /** 位置：楼栋 / 楼层 / 房间 */
  location?: string
  /** 数量 */
  quantity: number
  /** 单位 */
  unit?: string
  /** 设备型号要求 */
  deviceSpec?: string
  /** 线缆规格（网线 / 电源线 / 光纤） */
  wireSpec?: string
  /** 预估线长（米） */
  cableLength?: number
  status: PointStatus
  remark?: string
}

/** 系统分类中文名 */
export const POINT_SYSTEM_LABEL: Record<PointSystem, string> = {
  cctv: '视频监控',
  access: '门禁',
  alarm: '报警',
  network: '网络',
  audio: '广播',
  parking: '停车',
  room: '机房',
  other: '其他',
}

export const POINT_STATUS_LABEL: Record<PointStatus, string> = {
  planned: '待安装',
  installed: '已安装',
  accepted: '已验收',
}