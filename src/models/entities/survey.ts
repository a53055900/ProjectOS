// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
import type { BaseEntity } from './base'

/* ============================== 现场勘察（P0 补齐） ============================== */

export type SurveyStatus = 'draft' | 'submitted' | 'approved'

/** 勘察初步材料清单（→ 项目 BOM 材料类） */
export interface SurveyMaterial {
  name: string
  /** 型号：与材料预算导入的「型号」列同义，保证一键同步时能对上同一条 */
  model?: string
  spec?: string
  unit: string
  qty: number
  /** 初步估算单价（元） */
  estimatePrice: number
}

/** 现场勘察记录：弱电项目立项后的第一手资料，驱动后续施工准备与材料计划 */
export interface Survey extends BaseEntity {
  projectId: string
  /** 勘察日期 */
  date: string
  /** 勘察人员 */
  surveyors: string
  /** 客户需求 */
  customerNeeds?: string
  /** 现场环境 */
  siteEnv?: string
  /** 电源情况 */
  power?: string
  /** 网络情况 */
  network?: string
  /** 施工条件 */
  conditions?: string
  /** 风险问题 */
  risks?: string
  /** 点位数量 */
  pointCount?: number
  /** 勘察结论 */
  conclusions?: string
  /** 初步材料预算（一键生成 BOM） */
  materials: SurveyMaterial[]
  photoIds: string[]
  attachmentIds: string[]
  status: SurveyStatus
  /** 是否已据此生成施工准备（避免重复生成） */
  generated?: boolean
}
