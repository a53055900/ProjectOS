// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
import type { ProjectCategory } from './audit'
import type { BaseEntity } from './base'

/* ============================== 项目 ============================== */

/** 项目状态 */
export type ProjectStatus = 'planning' | 'building' | 'paused' | 'accepting' | 'completed' | 'archived'

/** 项目阶段（甘特图 / 进度） */
export interface ProjectPhase {
  id: string
  name: string
  start: string
  end: string
  progress: number
  status: 'todo' | 'doing' | 'done'
  ownerId?: string
  remark?: string
  /** 阶段权重（用于加权计算总体进度，缺省按工期自动推导） */
  weight?: number
}

/** 进度模式：自动加权计算 / 人工锁定 */
export type ProgressMode = 'auto' | 'manual'

export interface Project extends BaseEntity {
  name: string
  code: string
  /** 建设单位 / 客户单位（冗余文本，兼容历史数据） */
  customer: string
  /** 客户实体 id（P1-13 客户实体化） */
  customerId?: string
  /** 施工单位 */
  contractor: string
  /** 项目负责人（员工 id） */
  ownerId: string
  /** 项目联系人（Contact id） */
  contactIds: string[]
  /** 自动归集的项目成员（员工 id）：由日报/任务/工时自动沉淀（P1-12） */
  memberIds?: string[]
  category: ProjectCategory
  status: ProjectStatus
  /** 最终显示进度 = manual 模式取 manualProgress，否则取 autoProgress */
  progress: number
  /** 系统自动计算的进度（P0-6） */
  autoProgress?: number
  /** 人工锁定进度 */
  manualProgress?: number
  /** 人工锁定原因 */
  manualReason?: string
  progressMode?: ProgressMode
  startDate: string
  endDate: string
  /** 首次延期前的原始计划完成日（基线）：延期只改 endDate，这里留原始承诺（09 包） */
  baselineEndDate?: string
  actualStart?: string
  actualEnd?: string
  /** 合同金额（元） */
  contractAmount: number
  /** 累计已回款（元）——由回款记录自动聚合，不人工填写（P1-1） */
  paidAmount?: number
  /** 预算成本（元）—— 成本偏差与超支预警的基准（P0/P1） */
  budgetCost?: number
  address: string
  description?: string
  phases: ProjectPhase[]
  /** 人工成本单价基准（元/小时），用于自动核算 */
  hourRate: number
  tags?: string[]
  /** 软删除标记：有值表示项目已归档（数据保留可查，不计入活动统计） */
  deletedAt?: string
}
