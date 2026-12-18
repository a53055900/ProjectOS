// 运维中心实体（并入自「运维杂记」工具包的能力）
import type { BaseEntity } from './base'

/* ============================== IP 地址台账 ============================== */

export type IpStatus = 'free' | 'used' | 'reserved' | 'conflict' | 'offline'

export interface OpsIpRecord extends BaseEntity {
  projectId: string
  /** IPv4 地址，唯一键之一（同项目内不允许重复） */
  ip: string
  deviceName: string
  /** 资产编号 */
  assetNo?: string
  /** 使用人 / 责任人 */
  owner?: string
  vlan?: string
  /** 网段，如 192.168.10.0/24 */
  subnet?: string
  deviceType?: string
  status: IpStatus
  /** 登记 / 启用日期 */
  applyDate?: string
  mac?: string
  gateway?: string
  /** 上联交换机 */
  switchName?: string
  switchPort?: string
  /** 设备登录密码（密文） */
  secret?: string
  remark?: string
}

/* ============================== 密码库 ============================== */

export interface OpsCredential extends BaseEntity {
  projectId?: string
  deviceName: string
  category: string
  address?: string
  username?: string
  /** 密文（见 utils/secretBox） */
  secret?: string
  note?: string
  /** 最近改密时间 */
  rotatedAt?: string
}

/* ============================== 便签 / 笔记 ============================== */

export interface OpsNote extends BaseEntity {
  projectId?: string
  title: string
  content: string
  /** 卡片色：default / amber / teal / violet / rose */
  color: string
  pinned: boolean
  /** 桌面便签（常驻悬浮） */
  desktopPin: boolean
}

/* ============================== 图纸算量 ============================== */

export interface OpsDrawing extends BaseEntity {
  projectId: string
  name: string
  /** 图片文件 id（blobs） */
  fileId: string
  fileName?: string
  /** 原图像素尺寸 */
  width: number
  height: number
  /** 比例尺：图上 scalePx 像素 = 实际 scaleM 米 */
  scalePx: number
  scaleM: number
  /** 损耗率 % */
  wastePercent: number
  /** 每箱米数（网线 305m/箱） */
  boxMeters: number
  note?: string
}

export type PathKind = '网线' | '光纤' | '桥架' | '其他'

export interface PathPoint {
  x: number
  y: number
}

/** 图纸上的设备点位（图例符号）：从「运维杂记」的 drawing_symbols 并入 */
export interface OpsDrawingSymbol extends BaseEntity {
  drawingId: string
  /** 所属系统：视频监控 / 门禁 / 网络 / 报警 / 广播 / 其他 */
  system: string
  /** 符号编码，对应 SYMBOL_LIB 里的 code，用于统计口径稳定 */
  code: string
  /** 显示名称（可改成现场编号，如「球机-03」） */
  name: string
  /** 原图像素坐标 */
  x: number
  y: number
  /** 旋转角度（0/90/180/270），只影响显示 */
  rotation?: number
  remark?: string
}

export interface OpsDrawingPath extends BaseEntity {
  drawingId: string
  kind: PathKind
  name: string
  /** 折线点（原图像素坐标） */
  points: PathPoint[]
  color: string
  /** 图上像素长度（自动计算） */
  lengthPx: number
  /** 折算实际米数 */
  lengthM: number
}