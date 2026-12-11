import { API_BASE } from '@/data/remote'
import { getStoredServerSession } from '@/data/serverSession'

/**
 * 个人信息中心（服务端见 server/patches/profile.cjs）
 *   GET   /api/v1/auth/profile            当前账号 + 员工档案
 *   PATCH /api/v1/auth/profile            完善个人信息
 *   POST  /api/v1/auth/change-password    修改登录密码（≥4 位）
 *   GET   /api/v1/auth/login-audit/mine   我的最近登录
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

export interface ProfileEmployee {
  id: string
  name: string
  code: string
  department: string
  position: string
  phone: string
  skill: string
  hireDate: string
  avatarHue: number
  remark: string
  status: string
  avatarFileId?: string
  email?: string
  emergencyContact?: string
  emergencyPhone?: string
  certName?: string
  certExpiry?: string
}

export interface ProfileData {
  username: string
  role: 'admin' | 'worker'
  employeeId: string | null
  displayName: string
  contactPhone: string
  /** 头像文件 id：员工取员工档案，管理员取账号档案 */
  avatarFileId?: string
  employee: ProfileEmployee | null
  account: {
    username: string
    hasPassword: boolean
    needsActivation: boolean
    enabled: boolean
  }
  login: { lastAt: number | null; lastIp: string; count30: number }
  passwordRule: { min: number; max: number }
}

export interface ProfilePatch {
  phone?: string
  skill?: string
  remark?: string
  avatarHue?: number
  displayName?: string
  avatarFileId?: string
  email?: string
  emergencyContact?: string
  emergencyPhone?: string
  certName?: string
  certExpiry?: string
}

export interface LoginHistoryRow {
  at: number
  ip: string
  ua: string
  ok: boolean
}

export const profileService = {
  get: () => call<ProfileData>('/auth/profile'),
  update: (payload: ProfilePatch) =>
    call<{ phone?: string; skill?: string; remark?: string; avatarHue?: number; displayName?: string; avatarFileId?: string }>(
      '/auth/profile',
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
    ),
  changePassword: (currentPassword: string, newPassword: string) =>
    call<{ changed: boolean; at: number }>('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),
  myLoginHistory: (limit = 8) => call<LoginHistoryRow[]>(`/auth/login-audit/mine?limit=${limit}`),
}