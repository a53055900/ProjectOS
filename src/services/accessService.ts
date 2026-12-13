import { API_BASE, apiGet } from '@/data/remote'
import { getStoredServerSession } from '@/data/serverSession'

/**
 * 账号与权限（服务端 RBAC，见 server/patches/access.cjs）
 * 真实接口：
 *   GET  /api/v1/access/roles     → { data: RoleTemplate[] }
 *   GET  /api/v1/access/accounts  → { data: { projects, employees } }
 *   POST /api/v1/access/apply-role→ { employeeId, role, mode?, projectIds? }
 *   POST /api/v1/access/scope     → { employeeId, mode, projectIds }
 * 写操作只对 admin 开放。
 */

function headers(): Record<string, string> {
  const session = getStoredServerSession()
  const h: Record<string, string> = { 'Content-Type': 'application/json' }
  if (session?.csrfToken) h['X-ProjectOS-CSRF'] = session.csrfToken
  h['X-ProjectOS-Workspace'] = session?.workspaceId ?? 'legacy'
  return h
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    credentials: 'same-origin',
    ...init,
    headers: { ...headers(), ...(init?.headers as Record<string, string> | undefined) },
  })
  const text = await res.text()
  const data = text ? JSON.parse(text) : null
  if (!res.ok) {
    const msg = data?.error?.message || data?.message || `请求失败（${res.status}）`
    throw new Error(msg)
  }
  return (data?.data ?? data) as T
}

/**
 * 读接口统一走 apiGet：它与业务数据共用同一套 30 秒 GET 缓存与并发单飞。
 * 这几个接口在布局挂载、权限抽屉打开时会被多个组件同时要，
 * 直连 fetch 既拿不到缓存，也躲不开重复请求（实测每次切页各打 2~4 次）。
 */
async function cachedCall<T>(path: string): Promise<T> {
  const body = await apiGet<{ data?: T } | T>(path)
  return ((body as { data?: T }).data ?? body) as T
}

export interface RoleTemplate {
  key: string
  label: string
  desc?: string
  view: string[]
  edit: string[]
}

export interface AccessProject {
  id: string
  name: string
  status?: string
}

export interface AccessAccount {
  employeeId: string
  name: string
  department?: string
  position?: string
  status?: string
  account: { username: string; enabled: boolean; needsActivation: boolean; hasPassword: boolean } | null
  permissions: { view: string[]; edit: string[] } | null
  scope: { mode: 'all' | 'projects'; projectIds: string[] }
}

export interface IssuedCode {
  employeeId: string
  name: string
  username: string
  code: string
  validHours: number
}

export interface LoginAuditRow {
  at: number
  username: string
  ip: string
  ok: boolean
  reason: string
}

export const accessService = {
  roles: () => cachedCall<RoleTemplate[]>('/access/roles'),
  /** 发激活码：不传 employeeId = 给所有还没设密码的人批量发（走 /api/v1/auth/accounts/activation） */
  issueActivation: (employeeId?: string) =>
    call<{ accounts: IssuedCode[]; note?: string }>('/auth/accounts/activation', {
      method: 'POST',
      body: JSON.stringify(employeeId ? { employeeId } : {}),
    }),
  loginAudit: () => cachedCall<LoginAuditRow[]>('/auth/login-audit'),
  accounts: () => cachedCall<{ projects: AccessProject[]; employees: AccessAccount[] }>('/access/accounts'),
  applyRole: (employeeId: string, role: string, mode?: 'all' | 'projects', projectIds?: string[]) =>
    call<{ employeeId: string; role: string }>('/access/apply-role', {
      method: 'POST',
      body: JSON.stringify({ employeeId, role, mode, projectIds }),
    }),
  setScope: (employeeId: string, mode: 'all' | 'projects', projectIds: string[]) =>
    call<{ employeeId: string; mode: string }>('/access/scope', {
      method: 'POST',
      body: JSON.stringify({ employeeId, mode, projectIds }),
    }),
}