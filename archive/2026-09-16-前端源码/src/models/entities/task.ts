// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
import type { BaseEntity } from './base'

/* ============================== 任务 ============================== */

export type TaskStatus = 'todo' | 'doing' | 'paused' | 'done' | 'canceled'
export type Priority = 'high' | 'medium' | 'low'
/** 任务类型：P1-17 用普通任务的 subtype 承载隐蔽工程 / 调试 / 培训等专项记录入口 */
export type TaskKind = 'normal' | 'hidden' | 'debug' | 'training' | 'acceptance'

/** 任务依赖类型（紧前关系） */
export type DependencyType = 'FS' | 'SS' | 'FF' | 'SF'
/**
 * FS 完成-开始（默认）：前驱完成后，后继才开始
 * SS 开始-开始：前驱开始后，后继才开始
 * FF 完成-完成：前驱完成后，后继才完成
 * SF 开始-完成：前驱开始后，后继才完成
 */
export interface TaskDependency {
  /** 前驱任务 id */
  taskId: string
  type: DependencyType
  /** 滞后天数，可为负（提前） */
  lag: number
}

export interface Task extends BaseEntity {
  projectId: string
  name: string
  ownerId: string
  memberIds: string[]
  startDate: string
  dueDate: string
  actualEndDate?: string
  status: TaskStatus
  progress: number
  priority: Priority
  description?: string
  /** 甘特图排序权重 */
  order: number
  /** 关联阶段 id */
  phaseId?: string
  /** 前置依赖（紧前任务） */
  dependencies?: TaskDependency[]
  /** 任务类型（P1-17） */
  kind?: TaskKind
  /** 是否里程碑（P1-11） */
  milestone?: boolean
  /** 进度权重（缺省按工期推导，P0-6） */
  weight?: number
  /** 预算工时（任务级成本预算） */
  budgetHours?: number
  /** 关联 BOM 条目（任务→设备/材料链路） */
  bomItemIds?: string[]
}
