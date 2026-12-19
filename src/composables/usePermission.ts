import { computed } from 'vue'
import { useSettingsStore } from '@/stores/settings'
import { getStoredServerSession } from '@/data/serverSession'
import {
  bizActionAllowed,
  canAction,
  accessOf,
  normalizeRole,
  roleLabel,
  type Access,
  type BizAction,
  type PermAction,
  type PermModule,
  type Role,
} from '@/constants/permissions'

/**
 * 权限组合式：视图 / 菜单 / 路由守卫的唯一入口。
 *
 * - 角色来源：settings.currentRole（持久化在 Dexie），未设置时默认「老板」，
 *   保证老数据首次打开不会因缺字段被锁在门外。
 * - 全部只读派生自 ROLE_MATRIX，视图里用 v-if="canEdit('cost')" 即可门控按钮。
 */
export function usePermission() {
  const settings = useSettingsStore()
  const serverSession = getStoredServerSession()

  const role = computed<Role>(() => serverSession?.role === 'worker' ? 'worker' : serverSession?.role === 'admin' ? 'owner' : normalizeRole(settings.settings.currentRole))
  const label = computed(() => roleLabel(role.value))

  function serverAccess(module: PermModule): Access | null {
    if (serverSession?.role !== 'worker') return null
    const permissions = serverSession.permissions
    if (!permissions) return accessOf('worker', module)
    if (permissions.edit.includes(module)) return 'edit'
    if (permissions.view.includes(module)) return 'view'
    return 'none'
  }

  /** 能否看见模块 */
  function canView(module: PermModule): boolean {
    return (serverAccess(module) ?? accessOf(role.value, module)) !== 'none'
  }
  /** 能否编辑模块（新增 / 修改 / 删除 / 导出） */
  function canEdit(module: PermModule): boolean {
    return (serverAccess(module) ?? accessOf(role.value, module)) === 'edit'
  }
  /**
   * 动作级权限：在模块权限之上再收一层。
   * 施工员账号（服务端 worker）一律不放行这些高危动作，除非以后显式开权限。
   */
  function can(action: PermAction): boolean {
    // 施工员（服务端 worker）一律不放行这些高危动作
    if (role.value === 'worker') return false
    return canAction(role.value, action)
  }
  /**
   * 动作级权限（七动作）：员工账号按配置的模块动作清单判定；
   * 老板 / 项目经理等本地角色沿用「有编辑权即可」的旧语义。
   */
  function canDo(module: PermModule, action: BizAction): boolean {
    if (serverSession?.role === 'worker') {
      return bizActionAllowed(serverSession.permissions, module, action)
    }
    return canEdit(module)
  }
  /** 取访问级别 */
  function access(module: PermModule) {
    return serverAccess(module) ?? accessOf(role.value, module)
  }
  /** 切换当前角色（持久化） */
  async function setRole(next: Role) {
    if (serverSession?.role === 'worker') return
    await settings.setRole(next)
  }

  return { role, label, canView, canEdit, can, canDo, access, setRole }
}
