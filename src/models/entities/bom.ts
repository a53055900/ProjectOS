// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
import type { BaseEntity } from './base'

/* ============================== BOM 计划清单（P0-5） ============================== */

export type BomKind = 'device' | 'material'

export interface BomItem extends BaseEntity {
  projectId: string
  kind: BomKind
  name: string
  brand?: string
  model?: string
  spec?: string
  unit: string
  /** 计划数量 —— 一切「率」的分母 */
  planQty: number
  planPrice: number
  /** 已到货 / 已安装 / 已调试 / 已验收（自动回写） */
  arrivedQty: number
  installedQty: number
  debuggedQty: number
  acceptedQty: number
  /** 关联物料 id（材料类） */
  materialId?: string
  supplierId?: string
  /** 是否关键设备（采购风险预警用） */
  critical: boolean
  remark?: string
}
