// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
import type { BaseEntity } from './base'

/* ============================== 项目模板（P2） ============================== */

/** 模板里的 BOM 预设行（建项目时可改/可删） */
export interface ProjectTemplateBomLine {
  name: string
  category: string
  spec?: string
  unit: string
  planQty: number
  unitPrice: number
  remark?: string
}

/** 模板里的任务预设行（建项目时可改/可删） */
export interface ProjectTemplateTaskLine {
  name: string
  startOffsetDay: number
  durationDay: number
  priority: 'high' | 'medium' | 'low'
  remark?: string
  /** 依赖相对于模板内其他行的顺序（基于 index 数组，从 0 开始） */
  dependsOn?: number[]
}

/** 弱电项目模板：按行业（监控/道闸/网络/综合布线）预设阶段、任务、BOM */
export interface ProjectTemplate extends BaseEntity {
  /** 模板分类：监控 / 道闸 / 网络 / 综合布线 / 弱电总包 / 自定义 */
  category: 'surveillance' | 'gate' | 'network' | 'cabling' | 'epc' | 'custom'
  name: string
  description: string
  /** 阶段权重：[{ name, weight(0-100), days }]，用于自定进度计算 */
  phases: { name: string; weight: number; days: number }[]
  /** 默认任务模板 */
  tasks: ProjectTemplateTaskLine[]
  /** 默认 BOM 模板 */
  bom: ProjectTemplateBomLine[]
  /** 标签 */
  tags: string[]
  /** 是否系统内置（不可删） */
  builtin: boolean
}
