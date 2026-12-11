// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
import type { BaseEntity } from './base'

/* ============================== 物资 / 材料 ============================== */

export interface Material extends BaseEntity {
  code: string
  name: string
  category: string
  spec?: string
  unit: string
  brand?: string
  supplierId?: string
  stock: number
  safeStock: number
  unitPrice: number
  /** 常备所属项目（可为空表示公共库存） */
  projectId?: string
  /** 本项目计划用量（P1：材料预算 vs 实际） */
  planQty?: number
  location?: string
  remark?: string
}

export type StockTxType = 'in' | 'out' | 'issue' | 'return'

/**
 * 库存流水方向（业务语义，与增减 stock 的代数符号对应）：
 * - in     进货入库  → 库存 +
 * - out    出库      → 库存 -（去向：项目 / 客户，记 toWhere）
 * - issue  领用      → 库存 -（领用人：employeeId / employeeName）
 * - return 返库      → 库存 +（多余设备重新登记回库存）
 */
export interface StockTransaction extends BaseEntity {
  materialId: string
  type: StockTxType
  quantity: number
  unitPrice: number
  /** 出库去向（项目名 / 客户名 / 具体位置）；仅 out 必填 */
  toWhere?: string
  projectId?: string
  /** 领用人（仅 issue 使用） */
  employeeId?: string
  /** 领用人姓名冗余，便于列表/生命周期直接展示 */
  employeeName?: string
  supplierId?: string
  /** 关联采购单：由采购到货自动生成的入库流水带此标记，便于追溯与回滚 */
  purchaseOrderId?: string
  /** 关联采购明细行：用于删除入库流水时回滚该明细的到货量 */
  purchaseItemId?: string
  /** 来源单据 id：所有库存变动都应挂在一张单据上，用于「这批货怎么来的」追溯 */
  docId?: string
  /** 来源单据号冗余（RK-20261211-01 / CK-20261211-01），列表直接展示免联表 */
  docCode?: string
  /** 流水来源：doc=单据驱动 / manual=早期手工录入 / legacy=历史导入无单据 / void=单据作废冲账 */
  origin?: 'doc' | 'manual' | 'legacy' | 'void'
  date: string
  operator: string
  remark?: string
}

/* ============================== 库存单据 ============================== */

export type StockDocKind = 'in' | 'out'

/** 单据明细行：一条明细最终生成一条库存流水 */
export interface StockDocLine {
  materialId: string
  materialName: string
  spec?: string
  unit?: string
  quantity: number
  unitPrice: number
  /** 来源采购明细行 id（入库单从采购单导入时写入） */
  purchaseItemId?: string
}

/**
 * 库存单据（入库单 / 出库单）：
 * - 入库单来自采购单到货导入，或手工入库；
 * - 出库单包含出库 / 领用 / 返库三种业务类型，必须记录领用人、项目、用途。
 */
export interface StockDoc extends BaseEntity {
  code: string
  kind: StockDocKind
  txType: StockTxType
  sourceType: 'purchase' | 'manual' | 'legacy'
  /** 来源采购单 id / 单号（sourceType=purchase 时） */
  sourceId?: string
  sourceCode?: string
  supplierId?: string
  supplierName?: string
  projectId?: string
  employeeId?: string
  employeeName?: string
  /** 关联任务（出库/领用必填项之一） */
  taskId?: string
  taskName?: string
  /** 用途说明 */
  purpose?: string
  toWhere?: string
  date: string
  operator: string
  amount: number
  remark?: string
  lines: StockDocLine[]
  /** 作废时间与作废人：作废不是删除，原单据保留，另生成反向流水冲平库存 */
  voidedAt?: string
  voidedBy?: string
  voidReason?: string
}
