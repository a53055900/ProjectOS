// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
/* ============================== 审计日志（P1-14） ============================== */

export interface AuditLog {
  id: string
  /** 操作对象类型，如 project / cost / issue */
  entity: string
  entityId: string
  action: 'create' | 'update' | 'delete' | 'approve' | 'recalc' | 'batch' | 'sync'
  /** 变更前后摘要 */
  before?: string
  after?: string
  operatorId?: string
  operatorName?: string
  at: string
}

export type ProjectCategory = 'monitor' | 'barrier' | 'network' | 'server' | 'weakcurrent' | 'other'
