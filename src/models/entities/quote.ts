// 报价单 —— 商业侧第一环：先报价，再签合同，再进项目
import type { BaseEntity } from './base'

/* ============================== 报价单 ============================== */

export type QuoteStatus = 'draft' | 'sent' | 'accepted' | 'rejected' | 'expired'

/** 报价明细行类型：设备 / 安装计件 / 其他费用 */
export type QuoteItemKind = 'device' | 'labor' | 'other'

/**
 * 报价明细行。
 *
 * 金额口径（与《弱电综合管理系统 V2.2》逐条对齐，避免各处自己算）：
 *   行小计   = (报价单价 + 安装费/件) × 数量
 *   折后小计 = 行小计 × 折扣率
 *   行税额   = 折后小计 × 行税率
 *   行合计   = 折后小计 + 行税额
 * 设备合计 = Σ行小计；折扣金额 = 设备合计 − Σ折后小计；税额合计 = Σ行税额；
 * 报价总额 = Σ折后小计 + 税额合计；利润率 = (报价总额 − Σ成本单价×数量) ÷ 报价总额
 */
export interface QuoteItem extends BaseEntity {
  quoteId: string
  kind: QuoteItemKind
  /** 关联物料（可选，选中后自动带出名称/规格/单位/成本） */
  materialId?: string
  /** 关联计件标准（kind=labor 时可选） */
  rateItemId?: string
  name: string
  spec?: string
  brand?: string
  unit: string
  qty: number
  /** 报价单价（不含安装费） */
  price: number
  /** 安装费 / 件 */
  installFee: number
  /** 成本单价（用于利润率，不进客户报价） */
  cost: number
  /** 行折扣率 0–1（1 = 不打折） */
  discount: number
  /** 行税率 0–1（不含税模式下恒 0） */
  taxRate: number
  remark?: string
}

export interface Quote extends BaseEntity {
  code: string
  customerId?: string
  customerName: string
  /** 项目名称（报价阶段项目可能还没建档） */
  projectName: string
  projectId?: string
  /** 报价人 */
  ownerId?: string
  date: string
  /** 有效期至 */
  validUntil?: string
  status: QuoteStatus
  /** 不含税模式：整单税额恒 0 */
  taxFree: boolean
  /** 报价总额（冗余存储，列表页不必逐行求和） */
  totalAmount: number
  /** 成本合计（冗余） */
  costAmount: number
  remark?: string
  /** 成交后生成的合同 */
  contractId?: string
}

/* ============================== 计件标准 ============================== */

/**
 * 计件标准：一个施工对象标准用多少工时、给多少钱。
 * 用途一：报价时按点位报安装费（可一键带入明细行）
 * 用途二：结算时按标准工量核对分包报量，避免「拍脑袋报价」
 */
export interface RateItem extends BaseEntity {
  /** 施工专业，如「视频监控」 */
  category: string
  name: string
  unit: string
  /** 标准工时（小时 / 单位） */
  hours: number
  /** 参考单价（元 / 单位，含人工，不含材料） */
  price: number
  /** 内置标准（来自行业参考，可改但会被标记） */
  builtin?: boolean
  remark?: string
}

/* ============================== 施工工费模板 ============================== */

/**
 * 工费模板明细行：一条分项工费。
 * 只存「综合单价」，数量在报价时按实测算——模板是单价标准，不是工程量清单。
 */
export interface QuoteTemplateLine {
  name: string
  unit: string
  /** 综合单价（元 / 单位，含人工与辅材，不含主材） */
  price: number
  /** 工作内容与计费说明 */
  content?: string
}

/** 取费项：按分项工费小计为基数计取 */
export interface QuoteTemplateFee {
  name: string
  /** 费率 0–1 */
  rate: number
}

/**
 * 施工工费模板（如「防爆监控项目施工工费分项报价表」）。
 *
 * 为什么单独一张表而不是塞进计件标准：这张表除了单价，还带取费、税金、条款，
 * 是一份可以整张打印、整张编辑的报价底稿；计件标准只解决「一个点位多少钱」。
 */
export interface QuoteTemplate extends BaseEntity {
  name: string
  /** 模板类别：labor = 施工工费 */
  kind: 'labor' | 'material' | 'other'
  /** 报价单位（表头用） */
  company?: string
  lines: QuoteTemplateLine[]
  fees: QuoteTemplateFee[]
  /** 增值税率 0–1 */
  taxRate: number
  /** 报价说明与条款 */
  terms: string[]
  remark?: string
  /** 内置模板（随版本更新，可改但会被标记） */
  builtin?: boolean
}