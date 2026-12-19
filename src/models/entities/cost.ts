// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
import type { BaseEntity } from './base'

/* ============================== 成本 ============================== */

/** P1-16：补「外包」成本分类 */
export type CostCategory =
  | 'material'
  | 'labor'
  | 'device'
  | 'tool'
  | 'subcontract'
  | 'travel'
  | 'lodging'
  | 'transport'
  | 'other'

/** 成本来源类型，用于数据血缘下钻 */
export type CostSourceType =
  | 'stockTx'
  | 'report'
  | 'device'
  | 'ticket'
  | 'purchase'
  | 'change'
  | 'issue'
  | 'tool'
  /** 分包用工的付款记录（laborEntries.type === '付款'） */
  | 'laborEntry'
  /** 采购费用分摊：运费、装卸、安装等（记在成本表里，sourceId = 采购单 id） */
  | 'purchaseCharge'
  | 'manual'

export interface ProjectCost extends BaseEntity {
  projectId: string
  category: CostCategory
  amount: number
  date: string
  title: string
  remark?: string
  /** 来源单据 id（材料出库 / 日报 / 设备等），便于追溯 */
  sourceId?: string
  /** 来源单据类型（P0-7 下钻用） */
  sourceType?: CostSourceType
  /** 自动生成 / 人工录入（P0-4：自动记录不被手工覆盖） */
  origin?: 'auto' | 'manual'
  /** 成本归属，用于「售后成本入账」等 */
  relatedId?: string
}
