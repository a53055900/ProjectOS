// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
import type { Role } from '@/constants/permissions'

/* ============================== 系统 ============================== */

export interface AppSettings {
  id: 'app'
  orgName: string
  /** 公司 logo（图片 data URL，随设置同步；打印单据表头使用） */
  orgLogo?: string
  theme: 'system' | 'dark' | 'light'
  /** 当前选中项目 id */
  currentProjectId: string
  sidebarCollapsed: boolean
  density: 'comfortable' | 'compact'
  seededVersion: number
  /** 操作人姓名（导出备注 / 审计用） */
  operatorName?: string
  /** 当前登录角色（客户端 RBAC，缺省视为 owner） */
  currentRole?: Role
}
