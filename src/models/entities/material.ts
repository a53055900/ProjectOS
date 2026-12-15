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
  /** 设备类物料：按台管理，数量必须与设备台账条数一致（服务端无此列，判定统一走 isTrackedMaterial） */
  serialized?: boolean
  /** 条形码 / 扫码录入用 */
  barcode?: string
  /** 辅助单位，如「箱 = 10 米」 */
  auxUnit?: string
  /** 参考采购价（与当前均价分开：参考价是询价记录，均价是账面成本） */
  refPrice?: number
  /** 商品图片（附件 id） */
  imageId?: string
  /** 启用状态：停用后不得用于新增业务，历史记录保留。null 视为启用 */
  enabled?: boolean
  /** 常备所属项目（可为空表示公共库存） */
  projectId?: string
  /** 本项目计划用量（P1：材料预算 vs 实际） */
  planQty?: number
  location?: string
  remark?: string
}

/**
 * 仓库编码约定（无需新建仓库表，项目仓由项目 id 派生）：
 * - MAIN      中心大库（实体库房，唯一进货入口）
 * - PROJ:<id> 项目虚拟仓（调拨进来、领用消耗、余料退回）
 * - SCRAP     报废（报损出账）
 */
export const WAREHOUSE_MAIN = 'MAIN'
export const WAREHOUSE_SCRAP = 'SCRAP'
/** 项目领用消耗点：货离开项目仓、装到现场，进成本 */
export const WAREHOUSE_CONSUME = 'CONSUME'
/** 盘亏出账点 */
export const WAREHOUSE_LOSS = 'LOSS'
/** 退回供应商（采购退货）：货离开公司账，总量减少 */
export const WAREHOUSE_SUPPLIER = 'SUPPLIER'
/** 隔离库存：退库时登记为待维修 / 已损坏，不得直接回到可用大库 */
export const WAREHOUSE_REPAIR = 'REPAIR'
export const WAREHOUSE_DAMAGED = 'DAMAGED'
/** 退库时的物料状态（决定退到哪里，而不是一律回大库） */
export type ReturnCondition = 'normal' | 'repair' | 'damaged' | 'scrap'
export const RETURN_CONDITION_OPTIONS: Array<{ value: ReturnCondition; label: string; to: string; hint: string }> = [
  { value: 'normal', label: '正常可用', to: WAREHOUSE_MAIN, hint: '退回未领用余料，不改变已领用成本' },
  { value: 'repair', label: '待维修', to: WAREHOUSE_REPAIR, hint: '进隔离库存，不增加可用库存，不冲减成本' },
  { value: 'damaged', label: '已损坏', to: WAREHOUSE_DAMAGED, hint: '进隔离库存，等待报废或索赔' },
  /**
   * 待报废也先进隔离库，不直接出账 —— 报废是「不可逆的一次损失确认」，
   * 必须由仓库在隔离库存里再点一次「报废出账」，避免现场一句话就把资产报掉。
   */
  { value: 'scrap', label: '待报废', to: WAREHOUSE_DAMAGED, hint: '先进隔离库存，仓库核对后再执行「报废出账」' },
]
/** 按台（序列号）管理的判定：服务端没有 serialized 列，用计量单位推断，避免"开关存不住" */
export const isTrackedMaterial = (m: { unit?: string; serialized?: boolean } | null | undefined): boolean =>
  !!m && (m.serialized === true || m.unit === '台' || m.unit === '套')
/** 物料是否启用（历史数据为 null 视为启用） */
export const isMaterialEnabled = (m: { enabled?: boolean } | null | undefined): boolean => !m || m.enabled !== false
/** 物料分类字典（固定 10 类，允许自定义补充） */
export const MATERIAL_CATEGORIES = [
  '摄像机及监控设备',
  '网络设备',
  '光纤及通信设备',
  '电线电缆',
  '电源设备',
  '机柜及配件',
  '管材及辅材',
  '无人机及配套设备',
  '施工工具',
  '其他材料',
] as const
export const projectWarehouse = (projectId: string): string => `PROJ:${projectId}`
export const isProjectWarehouse = (id?: string): boolean => !!id && id.startsWith('PROJ:')
export const projectIdOfWarehouse = (id?: string): string => (isProjectWarehouse(id) ? String(id).slice(5) : '')

/**
 * 流水类型（业务语义，与增减 stock 的代数符号对应）：
 * - in       采购/其他入库 → 公司总库存 +
 * - transfer 仓间调拨（大库 → 项目仓）→ 总库存不变，仅位置变化
 * - issue    项目领用消耗 → 总库存 -，此时结转项目材料成本
 * - return   余料退回大库 → 总库存 +
 * - out      其他出库（含报损、盘点盘亏）→ 总库存 -
 */
export type StockTxType = 'in' | 'transfer' | 'out' | 'issue' | 'return'

/** 哪些类型会增加/减少公司总库存；transfer 恒为 0（仓间搬，不增减总量） */
export const TX_STOCK_EFFECT: Record<StockTxType, 1 | 0 | -1> = {
  in: 1,
  transfer: 0,
  out: -1,
  issue: -1,
  return: 1,
}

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
  /** 单价快照：入库=采购价，领用=出库瞬间的加权平均成本，退库=原领用价 */
  unitPrice: number
  /**
   * 去向仓 / 消耗点编码（进销存改造后写入）：
   * - MAIN        中心大库
   * - PROJ:<id>   项目虚拟仓
   * - CONSUME     项目领用消耗
   * - SCRAP       报废
   * - LOSS        盘亏
   * 来源仓不单独存，由 type + projectId 推导（见 inventoryService.routeOf）。
   * 老数据这里是自由文本（如「3 号楼」「客户现场」），一律按「离开仓库」处理。
   */
  toWhere?: string
  /**
   * 来源仓编码（改造后写入）：只有「报废出账」这类来源不是大库/项目仓的流水才用。
   * 为空时来源仓按 type + projectId 推导（见 inventoryService.routeOf）。
   */
  fromWhere?: string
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

/**
 * 单据种类：
 * - in       入库单（采购到货 / 其他入库）
 * - out      出库单（领用 / 报损 / 盘亏）
 * - transfer 调拨单（大库→项目、项目→大库退库、项目→隔离库）
 * - request  材料申请单（只表示需求，不动库存，出库时才扣）
 */
export type StockDocKind = 'in' | 'out' | 'transfer' | 'request'

/** 单据明细行：一条明细最终生成一条库存流水（申请单不生成流水） */
export interface StockDocLine {
  serials?: string[]
  assets?: Array<{id:string;previous?:string;status:string;project?:string}>
  materialId: string
  materialName: string
  spec?: string
  unit?: string
  quantity: number
  unitPrice: number
  /** 来源采购明细行 id（入库单从采购单导入时写入） */
  purchaseItemId?: string
  /** 盘点用：账面数 / 实盘数 / 差异原因 */
  bookQty?: number
  realQty?: number
  reason?: string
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
  /** 单据去向仓编码（MAIN / PROJ:<id> / CONSUME / SCRAP / LOSS / REPAIR / DAMAGED），来源仓按 kind 推导 */
  sourceType: 'purchase' | 'manual' | 'legacy' | 'request'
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
  /** 来源仓编码：报废出账时是隔离仓（REPAIR / DAMAGED），其余为空 */
  fromWhere?: string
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
