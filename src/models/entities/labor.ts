// 分包用工台账（外雇分包商 / 班组 / 工人）—— 对应服务端 subcontractors / labor-entries 资源
// 核心口径：应付（按进度确认的产值）− 已付（实际付出去的钱）= 欠款
import type { BaseEntity } from './base'

export type LaborKind = '分包商' | '班组' | '个人'
export const LABOR_KINDS: LaborKind[] = ['分包商', '班组', '个人']

/** 结款方式：按进度报量、按工日点工、一次包干 */
export type SettleMode = '按进度' | '按工日' | '包干'
export const SETTLE_MODES: SettleMode[] = ['按进度', '按工日', '包干']

export interface Subcontractor extends BaseEntity {
  name: string
  kind: LaborKind
  /** 工种 / 承包范围，如「综合布线」「桥架安装」 */
  trade: string
  contact?: string
  phone?: string
  /** 主要服务的项目；一个人也可能跨项目，流水里再单记 */
  projectId: string
  settleMode: SettleMode
  /** 单价：按工日为元/工日，按进度为元/点位，包干可留空 */
  unitPrice: number
  /** 包干总额 / 约定上限（可空，仅作参考，不参与欠款计算） */
  contractAmount: number
  startDate: string
  status: '合作中' | '已结束'
  remark?: string
}

/** 流水类型：前三类进「应付」，付款进「已付」 */
export type LaborEntryType = '进度确认' | '结算确认' | '扣款' | '付款'
export const LABOR_ENTRY_TYPES: LaborEntryType[] = ['进度确认', '结算确认', '扣款', '付款']

export const PAY_METHODS = ['银行转账', '微信', '支付宝', '现金', '承兑'] as const
export type PayMethod = (typeof PAY_METHODS)[number]

export interface LaborEntry extends BaseEntity {
  subcontractorId: string
  projectId: string
  type: LaborEntryType
  date: string
  amount: number
  /**
   * 工日数（按工日结算时填）。
   * 日结工每天记一笔，录「2 个工日」比录「640 元」更贴近现场；
   * 金额由「工日 × 档案单价」自动算出来，也允许手改（加班、半天、加价）。
   * 只对「进度确认」有意义，付款/扣款不填。
   */
  days?: number
  /** 付款方式，仅「付款」有 */
  method?: string
  /** 进度说明，如「完成 2 层桥架 60%、监控点位 40 个」 */
  progress?: string
  /** 凭证号 / 转账流水号（手填） */
  voucher?: string
  /** 付款凭证附件 id（blobs.id）——付款必传，缺了服务端拒收 */
  voucherFileId?: string
  /** 凭证原始文件名，列表与打印直接显示，不用再查 blobs */
  voucherName?: string
  remark?: string
  /** 作废：原单保留，只标状态；成本与余额在作废时一并冲销 */
  voidedAt?: string
  voidedBy?: string
  voidReason?: string
}

/**
 * 一个分包商在一个项目上的确认额明细。
 *
 * 口径（2026-12 修）：**「结算确认」记的是这个项目干完的总价，是覆盖值，不是增量**。
 * 早期实现把进度确认和结算确认直接相加，录了「进度 6 万 + 终价 10 万」会算成 16 万。
 * 现在：终价覆盖此前的进度确认，终价之后新报的进度才算增补。
 */
export interface LaborProjectDetail {
  /** 空字符串表示没挂项目的流水 */
  projectId: string
  /** 结算之前累计报的进度 */
  progress: number
  /** 最后一条结算确认的金额（累计终价），没有则为 null */
  settledTotal: number | null
  /** 结算之后新报的增补进度 */
  afterSettle: number
  /** 生效的累计确认额 = 终价 + 增补；无终价时等于进度合计 */
  confirmed: number
  /** 扣款合计（代垫、罚款、返工） */
  deduct: number
  /** 本项目应付 = confirmed − deduct */
  payable: number
  /** 本项目累计出勤工日（只统计填了工日的进度确认，用于算人均日产值） */
  days: number
}

/** 单人账本：由流水实时算出，不落库，避免两份数据打架 */
export interface LaborAccount {
  sub: Subcontractor
  /** 应付 = 各项目累计确认 − 扣款（终价覆盖进度，不重复相加） */
  payable: number
  /** 已付 */
  paid: number
  /** 欠款 = 应付 − 已付（负数表示超付，要在下期扣回） */
  due: number
  /** 已付占应付的比例，0–1；应付为 0 时按 0 处理 */
  ratio: number
  /** 最近一笔流水的日期，没有流水则为空 */
  lastDate: string
  entries: LaborEntry[]
  /** 分项目明细，用于「已确认 / 本次调差」展示和按项目核对 */
  projects: LaborProjectDetail[]
  /** 累计确认额（不含扣款），录终价时用来算本次新增 */
  confirmed: number
  /** 累计出勤工日（跨项目合计）；没记工日的流水按 0 算 */
  days: number
}