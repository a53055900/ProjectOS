import Database from 'better-sqlite3'
import crypto from 'node:crypto'
import { hashSessionToken } from './crypto.js'
import { normalizeWorkerAccess, type WorkerAccess } from './permissions.js'

export interface Session {
  tokenHash: string
  username: string
  csrfToken: string
  expiresAt: number
  role: 'admin' | 'worker'
  employeeId: string | null
  workspaceId: string | null
  mustSetPassword: boolean
  /** 登录时使用了初始弱口令（如 1234），必须先改密才能访问业务数据 */
  weakPassword: boolean
  permissions: WorkerAccess | null
}

function permissionsToText(permissions: WorkerAccess | null): string | null {
  return permissions ? JSON.stringify(permissions) : null
}

function permissionsFromText(text: string | null | undefined): WorkerAccess | null {
  if (!text) return null
  try { return normalizeWorkerAccess(JSON.parse(text)) } catch { return null }
}

export class AuthStore {
  constructor(private readonly db: Database.Database, private readonly ttlMs = 8 * 60 * 60 * 1000) {
    db.exec(`CREATE TABLE IF NOT EXISTS auth_sessions (tokenHash TEXT PRIMARY KEY, username TEXT NOT NULL, csrfToken TEXT NOT NULL, expiresAt INTEGER NOT NULL, createdAt INTEGER NOT NULL)`)
    const columns = new Set((db.pragma('table_info(auth_sessions)') as { name: string }[]).map((column) => column.name))
    for (const [name, sql] of [
      ['role', "ALTER TABLE auth_sessions ADD COLUMN role TEXT NOT NULL DEFAULT 'admin'"],
      ['employeeId', 'ALTER TABLE auth_sessions ADD COLUMN employeeId TEXT'],
      ['workspaceId', 'ALTER TABLE auth_sessions ADD COLUMN workspaceId TEXT'],
      ['mustSetPassword', 'ALTER TABLE auth_sessions ADD COLUMN mustSetPassword INTEGER NOT NULL DEFAULT 0'],
      ['weakPassword', 'ALTER TABLE auth_sessions ADD COLUMN weakPassword INTEGER NOT NULL DEFAULT 0'],
      ['permissions', 'ALTER TABLE auth_sessions ADD COLUMN permissions TEXT'],
    ] as const) if (!columns.has(name)) db.exec(sql)
    db.exec('CREATE TABLE IF NOT EXISTS employee_accounts (id TEXT PRIMARY KEY, workspaceId TEXT NOT NULL, employeeId TEXT NOT NULL, username TEXT NOT NULL, passwordVerifier TEXT, activationHash TEXT, enabled INTEGER NOT NULL DEFAULT 1, permissions TEXT, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, UNIQUE(workspaceId, employeeId), UNIQUE(workspaceId, username))')
    const accountColumns = new Set((db.pragma('table_info(employee_accounts)') as { name: string }[]).map((column) => column.name))
    if (!accountColumns.has('permissions')) db.exec('ALTER TABLE employee_accounts ADD COLUMN permissions TEXT')
  }

  create(username: string, identity: Partial<Pick<Session, 'role' | 'employeeId' | 'workspaceId' | 'mustSetPassword' | 'weakPassword' | 'permissions'>> = {}): { token: string; session: Session } {
    const token = crypto.randomBytes(32).toString('base64url')
    const session: Session = { tokenHash: hashSessionToken(token), username, csrfToken: crypto.randomBytes(24).toString('base64url'), expiresAt: Date.now() + this.ttlMs, role: identity.role ?? 'admin', employeeId: identity.employeeId ?? null, workspaceId: identity.workspaceId ?? null, mustSetPassword: identity.mustSetPassword ?? false, weakPassword: identity.weakPassword ?? false, permissions: identity.permissions ?? null }
    this.db.prepare('INSERT INTO auth_sessions (tokenHash, username, csrfToken, expiresAt, createdAt, role, employeeId, workspaceId, mustSetPassword, weakPassword, permissions) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(session.tokenHash, session.username, session.csrfToken, session.expiresAt, Date.now(), session.role, session.employeeId, session.workspaceId, Number(session.mustSetPassword), Number(session.weakPassword), permissionsToText(session.permissions))
    return { token, session }
  }

  get(token: string): Session | null {
    const raw = this.db.prepare('SELECT tokenHash, username, csrfToken, expiresAt, role, employeeId, workspaceId, mustSetPassword, weakPassword, permissions FROM auth_sessions WHERE tokenHash = ?').get(hashSessionToken(token)) as (Omit<Session, 'mustSetPassword' | 'weakPassword'> & { mustSetPassword: number; weakPassword: number; permissions: string | null }) | undefined
    const row = raw ? { ...raw, mustSetPassword: Boolean(raw.mustSetPassword), weakPassword: Boolean(raw.weakPassword), permissions: raw.role === 'worker' ? permissionsFromText(raw.permissions) : null } : undefined
    if (!row || row.expiresAt <= Date.now()) {
      if (row) this.revoke(token)
      return null
    }
    return row
  }

  revoke(token: string): void {
    this.db.prepare('DELETE FROM auth_sessions WHERE tokenHash = ?').run(hashSessionToken(token))
  }

  createEmployeeAccount(workspaceId: string, employeeId: string, username: string, activationCode: string): void {
    const existing = this.db.prepare('SELECT id FROM employee_accounts WHERE workspaceId = ? AND employeeId = ?').get(workspaceId, employeeId) as { id: string } | undefined
    const now = Date.now()
    if (existing) {
      this.db.prepare('UPDATE employee_accounts SET username = ?, passwordVerifier = NULL, activationHash = ?, enabled = 1, updatedAt = ? WHERE id = ?').run(username, hashSessionToken(activationCode), now, existing.id)
      this.db.prepare('DELETE FROM auth_sessions WHERE workspaceId = ? AND employeeId = ?').run(workspaceId, employeeId)
    }
    else this.db.prepare('INSERT INTO employee_accounts (id, workspaceId, employeeId, username, passwordVerifier, activationHash, enabled, createdAt, updatedAt) VALUES (?, ?, ?, ?, NULL, ?, 1, ?, ?)').run(crypto.randomUUID(), workspaceId, employeeId, username, hashSessionToken(activationCode), now, now)
  }

  /** 员工登录名在所有工作区共享命名空间，避免登录时无法判断同名账号。 */
  employeeUsernameConflict(username: string, workspaceId: string, employeeId?: string): boolean {
    const rows = this.db.prepare(
      'SELECT workspaceId, employeeId FROM employee_accounts WHERE lower(username) = lower(?)',
    ).all(username) as { workspaceId: string; employeeId: string }[]
    return rows.some((row) => row.workspaceId !== workspaceId || row.employeeId !== employeeId)
  }

  employeeAccount(username: string, workspaceId?: string): { id: string; workspaceId: string; employeeId: string; username: string; passwordVerifier: string | null; activationHash: string | null; enabled: number; permissions: WorkerAccess | null } | undefined {
    const row = workspaceId
      ? this.db.prepare('SELECT * FROM employee_accounts WHERE username = ? AND workspaceId = ? AND enabled = 1').get(username, workspaceId)
      : this.db.prepare('SELECT * FROM employee_accounts WHERE username = ? AND enabled = 1 ORDER BY updatedAt DESC LIMIT 1').get(username)
    const raw = row as { id: string; workspaceId: string; employeeId: string; username: string; passwordVerifier: string | null; activationHash: string | null; enabled: number; permissions: string | null } | undefined
    return raw ? { ...raw, permissions: permissionsFromText(raw.permissions) } : undefined
  }

  employeeAccountForEmployee(workspaceId: string, employeeId: string) {
    const raw = this.db.prepare('SELECT * FROM employee_accounts WHERE workspaceId = ? AND employeeId = ?').get(workspaceId, employeeId) as { id: string; workspaceId: string; employeeId: string; username: string; passwordVerifier: string | null; activationHash: string | null; enabled: number; permissions: string | null } | undefined
    return raw ? { ...raw, permissions: permissionsFromText(raw.permissions) } : undefined
  }

  completeEmployeeActivation(accountId: string, passwordVerifier: string): void {
    this.db.prepare('UPDATE employee_accounts SET passwordVerifier = ?, activationHash = NULL, updatedAt = ? WHERE id = ? AND enabled = 1').run(passwordVerifier, Date.now(), accountId)
  }

  setEmployeeAccountEnabled(workspaceId: string, employeeId: string, enabled: boolean): void {
    this.db.prepare('UPDATE employee_accounts SET enabled = ?, updatedAt = ? WHERE workspaceId = ? AND employeeId = ?').run(Number(enabled), Date.now(), workspaceId, employeeId)
    if (!enabled) this.db.prepare('DELETE FROM auth_sessions WHERE workspaceId = ? AND employeeId = ?').run(workspaceId, employeeId)
  }

  setEmployeeAccountPermissions(workspaceId: string, employeeId: string, permissions: WorkerAccess): void {
    this.db.prepare('UPDATE employee_accounts SET permissions = ?, updatedAt = ? WHERE workspaceId = ? AND employeeId = ?').run(permissionsToText(permissions), Date.now(), workspaceId, employeeId)
    this.db.prepare('DELETE FROM auth_sessions WHERE workspaceId = ? AND employeeId = ?').run(workspaceId, employeeId)
  }

  listEmployeeAccounts(workspaceId: string) {
    const rows = this.db.prepare('SELECT employeeId, username, enabled, passwordVerifier, activationHash, permissions FROM employee_accounts WHERE workspaceId = ? ORDER BY username').all(workspaceId) as { employeeId: string; username: string; enabled: number; passwordVerifier: string | null; activationHash: string | null; permissions: string | null }[]
    return rows.map((row) => ({ ...row, permissions: permissionsFromText(row.permissions) }))
  }
}
