import type {
  AcceptanceResult,
  AcceptanceType,
  BomKind,
  ChangeStatus,
  ChangeType,
  ContactCategory,
  ContractStatus,
  CostCategory,
  DeviceStatus,
  DocCategory,
  EmployeeStatus,
  IssueStatus,
  PaymentKind,
  PaymentMethod,
  PhotoCategory,
  Priority,
  ProjectCategory,
  ProjectStatus,
  PurchaseStatus,
  RiskLevel,
  RiskStatus,
  StockTxType,
  TaskKind,
  TaskStatus,
  TicketStatus,
  ToolStatus,
  WorkRecordType,
} from '@/models'

/** 通用选项描述结构 */
export interface Option<T extends string = string> {
  value: T
  label: string
  /** CSS 颜色，用于 pill / 进度条 / 图表 */
  color?: string
  /** 语义色调 key，与 UI 色板解耦 */
  tone?: 'accent' | 'ok' | 'warn' | 'risk' | 'idle' | 'violet' | 'teal' | 'pink' | 'indigo'
}

export const PROJECT_STATUS: Option<ProjectStatus>[] = [
  { value: 'planning', label: '筹备中', color: '#8E8E93', tone: 'idle' },
  { value: 'building', label: '施工中', color: '#0A84FF', tone: 'accent' },
  { value: 'paused', label: '暂停', color: '#FF9F0A', tone: 'warn' },
  { value: 'accepting', label: '待验收', color: '#BF5AF2', tone: 'violet' },
  { value: 'completed', label: '已验收', color: '#30D158', tone: 'ok' },
  { value: 'archived', label: '已归档', color: '#5E5CE6', tone: 'indigo' },
]

export const PROJECT_CATEGORY: Option<ProjectCategory>[] = [
  { value: 'monitor', label: '视频监控' },
  { value: 'barrier', label: '道闸门禁' },
  { value: 'network', label: '网络工程' },
  { value: 'server', label: '服务器机房' },
  { value: 'weakcurrent', label: '综合弱电' },
  { value: 'other', label: '其他' },
]

export const TASK_STATUS: Option<TaskStatus>[] = [
  { value: 'todo', label: '未开始', color: '#8E8E93', tone: 'idle' },
  { value: 'doing', label: '进行中', color: '#0A84FF', tone: 'accent' },
  { value: 'paused', label: '暂停', color: '#FF9F0A', tone: 'warn' },
  { value: 'done', label: '已完成', color: '#30D158', tone: 'ok' },
  { value: 'canceled', label: '已取消', color: '#5E5CE6', tone: 'indigo' },
]

export const PRIORITY: Option<Priority>[] = [
  { value: 'high', label: '高', color: '#FF453A', tone: 'risk' },
  { value: 'medium', label: '中', color: '#FF9F0A', tone: 'warn' },
  { value: 'low', label: '低', color: '#8E8E93', tone: 'idle' },
]

export const EMPLOYEE_STATUS: Option<EmployeeStatus>[] = [
  { value: 'active', label: '在职', color: '#30D158', tone: 'ok' },
  { value: 'leave', label: '休假', color: '#FF9F0A', tone: 'warn' },
  { value: 'off', label: '离职', color: '#8E8E93', tone: 'idle' },
]

/** 设备生命周期：采购 → 到货 → 入库 → 配置 → 安装 → 调试 → 验收 → 售后 */
export const DEVICE_STATUS: Option<DeviceStatus>[] = [
  { value: 'ordered', label: '已订购', color: '#5E5CE6', tone: 'indigo' },
  { value: 'arrived', label: '已到货', color: '#40C8E0', tone: 'teal' },
  { value: 'stock', label: '在库', color: '#8E8E93', tone: 'idle' },
  { value: 'configured', label: '已配置', color: '#BF5AF2', tone: 'violet' },
  { value: 'installed', label: '已安装', color: '#30D158', tone: 'ok' },
  { value: 'debugging', label: '调试中', color: '#0A84FF', tone: 'accent' },
  { value: 'accepted', label: '已验收', color: '#30D158', tone: 'ok' },
  { value: 'fault', label: '故障', color: '#FF453A', tone: 'risk' },
  { value: 'scrapped', label: '报废', color: '#5E5CE6', tone: 'indigo' },
]

/** 设备四率统计口径 */
export const DEVICE_STAGE: Option<'arrived' | 'installed' | 'debugged' | 'accepted'>[] = [
  { value: 'arrived', label: '到货', color: '#40C8E0' },
  { value: 'installed', label: '安装', color: '#30D158' },
  { value: 'debugged', label: '调试', color: '#0A84FF' },
  { value: 'accepted', label: '验收', color: '#BF5AF2' },
]

export const TOOL_STATUS: Option<ToolStatus>[] = [
  { value: 'available', label: '可用', color: '#30D158', tone: 'ok' },
  { value: 'borrowed', label: '已借出', color: '#0A84FF', tone: 'accent' },
  { value: 'repair', label: '维修中', color: '#FF9F0A', tone: 'warn' },
  { value: 'scrapped', label: '已报废', color: '#8E8E93', tone: 'idle' },
]

export const CONTACT_CATEGORY: Option<ContactCategory>[] = [
  { value: 'owner', label: '甲方', color: '#0A84FF', tone: 'accent' },
  { value: 'supplier', label: '供应商', color: '#40C8E0', tone: 'teal' },
  { value: 'vendor', label: '厂家', color: '#BF5AF2', tone: 'violet' },
  { value: 'contractor', label: '施工单位', color: '#30D158', tone: 'ok' },
  { value: 'subcontract', label: '分包', color: '#FF9F0A', tone: 'warn' },
  { value: 'isp', label: '运营商', color: '#5E5CE6', tone: 'indigo' },
  { value: 'other', label: '其他', color: '#8E8E93', tone: 'idle' },
]

export const ISSUE_STATUS: Option<IssueStatus>[] = [
  { value: 'open', label: '待处理', color: '#FF453A', tone: 'risk' },
  { value: 'processing', label: '处理中', color: '#FF9F0A', tone: 'warn' },
  { value: 'verifying', label: '待验证', color: '#0A84FF', tone: 'accent' },
  { value: 'closed', label: '已关闭', color: '#30D158', tone: 'ok' },
]

export const CHANGE_TYPE: Option<ChangeType>[] = [
  { value: 'quantity', label: '工程量变更' },
  { value: 'device', label: '设备变更' },
  { value: 'tech', label: '技术方案变更' },
  { value: 'construction', label: '施工方案变更' },
  { value: 'schedule', label: '工期变更' },
  { value: 'cost', label: '费用变更' },
]

export const CHANGE_STATUS: Option<ChangeStatus>[] = [
  { value: 'pending', label: '待审批', color: '#FF9F0A', tone: 'warn' },
  { value: 'approved', label: '已通过', color: '#30D158', tone: 'ok' },
  { value: 'rejected', label: '已驳回', color: '#FF453A', tone: 'risk' },
]

export const DOC_CATEGORY: Option<DocCategory>[] = [
  { value: 'contract', label: '合同' },
  { value: 'tech', label: '技术方案' },
  { value: 'construction', label: '施工方案' },
  { value: 'survey', label: '勘察报告' },
  { value: 'deviceList', label: '设备清单' },
  { value: 'materialList', label: '材料清单' },
  { value: 'topology', label: '拓扑图' },
  { value: 'ipTable', label: 'IP地址表' },
  { value: 'log', label: '施工日志' },
  { value: 'debug', label: '调试资料' },
  { value: 'acceptance', label: '验收资料' },
  { value: 'training', label: '培训资料' },
  { value: 'aftersale', label: '售后资料' },
  { value: 'other', label: '其他' },
]

export const PHOTO_CATEGORY: Option<PhotoCategory>[] = [
  { value: 'before', label: '施工前', color: '#8E8E93' },
  { value: 'during', label: '施工中', color: '#0A84FF' },
  { value: 'after', label: '施工后', color: '#30D158' },
  { value: 'device', label: '设备照片', color: '#40C8E0' },
  { value: 'issue', label: '问题照片', color: '#FF453A' },
  { value: 'acceptance', label: '验收照片', color: '#BF5AF2' },
]

export const ACCEPTANCE_TYPE: Option<AcceptanceType>[] = [
  { value: 'internal', label: '内部验收' },
  { value: 'client', label: '甲方验收' },
]

export const ACCEPTANCE_RESULT: Option<AcceptanceResult>[] = [
  { value: 'pass', label: '通过', color: '#30D158', tone: 'ok' },
  { value: 'conditional', label: '整改后通过', color: '#FF9F0A', tone: 'warn' },
  { value: 'fail', label: '不通过', color: '#FF453A', tone: 'risk' },
]

export const TICKET_STATUS: Option<TicketStatus>[] = [
  { value: 'open', label: '待处理', color: '#FF453A', tone: 'risk' },
  { value: 'processing', label: '处理中', color: '#FF9F0A', tone: 'warn' },
  { value: 'done', label: '待复验', color: '#30D158', tone: 'ok' },
  { value: 'closed', label: '已关闭', color: '#8E8E93', tone: 'idle' },
]

export const COST_CATEGORY: Option<CostCategory>[] = [
  { value: 'material', label: '材料成本', color: '#0A84FF' },
  { value: 'labor', label: '人工成本', color: '#30D158' },
  { value: 'device', label: '设备成本', color: '#BF5AF2' },
  { value: 'tool', label: '工具成本', color: '#40C8E0' },
  { value: 'subcontract', label: '外包成本', color: '#FF9F0A' },
  { value: 'travel', label: '交通', color: '#FF9F0A' },
  { value: 'lodging', label: '住宿', color: '#FF375F' },
  { value: 'transport', label: '运输', color: '#5E5CE6' },
  { value: 'other', label: '其他', color: '#8E8E93' },
]

/** 弱电项目默认阶段权重（用于加权进度计算，可在项目内调整） */
export const DEFAULT_PHASE_WEIGHT: Record<string, number> = {
  勘察: 5,
  设计: 10,
  采购: 15,
  施工: 35,
  安装: 35,
  调试: 20,
  验收: 10,
  竣工: 5,
}

export const BOM_KIND: Option<BomKind>[] = [
  { value: 'device', label: '设备', color: '#BF5AF2' },
  { value: 'material', label: '材料', color: '#0A84FF' },
]

export const CONTRACT_STATUS: Option<ContractStatus>[] = [
  { value: 'draft', label: '草稿', color: '#8E8E93', tone: 'idle' },
  { value: 'signed', label: '已签订', color: '#0A84FF', tone: 'accent' },
  { value: 'executing', label: '执行中', color: '#30D158', tone: 'ok' },
  { value: 'settled', label: '已结算', color: '#5E5CE6', tone: 'indigo' },
  { value: 'terminated', label: '已终止', color: '#FF453A', tone: 'risk' },
]

export const PAYMENT_KIND: Option<PaymentKind>[] = [
  { value: 'advance', label: '预付款', color: '#0A84FF' },
  { value: 'progress', label: '进度款', color: '#30D158' },
  { value: 'final', label: '结算款', color: '#BF5AF2' },
  { value: 'warranty', label: '质保金', color: '#FF9F0A' },
  { value: 'other', label: '其他', color: '#8E8E93' },
]

export const PAYMENT_METHOD: Option<PaymentMethod>[] = [
  { value: 'bank', label: '银行转账' },
  { value: 'cash', label: '现金' },
  { value: 'wechat', label: '微信' },
  { value: 'alipay', label: '支付宝' },
  { value: 'acceptance', label: '承兑/票据' },
  { value: 'other', label: '其他' },
]

export const PURCHASE_STATUS: Option<PurchaseStatus>[] = [
  { value: 'draft', label: '草稿', color: '#8E8E93', tone: 'idle' },
  { value: 'pending', label: '待审批', color: '#FF9F0A', tone: 'warn' },
  { value: 'approved', label: '已批准', color: '#0A84FF', tone: 'accent' },
  { value: 'ordered', label: '已下单', color: '#BF5AF2', tone: 'violet' },
  { value: 'partial', label: '部分到货', color: '#40C8E0', tone: 'teal' },
  { value: 'received', label: '已到货', color: '#30D158', tone: 'ok' },
  { value: 'canceled', label: '已取消', color: '#FF453A', tone: 'risk' },
]

export const RISK_LEVEL: Option<RiskLevel>[] = [
  { value: 'low', label: '低', color: '#8E8E93', tone: 'idle' },
  { value: 'medium', label: '中', color: '#FF9F0A', tone: 'warn' },
  { value: 'high', label: '高', color: '#FF453A', tone: 'risk' },
  { value: 'severe', label: '严重', color: '#FF375F', tone: 'risk' },
]

export const RISK_STATUS: Option<RiskStatus>[] = [
  { value: 'open', label: '待处理', color: '#FF453A', tone: 'risk' },
  { value: 'mitigating', label: '应对中', color: '#FF9F0A', tone: 'warn' },
  { value: 'closed', label: '已关闭', color: '#30D158', tone: 'ok' },
]

export const WORK_RECORD_TYPE: Option<WorkRecordType>[] = [
  { value: 'hidden', label: '隐蔽工程', color: '#5E5CE6' },
  { value: 'debug', label: '调试记录', color: '#0A84FF' },
  { value: 'training', label: '培训记录', color: '#30D158' },
  { value: 'safety', label: '安全交底', color: '#FF9F0A' },
  { value: 'inspection', label: '巡检记录', color: '#40C8E0' },
]

export const TASK_KIND: Option<TaskKind>[] = [
  { value: 'normal', label: '常规施工', color: '#0A84FF' },
  { value: 'hidden', label: '隐蔽工程', color: '#5E5CE6' },
  { value: 'debug', label: '系统调试', color: '#BF5AF2' },
  { value: 'training', label: '培训', color: '#30D158' },
  { value: 'acceptance', label: '验收', color: '#FF9F0A' },
]

/** 项目健康度等级 */
export const HEALTH_LEVEL: Option<'normal' | 'watch' | 'risk' | 'severe'>[] = [
  { value: 'normal', label: '正常', color: '#30D158', tone: 'ok' },
  { value: 'watch', label: '关注', color: '#FF9F0A', tone: 'warn' },
  { value: 'risk', label: '风险', color: '#FF453A', tone: 'risk' },
  { value: 'severe', label: '严重风险', color: '#FF375F', tone: 'risk' },
]

export const STOCK_TX_TYPE: Option<StockTxType>[] = [
  { value: 'in', label: '进货', color: '#30D158', tone: 'ok' },
  { value: 'out', label: '出库', color: '#FF9F0A', tone: 'warn' },
  { value: 'issue', label: '领用', color: '#BF5AF2', tone: 'violet' },
  { value: 'return', label: '返库', color: '#0A84FF', tone: 'accent' },
  { value: 'transfer', label: '调拨', color: '#5E5CE6', tone: 'violet' },
]

/** 语义色 → CSS 变量映射 */
export const TONE_COLOR: Record<string, string> = {
  accent: '#0A84FF',
  ok: '#30D158',
  warn: '#FF9F0A',
  risk: '#FF453A',
  idle: '#8E8E93',
  violet: '#BF5AF2',
  teal: '#40C8E0',
  pink: '#FF375F',
  indigo: '#5E5CE6',
}

/** 从 Option 列表中取 label */
export function labelOf<T extends string>(list: Option<T>[], value: T | undefined, fallback = '—'): string {
  if (!value) return fallback
  return list.find((o) => o.value === value)?.label ?? fallback
}

/** 从 Option 列表中取颜色 */
export function colorOf<T extends string>(list: Option<T>[], value: T | undefined, fallback = '#8E8E93'): string {
  if (!value) return fallback
  return list.find((o) => o.value === value)?.color ?? fallback
}
