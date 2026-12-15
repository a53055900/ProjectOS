import { API_BASE, setRemoteSession, setRemoteWorkspace } from './remote'

export interface ServerWorkspace { id: string; name: string; status?: string }

export async function loginToServer(username: string, password: string): Promise<{ csrfToken: string }> {
  const response = await fetch(`${API_BASE}/auth/login`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  })
  if (!response.ok) throw new Error(response.status === 401 ? '用户名或密码错误' : '服务器登录失败')
  const body = await response.json() as { data: { csrfToken: string } }
  sessionStorage.setItem('projectos.server.csrf', body.data.csrfToken)
  setRemoteSession(body.data.csrfToken)
  return body.data
}

export async function loadServerSession(): Promise<{ csrfToken: string } | null> {
  const response = await fetch(`${API_BASE}/auth/session`, { credentials: 'same-origin' })
  if (response.status === 401) return null
  if (!response.ok) throw new Error('无法读取服务器会话')
  const body = await response.json() as { data: { csrfToken: string } }
  sessionStorage.setItem('projectos.server.csrf', body.data.csrfToken)
  setRemoteSession(body.data.csrfToken)
  return body.data
}

export async function listServerWorkspaces(): Promise<ServerWorkspace[]> {
  const response = await fetch(`${API_BASE}/workspaces`, { credentials: 'same-origin' })
  if (!response.ok) throw new Error('无法读取服务器工作区')
  const body = await response.json() as { data: ServerWorkspace[] }
  return body.data
}

export async function createServerWorkspace(name: string): Promise<ServerWorkspace> {
  const csrfToken = sessionStorage.getItem('projectos.server.csrf')
  const response = await fetch(`${API_BASE}/workspaces`, {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(csrfToken ? { 'X-ProjectOS-CSRF': csrfToken } : {}) },
    body: JSON.stringify({ name }),
  })
  if (!response.ok) throw new Error('创建服务器工作区失败')
  return (await response.json() as { data: ServerWorkspace }).data
}

export function selectServerWorkspace(id: string): void {
  if (!/^(legacy|[A-Za-z0-9_-]{24})$/.test(id)) throw new Error('服务器工作区编号无效')
  setRemoteWorkspace(id)
  sessionStorage.setItem('projectos.server.workspace', id)
}

export async function logoutFromServer(): Promise<void> {
  const csrf = sessionStorage.getItem('projectos.server.csrf')
  await fetch(`${API_BASE}/auth/logout`, {
    method: 'POST', credentials: 'same-origin',
    headers: csrf ? { 'X-ProjectOS-CSRF': csrf } : {},
  })
  setRemoteSession(null)
  setRemoteWorkspace(null)
  sessionStorage.removeItem('projectos.server.workspace')
  sessionStorage.removeItem('projectos.server.csrf')
}

export function activateSession(csrfToken: string, workspaceId: string): void {
  setRemoteSession(csrfToken)
  sessionStorage.setItem('projectos.server.csrf', csrfToken)
  selectServerWorkspace(workspaceId)
}
