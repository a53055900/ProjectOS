import { describe, it, expect } from 'vitest'
import {
  ROLE_MATRIX,
  ROLE_OPTIONS,
  MODULE_LABEL,
  accessOf,
  canEdit,
  canView,
  canAction,
  normalizeRole,
  roleLabel,
  visibleModules,
  type PermAction,
  type PermModule,
  type Role,
} from '@/constants/permissions'

const ROLES: Role[] = ['owner', 'manager', 'worker', 'finance', 'viewer']
const MODULES = Object.keys(MODULE_LABEL) as PermModule[]

describe('permissions 矩阵完整性', () => {
  it('每个角色都覆盖全部模块', () => {
    for (const r of ROLES) {
      expect(Object.keys(ROLE_MATRIX[r]).sort()).toEqual([...MODULES].sort())
    }
  })

  it('模块清单与角色选项非空', () => {
    expect(MODULES.length).toBeGreaterThan(20)
    expect(ROLE_OPTIONS).toHaveLength(5)
  })

  it('viewer 除系统设置外全部可看', () => {
    for (const m of MODULES) {
      if (m === 'settings') expect(canView('viewer', m)).toBe(false)
      else expect(canView('viewer', m)).toBe(true)
    }
    expect(canEdit('viewer', 'project')).toBe(false)
  })

  it('owner 全权（含系统设置）', () => {
    for (const m of MODULES) {
      expect(accessOf('owner', m)).toBe('edit')
    }
  })
})

describe('关键角色边界（弱电团队实际分工）', () => {
  it('员工：可查看全部业务模块，但只能编辑任务、日报和照片模块', () => {
    expect(canEdit('worker', 'task')).toBe(true)
    expect(canEdit('worker', 'report')).toBe(true)
    expect(canEdit('worker', 'photo')).toBe(true)
    expect(canView('worker', 'project')).toBe(true)
    expect(canEdit('worker', 'project')).toBe(false)
    for (const m of MODULES) {
      expect(canView('worker', m)).toBe(m !== 'settings')
      if (!['task', 'report', 'photo'].includes(m)) expect(canEdit('worker', m)).toBe(false)
    }
  })

  it('财务：客户/合同/采购/成本可改，施工执行类只读', () => {
    for (const m of ['customer', 'contract', 'purchase', 'cost', 'reportsCenter'] as PermModule[]) {
      expect(canEdit('finance', m)).toBe(true)
    }
    expect(canEdit('finance', 'task')).toBe(false)
    expect(canView('finance', 'task')).toBe(true)
    expect(canView('finance', 'issue')).toBe(false)
  })

  it('项目经理：项目/资源/质量全权，客户合同成本只读，无系统设置', () => {
    for (const m of ['project', 'task', 'material', 'acceptance'] as PermModule[]) {
      expect(canEdit('manager', m)).toBe(true)
    }
    for (const m of ['customer', 'contract', 'cost'] as PermModule[]) {
      expect(canView('manager', m)).toBe(true)
      expect(canEdit('manager', m)).toBe(false)
    }
    expect(canView('manager', 'settings')).toBe(false)
  })
})

describe('派生工具', () => {
  it('normalizeRole 对非法/缺失值回退 owner（防无限重定向）', () => {
    expect(normalizeRole('worker')).toBe('worker')
    expect(normalizeRole(undefined)).toBe('owner')
    expect(normalizeRole('')).toBe('owner')
    expect(normalizeRole('admin')).toBe('owner')
    expect(normalizeRole(123)).toBe('owner')
    expect(normalizeRole({ role: 'owner' })).toBe('owner')
    // 回退后 dashboard 必须可看，否则守卫会把自己重定向死循环
    expect(canView(normalizeRole('admin'), 'dashboard')).toBe(true)
  })

  it('roleLabel 命中中文名', () => {
    expect(roleLabel('owner')).toBe('老板')
    expect(roleLabel('worker')).toBe('施工员')
    expect(roleLabel('finance')).toBe('财务')
  })

  it('visibleModules 只返回可看模块', () => {
    const worker = visibleModules('worker')
    expect(worker).toContain('task')
    expect(worker).toContain('cost')
    const owner = visibleModules('owner')
    expect(owner).toContain('settings')
    expect(owner).toHaveLength(MODULES.length)
  })
})

describe('动作级权限 canAction', () => {
  it('归档：老板和项目经理可以做，财务/只读/施工员不行', () => {
    expect(ROLES.filter((r) => canAction(r, 'project.archive'))).toEqual(['owner', 'manager'])
  })

  it('删除与恢复项目：只有老板', () => {
    expect(ROLES.filter((r) => canAction(r, 'project.delete'))).toEqual(['owner'])
    expect(ROLES.filter((r) => canAction(r, 'project.restore'))).toEqual(['owner'])
  })

  it('登记回款：老板和财务，项目经理只能看', () => {
    expect(ROLES.filter((r) => canAction(r, 'contract.receive'))).toEqual(['owner', 'finance'])
    expect(canAction('manager', 'contract.receive')).toBe(false)
  })

  it('未知动作一律拒绝（避免拼错字符串默认放行）', () => {
    expect(canAction('owner', 'unknown.action' as PermAction)).toBe(false)
  })
})
