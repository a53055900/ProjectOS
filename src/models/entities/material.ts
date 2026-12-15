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
  date: string
  operator: string
  remark?: string
}
