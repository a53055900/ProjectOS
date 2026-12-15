// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
import type { BaseEntity } from './base'

/* ============================== 设备 ============================== */

/** P1-4：补全设备生命周期状态（到货 / 已配置 / 已验收） */
export type DeviceStatus =
  | 'ordered'
  | 'arrived'
  | 'stock'
  | 'configured'
  | 'installed'
  | 'debugging'
  | 'accepted'
  | 'fault'
  | 'scrapped'

export interface Device extends BaseEntity {
  code: string
  name: string
  brand: string
  model: string
  serial?: string
  stockLocation?: string
  lastStockDoc?: string
  mac?: string
  ip?: string
  projectId?: string
  location?: string
  installDate?: string
  installerId?: string
  status: DeviceStatus
  warrantyUntil?: string
  price: number
  category: string
  remark?: string
  /* ---- 生命周期时间戳（P0-5 设备四率 / P1-4） ---- */
  arrivedAt?: string
  configuredAt?: string
  debuggedAt?: string
  acceptedAt?: string
  /** 所属系统（监控系统 / 门禁系统 / 网络系统…） */
  system?: string
  /** 关联 BOM 条目 */
  bomItemId?: string
  /** 关联物料（设备类物料 serialized=true 时，台账条数必须等于库存数量） */
  materialId?: string
  /** 供应商 */
  supplierId?: string
  /** 采购单 */
  orderId?: string
  /** MAC 地址（真实字段，与 mac 含义相同，保留一处即可） */
  macAddress?: string
}
