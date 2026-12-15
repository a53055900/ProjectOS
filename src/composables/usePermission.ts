import { computed } from 'vue'
import { useSettingsStore } from '@/stores/settings'
import {
  accessOf,
  canEdit as canEditFn,
  canView as canViewFn,
  normalizeRole,
  roleLabel,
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

  const role = computed<Role>(() => normalizeRole(settings.settings.currentRole))
  const label = computed(() => roleLabel(role.value))

  /** 能否看见模块 */
  function canView(module: PermModule): boolean {
    return canViewFn(role.value, module)
  }
  /** 能否编辑模块（新增 / 修改 / 删除 / 导出） */
  function canEdit(module: PermModule): boolean {
    return canEditFn(role.value, module)
  }
  /** 取访问级别 */
  function access(module: PermModule) {
    return accessOf(role.value, module)
  }
  /** 切换当前角色（持久化） */
  async function setRole(next: Role) {
    await settings.setRole(next)
  }

  return { role, label, canView, canEdit, access, setRole }
}
