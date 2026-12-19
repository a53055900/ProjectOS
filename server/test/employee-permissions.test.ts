import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import Database from 'better-sqlite3'
import { SCHEMA_SQL } from '../src/db/schema.js'
import { buildApp } from '../src/app.js'
import { hashPassword } from '../src/auth/crypto.js'
import { defaultWorkerAccess, normalizeWorkerAccess, workerAccessFor, RESOURCE_MODULE, aggregateModule } from '../src/auth/permissions.js'

let app: Awaited<ReturnType<typeof buildApp>>
let dataDir = ''

beforeAll(async () => {
  delete process.env.PROJECTOS_TEST_AUTH_BYPASS
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'projectos-employee-perm-'))
  process.env.PROJECTOS_DATA_DIR = dataDir
  process.env.PROJECTOS_DB_PATH = path.join(dataDir, 'projectos.db')
  process.env.PROJECTOS_FILES_DIR = path.join(dataDir, 'uploads')
  fs.mkdirSync(process.env.PROJECTOS_FILES_DIR, { recursive: true })
  const legacyDb = new Database(process.env.PROJECTOS_DB_PATH)
  legacyDb.exec(SCHEMA_SQL)
  const insertEmployee = legacyDb.prepare('INSERT INTO employees (id, name, code, department, position, status, projectIds, avatarHue, deletedAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
  insertEmployee.run('employee-1', '张三', 'E-1', '施工部', '施工员', 'active', '[]', 180, null, new Date().toISOString(), new Date().toISOString())
  legacyDb.prepare('INSERT INTO projects (id, name, code, status, progress, progressMode, contactIds, memberIds, deletedAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('project-1', '项目一', '', 'building', 0, 'auto', '[]', '["employee-1"]', null, 'now', 'now')
  legacyDb.prepare('INSERT INTO tasks (id, projectId, name, ownerId, memberIds, startDate, dueDate, status, progress, priority, "order", dependencies, bomItemIds, deletedAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('task-1', 'project-1', '安装', 'employee-1', '[]', '', '', 'doing', 10, 'medium', 0, '[]', '[]', null, 'now', 'now')
  legacyDb.close()
  process.env.PROJECTOS_ADMIN_USERNAME = 'admin'
  process.env.PROJECTOS_ADMIN_PASSWORD_VERIFIER = await hashPassword('secure-test-passphrase')
  app = await buildApp()
})

afterAll(async () => {
  await app.close()
  fs.rmSync(dataDir, { recursive: true, force: true })
})

async function adminSession() {
  const login = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'admin', password: 'secure-test-passphrase' } })
  return { cookie: String(login.headers['set-cookie']).split(';')[0], csrf: login.json().data.csrfToken }
}

describe('worker permission configuration', () => {
  it('normalizes access lists and resolves resources to modules', () => {
    expect(normalizeWorkerAccess({ view: ['project', 'report', 'unknown'], edit: ['report', 'task'] })).toEqual({ view: ['project', 'report'], edit: ['report'] })
    expect(workerAccessFor(null, 'task')).toBe('edit')
    expect(workerAccessFor({ view: ['report'], edit: ['report'] }, 'task')).toBe('none')
    expect(RESOURCE_MODULE['reports']).toBe('report')
    expect(RESOURCE_MODULE['photos']).toBe('photo')
    expect(RESOURCE_MODULE['employees']).toBe('employee')
    expect(aggregateModule('/api/v1/aggregates/dashboard')).toBe('dashboard')
    expect(aggregateModule('/api/v1/aggregates/costs/evm')).toBe('cost')
    expect(defaultWorkerAccess().edit).toEqual(['task', 'report', 'photo'])
  })

  it('lets an administrator set per-employee view/edit permissions and enforces them on the API', async () => {
    const admin = await adminSession()
    const provisioned = await app.inject({
      method: 'POST', url: '/api/v1/auth/accounts',
      headers: { cookie: admin.cookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': admin.csrf, 'x-projectos-workspace': 'legacy' },
      payload: { employeeId: 'employee-1' },
    })
    expect(provisioned.statusCode).toBe(201)
    const activationCode = provisioned.json().data.activationCode as string

    const setPermissions = await app.inject({
      method: 'POST', url: '/api/v1/auth/accounts/permissions',
      headers: { cookie: admin.cookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': admin.csrf, 'x-projectos-workspace': 'legacy' },
      payload: { employeeId: 'employee-1', view: ['project', 'report', 'photo'], edit: ['report', 'photo'] },
    })
    expect(setPermissions.statusCode).toBe(200)
    expect(setPermissions.json().data).toEqual({ employeeId: 'employee-1', view: ['project', 'report', 'photo'], edit: ['report', 'photo'], actions: null, audited: true })

    // A3：授权变更必须留痕（谁、对象、旧值、新值、理由）
    const audit = await app.inject({ method: 'GET', url: '/api/v1/audit-logs?limit=50', headers: { cookie: admin.cookie, 'x-projectos-workspace': 'legacy' } })
    expect(audit.statusCode).toBe(200)
    const logs = (audit.json().items ?? audit.json().data ?? []) as Array<{ entity?: string; entityId?: string; action?: string; after?: string }>
    const hit = logs.find((l) => l.entity === 'employeePermission' && l.entityId === 'employee-1')
    expect(hit, '权限变更应写入审计日志').toBeTruthy()
    expect(hit?.after ?? '').toContain('"view"')
    expect(hit?.action).toBe('grant')

    const login = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: '张三', password: activationCode } })
    expect(login.statusCode).toBe(200)
    const setup = await app.inject({ method: 'POST', url: '/api/v1/auth/set-password', headers: { cookie: String(login.headers['set-cookie']).split(';')[0], origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': login.json().data.csrfToken }, payload: { password: 'p' } })
    const cookie = String(setup.headers['set-cookie']).split(';')[0]
    const csrf = setup.json().data.csrfToken as string

    const canReadProject = await app.inject({ method: 'GET', url: '/api/v1/projects', headers: { cookie, 'x-projectos-workspace': 'legacy' } })
    expect(canReadProject.statusCode).toBe(200)
    const cannotReadEmployee = await app.inject({ method: 'GET', url: '/api/v1/employees', headers: { cookie, 'x-projectos-workspace': 'legacy' } })
    expect(cannotReadEmployee.statusCode).toBe(403)
    expect(cannotReadEmployee.json().error.code).toBe('MODULE_VIEW_FORBIDDEN')

    const cannotUpdateTask = await app.inject({ method: 'PATCH', url: '/api/v1/tasks/task-1', headers: { cookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': csrf, 'x-projectos-workspace': 'legacy' }, payload: { progress: 50 } })
    expect(cannotUpdateTask.statusCode).toBe(403)
    const ownReport = await app.inject({ method: 'POST', url: '/api/v1/reports', headers: { cookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': csrf, 'x-projectos-workspace': 'legacy' }, payload: { id: 'report-own', projectId: 'project-1', date: '2026-10-26', location: '', content: '我的日报', taskIds: [], startTime: '08:00', endTime: '17:00', hours: 8, photoIds: [] } })
    expect(ownReport.statusCode).toBe(201)
    expect(ownReport.json().employeeId).toBe('employee-1')

    // 七动作：同模块查看/编辑权之下，动作清单可再收窄；未配置动作时保持旧行为
    const narrow = await app.inject({
      method: 'POST', url: '/api/v1/auth/accounts/permissions',
      headers: { cookie: admin.cookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': admin.csrf, 'x-projectos-workspace': 'legacy' },
      payload: { employeeId: 'employee-1', view: ['task'], edit: ['task'], actions: { task: ['create'] } },
    })
    expect(narrow.statusCode).toBe(200)
    expect(narrow.json().data.actions).toEqual({ task: ['create'] })
    // 权限变更会让旧会话失效，员工需重新登录（防止旧令牌绕过新授权）
    const relogin1 = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: '张三', password: 'p' } })
    expect(relogin1.statusCode).toBe(200)
    const cookie1 = String(relogin1.headers['set-cookie']).split(';')[0]
    const csrf1 = relogin1.json().data.csrfToken as string
    const blockedUpdate = await app.inject({ method: 'PATCH', url: '/api/v1/tasks/task-1', headers: { cookie: cookie1, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': csrf1, 'x-projectos-workspace': 'legacy' }, payload: { progress: 60 } })
    expect(blockedUpdate.statusCode).toBe(403)
    expect(blockedUpdate.json().error.code).toBe('ACTION_FORBIDDEN')

    const widen = await app.inject({
      method: 'POST', url: '/api/v1/auth/accounts/permissions',
      headers: { cookie: admin.cookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': admin.csrf, 'x-projectos-workspace': 'legacy' },
      payload: { employeeId: 'employee-1', view: ['task'], edit: ['task'], actions: { task: ['update'] } },
    })
    expect(widen.statusCode).toBe(200)
    const relogin2 = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: '张三', password: 'p' } })
    const cookie2 = String(relogin2.headers['set-cookie']).split(';')[0]
    const csrf2 = relogin2.json().data.csrfToken as string
    const allowedUpdate = await app.inject({ method: 'PATCH', url: '/api/v1/tasks/task-1', headers: { cookie: cookie2, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': csrf2, 'x-projectos-workspace': 'legacy' }, payload: { progress: 60 } })
    expect(allowedUpdate.json().error?.code ?? '').not.toBe('ACTION_FORBIDDEN')
  })
})
