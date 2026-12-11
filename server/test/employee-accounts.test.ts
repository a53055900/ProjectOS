import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import Database from 'better-sqlite3'
import { SCHEMA_SQL } from '../src/db/schema.js'
import { buildApp } from '../src/app.js'
import { hashPassword } from '../src/auth/crypto.js'

let app: Awaited<ReturnType<typeof buildApp>>
let dataDir = ''

beforeAll(async () => {
  delete process.env.PROJECTOS_TEST_AUTH_BYPASS
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'projectos-employee-auth-'))
  process.env.PROJECTOS_DATA_DIR = dataDir
  process.env.PROJECTOS_DB_PATH = path.join(dataDir, 'projectos.db')
  process.env.PROJECTOS_FILES_DIR = path.join(dataDir, 'uploads')
  fs.mkdirSync(process.env.PROJECTOS_FILES_DIR, { recursive: true })
  const legacyDb = new Database(process.env.PROJECTOS_DB_PATH)
  legacyDb.exec(SCHEMA_SQL)
  legacyDb.prepare('INSERT INTO employees (id, name, code, department, position, status, projectIds, avatarHue, deletedAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('employee-1', '张三', 'E-1', '施工部', '施工员', 'active', '[]', 180, null, new Date().toISOString(), new Date().toISOString())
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

describe('employee accounts', () => {
  it('lets an administrator provision an employee and requires activation before setting a password', async () => {
    const admin = await adminSession()
    const provisioned = await app.inject({
      method: 'POST', url: '/api/v1/auth/accounts',
      headers: { cookie: admin.cookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': admin.csrf, 'x-projectos-workspace': 'legacy' },
      payload: { employeeId: 'employee-1' },
    })
    expect(provisioned.statusCode).toBe(201)
    expect(provisioned.json().data.username).toBe('张三')
    const activationCode = provisioned.json().data.activationCode as string

    const firstLogin = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: '张三', password: activationCode } })
    expect(firstLogin.statusCode).toBe(200)
    expect(firstLogin.json().data.mustSetPassword).toBe(true)

    const temporaryCookie = String(firstLogin.headers['set-cookie']).split(';')[0]
    const csrf = firstLogin.json().data.csrfToken as string
    const setup = await app.inject({
      method: 'POST', url: '/api/v1/auth/set-password',
      headers: { cookie: temporaryCookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': csrf },
      payload: { password: 'x' },
    })
    expect(setup.statusCode).toBe(200)
    expect(setup.json().data.mustSetPassword).toBe(false)

    const employeeCookie = String(setup.headers['set-cookie']).split(';')[0]
    const employeeRead = await app.inject({ method: 'GET', url: '/api/v1/employees', headers: { cookie: employeeCookie, 'x-projectos-workspace': 'legacy' } })
    expect(employeeRead.statusCode).toBe(200)
    const forbiddenWrite = await app.inject({
      method: 'POST', url: '/api/v1/projects',
      headers: { cookie: employeeCookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': setup.json().data.csrfToken, 'x-projectos-workspace': 'legacy' },
      payload: { id: 'employee-project', name: '不允许员工创建项目' },
    })
    expect(forbiddenWrite.statusCode).toBe(403)
    expect(forbiddenWrite.json().error.code).toBe('MODULE_EDIT_FORBIDDEN')

    const otherWorkspace = await app.inject({
      method: 'POST', url: '/api/v1/workspaces',
      headers: { cookie: admin.cookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': admin.csrf },
      payload: { name: '隔离测试工作区' },
    })
    expect(otherWorkspace.statusCode).toBe(201)
    const crossWorkspaceRead = await app.inject({ method: 'GET', url: '/api/v1/projects', headers: { cookie: employeeCookie, 'x-projectos-workspace': otherWorkspace.json().data.id } })
    expect(crossWorkspaceRead.statusCode).toBe(403)
    expect(crossWorkspaceRead.json().error.code).toBe('WORKSPACE_FORBIDDEN')
    const otherDb = new Database(path.join(dataDir, 'workspaces', `${otherWorkspace.json().data.id}.db`))
    otherDb.prepare('INSERT INTO employees (id, name, code, department, position, status, projectIds, avatarHue, deletedAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run('employee-other-workspace', '张三', 'E-OTHER', '施工部', '施工员', 'active', '[]', 180, null, 'now', 'now')
    otherDb.close()

    const crossWorkspaceAccount = await app.inject({
      method: 'POST', url: '/api/v1/auth/accounts',
      headers: { cookie: admin.cookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': admin.csrf, 'x-projectos-workspace': otherWorkspace.json().data.id },
      payload: { employeeId: 'employee-other-workspace' },
    })
    expect(crossWorkspaceAccount.statusCode).toBe(409)
    expect(crossWorkspaceAccount.json().error.code).toBe('DUPLICATE_USERNAME')
  })

  it('allows an employee to read all projects and only update progress on an assigned task', async () => {
    const db = new Database(process.env.PROJECTOS_DB_PATH!)
    db.prepare('INSERT INTO projects (id, name, code, status, progress, progressMode, contactIds, memberIds, deletedAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run('project-1', '项目一', '', 'building', 0, 'auto', '[]', '["employee-1"]', null, 'now', 'now')
    db.prepare('INSERT INTO projects (id, name, code, status, progress, progressMode, contactIds, memberIds, deletedAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run('project-2', '项目二', '', 'building', 0, 'auto', '[]', '[]', null, 'now', 'now')
    db.prepare('INSERT INTO tasks (id, projectId, name, ownerId, memberIds, startDate, dueDate, status, progress, priority, "order", dependencies, bomItemIds, deletedAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run('task-1', 'project-1', '安装', 'employee-1', '[]', '', '', 'doing', 10, 'medium', 0, '[]', '[]', null, 'now', 'now')
    db.close()
    const admin = await adminSession()
    const provisioned = await app.inject({ method: 'POST', url: '/api/v1/auth/accounts', headers: { cookie: admin.cookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': admin.csrf, 'x-projectos-workspace': 'legacy' }, payload: { employeeId: 'employee-1' } })
    const code = provisioned.json().data.activationCode as string
    const login = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: '张三', password: code } })
    const setup = await app.inject({ method: 'POST', url: '/api/v1/auth/set-password', headers: { cookie: String(login.headers['set-cookie']).split(';')[0], origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': login.json().data.csrfToken }, payload: { password: 'p' } })
    const cookie = String(setup.headers['set-cookie']).split(';')[0]
    const csrf = setup.json().data.csrfToken as string
    expect((await app.inject({ method: 'GET', url: '/api/v1/projects', headers: { cookie, 'x-projectos-workspace': 'legacy' } })).statusCode).toBe(200)
    const progress = await app.inject({ method: 'PATCH', url: '/api/v1/tasks/task-1', headers: { cookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': csrf, 'x-projectos-workspace': 'legacy' }, payload: { progress: 45 } })
    expect(progress.statusCode).toBe(200)
    const scopeWrite = await app.inject({ method: 'PATCH', url: '/api/v1/tasks/task-1', headers: { cookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': csrf, 'x-projectos-workspace': 'legacy' }, payload: { name: '越权修改任务' } })
    expect(scopeWrite.statusCode).toBe(403)
    const taskDb = new Database(process.env.PROJECTOS_DB_PATH!)
    taskDb.prepare('INSERT INTO employees (id, name, code, department, position, status, projectIds, avatarHue, deletedAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run('employee-2', '李四', 'E-2', '施工部', '施工员', 'active', '[]', 210, null, 'now', 'now')
    taskDb.prepare('INSERT INTO tasks (id, projectId, name, ownerId, memberIds, startDate, dueDate, status, progress, priority, "order", dependencies, bomItemIds, deletedAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run('task-unassigned', 'project-1', '未分配任务', 'employee-2', '[]', '', '', 'doing', 10, 'medium', 1, '[]', '[]', null, 'now', 'now')
    taskDb.close()
    const unassignedProgress = await app.inject({ method: 'PATCH', url: '/api/v1/tasks/task-unassigned', headers: { cookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': csrf, 'x-projectos-workspace': 'legacy' }, payload: { progress: 80 } })
    expect(unassignedProgress.statusCode).toBe(403)
    expect(unassignedProgress.json().error.code).toBe('TASK_SCOPE_FORBIDDEN')

    const otherReportDb = new Database(process.env.PROJECTOS_DB_PATH!)
    otherReportDb.prepare('INSERT INTO reports (id, projectId, employeeId, date, location, content, taskIds, startTime, endTime, hours, problems, planTomorrow, photoIds, deletedAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run('report-other', 'project-1', 'employee-2', '2026-10-26', '', '他人日报', '[]', '08:00', '17:00', 8, '', '', '[]', null, 'now', 'now')
    otherReportDb.close()
    const ownReport = await app.inject({ method: 'POST', url: '/api/v1/reports', headers: { cookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': csrf, 'x-projectos-workspace': 'legacy' }, payload: { id: 'report-own', projectId: 'project-1', date: '2026-10-26', location: '', content: '我的日报', taskIds: [], startTime: '08:00', endTime: '17:00', hours: 8, photoIds: [] } })
    expect(ownReport.statusCode).toBe(201)
    expect(ownReport.json().employeeId).toBe('employee-1')
    const otherReportEdit = await app.inject({ method: 'PATCH', url: '/api/v1/reports/report-other', headers: { cookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': csrf, 'x-projectos-workspace': 'legacy' }, payload: { content: '越权修改' } })
    expect(otherReportEdit.statusCode).toBe(403)
    const moveOwnReport = await app.inject({ method: 'PATCH', url: '/api/v1/reports/report-own', headers: { cookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': csrf, 'x-projectos-workspace': 'legacy' }, payload: { projectId: 'project-2' } })
    expect(moveOwnReport.statusCode).toBe(403)

    const wrongWorkQty = await app.inject({ method: 'POST', url: '/api/v1/work-qty', headers: { cookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': csrf, 'x-projectos-workspace': 'legacy' }, payload: { id: 'workqty-forbidden', projectId: 'project-1', reportId: 'report-own', employeeId: 'employee-2', date: '2026-10-26', target: '摄像机', unit: '台', quantity: 2 } })
    expect(wrongWorkQty.statusCode).toBe(403)
    const workQtyForOtherReport = await app.inject({ method: 'POST', url: '/api/v1/work-qty', headers: { cookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': csrf, 'x-projectos-workspace': 'legacy' }, payload: { id: 'workqty-other-report', projectId: 'project-1', reportId: 'report-other', date: '2026-10-26', target: '摄像机', unit: '台', quantity: 2 } })
    expect(workQtyForOtherReport.statusCode).toBe(403)
    const ownWorkQty = await app.inject({ method: 'POST', url: '/api/v1/work-qty', headers: { cookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': csrf, 'x-projectos-workspace': 'legacy' }, payload: { id: 'workqty-own', projectId: 'project-1', reportId: 'report-own', date: '2026-10-26', target: '摄像机', unit: '台', quantity: 2 } })
    expect(ownWorkQty.statusCode).toBe(201)
    expect(ownWorkQty.json().employeeId).toBe('employee-1')
    const moveWorkQtyToOtherReport = await app.inject({ method: 'PATCH', url: '/api/v1/work-qty/workqty-own', headers: { cookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': csrf, 'x-projectos-workspace': 'legacy' }, payload: { reportId: 'report-other' } })
    expect(moveWorkQtyToOtherReport.statusCode).toBe(403)

    const photoDb = new Database(process.env.PROJECTOS_DB_PATH!)
    const insertPhoto = photoDb.prepare('INSERT INTO photos (id, projectId, name, category, fileId, date, employeeId, taskId, size, remark, deletedAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    insertPhoto.run('photo-other', 'project-1', '其他员工照片', 'during', 'blob-other', '2026-01-01', 'employee-other', null, 1, '', null, 'now', 'now')
    insertPhoto.run('photo-own', 'project-1', '当前员工照片', 'during', 'blob-own', '2026-01-01', 'employee-1', null, 1, '', null, 'now', 'now')
    photoDb.close()
    const otherPhotoDelete = await app.inject({ method: 'DELETE', url: '/api/v1/photos/photo-other', headers: { cookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': csrf, 'x-projectos-workspace': 'legacy' } })
    expect(otherPhotoDelete.statusCode).toBe(403)
    const ownPhotoDelete = await app.inject({ method: 'DELETE', url: '/api/v1/photos/photo-own', headers: { cookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': csrf, 'x-projectos-workspace': 'legacy' } })
    expect(ownPhotoDelete.statusCode).toBe(200)
  })
})
