// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
import type { Priority } from './task'

/* ============================== 待办 ============================== */

export type TodoKind =
  | 'projectDelay'
  | 'taskDue'
  | 'issueOpen'
  | 'reportMissing'
  | 'stockLow'
  | 'toolOverdue'
  | 'acceptancePending'
  | 'delayPending'

export interface TodoItem {
  id: string
  kind: TodoKind
  title: string
  desc: string
  priority: Priority
  projectId?: string
  date?: string
  route?: string
}
