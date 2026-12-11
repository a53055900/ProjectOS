import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import Database from 'better-sqlite3'
import { SCHEMA_SQL } from '../src/db/schema.js'
import { buildApp } from '../src/app.js'
import { hashPassword } from '../src/auth/crypto.js'

/**
 * 员工账号的「自助接口」回归测试
 *
 * 背景：个人信息中心（/auth/profile、改密、登录记录）和头像上传（/blobs）都属于
 * 员工自己的数据，不该被业务模块权限拦住。早期版本里员工打开「个人信息」直接
 * 403「员工账号无权查看此内容」，这里锁死行为，防止再退化。
 */
let app: Awaited<ReturnType<typeof buildApp>>
let dataDir = ''

beforeAll(async () => {
  delete process.env.PROJECTOS_TEST_AUTH_BYPASS
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'projectos-self-service-'))
  process.env.PROJECTOS_DATA_DIR = dataDir
  process.env.PROJECTOS_DB_PATH = path.join(dataDir, 'projectos.db')
  process.env.PROJECTOS_FILES_DIR = path.join(dataDir, 'uploads')
  fs.mkdirSync(process.env.PROJECTOS_FILES_DIR, { recursive: true })
  const legacyDb = new Database(process.env.PROJECTOS_DB_PATH)
  legacyDb.exec(SCHEMA_SQL)
  const now = new Date().toISOString()
  legacyDb
    .prepare(
      'INSERT INTO employees (id, name, code, department, position, status, projectIds, avatarHue, deletedAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run('employee-1', '李四', 'E-2', '施工部', '施工员', 'active', '[]', 200, null, now, now)
  legacyDb.close()
  process.env.PROJECTOS_ADMIN_USERNAME = 'admin'
  process.env.PROJECTOS_ADMIN_PASSWORD_VERIFIER = await hashPassword('secure-test-passphrase')
  app = await buildApp()
})

afterAll(async () => {
  await app.close()
  fs.rmSync(dataDir, { recursive: true, force: true })
})

async function workerSession() {
  const adminLogin = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'admin', password: 'secure-test-passphrase' } })
  const adminHeaders = {
    cookie: String(adminLogin.headers['set-cookie']).split(';')[0],
    origin: 'http://localhost',
    host: 'localhost',
    'x-projectos-csrf': adminLogin.json().data.csrfToken,
    'x-projectos-workspace': 'legacy',
  }
  const provisioned = await app.inject({ method: 'POST', url: '/api/v1/auth/accounts', headers: adminHeaders, payload: { employeeId: 'employee-1' } })
  const activationCode = provisioned.json().data.activationCode as string
  await app.inject({
    method: 'POST',
    url: '/api/v1/auth/accounts/permissions',
    headers: adminHeaders,
    // 只给「项目」查看权，其余模块一律没有权限
    payload: { employeeId: 'employee-1', view: ['project'], edit: [] },
  })
  const login = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: '李四', password: activationCode } })
  const loginHeaders = {
    cookie: String(login.headers['set-cookie']).split(';')[0],
    origin: 'http://localhost',
    host: 'localhost',
    'x-projectos-csrf': login.json().data.csrfToken,
  }
  const setup = await app.inject({ method: 'POST', url: '/api/v1/auth/set-password', headers: loginHeaders, payload: { password: 'p' } })
  return {
    cookie: String(setup.headers['set-cookie']).split(';')[0],
    csrf: setup.json().data.csrfToken as string,
  }
}

describe('员工账号的自助接口不被模块权限拦截', () => {
  it('个人信息 / 改密 / 登录记录 / 头像存储都不返回 403', async () => {
    const w = await workerSession()
    const base = { cookie: w.cookie, 'x-projectos-workspace': 'legacy' }
    const write = { ...base, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': w.csrf }

    const profile = await app.inject({ method: 'GET', url: '/api/v1/auth/profile', headers: base })
    expect(profile.statusCode).not.toBe(403)

    const audit = await app.inject({ method: 'GET', url: '/api/v1/auth/login-audit/mine', headers: base })
    expect(audit.statusCode).not.toBe(403)

    // 头像上传走 /blobs/upload；没有 multipart 体时应当报参数错误，而不是权限错误
    const upload = await app.inject({ method: 'POST', url: '/api/v1/blobs/upload', headers: write, payload: {} })
    expect(upload.statusCode).not.toBe(403)
  })

  it('业务模块权限仍然生效：没有员工权限就看不了员工列表', async () => {
    const w = await workerSession()
    const res = await app.inject({ method: 'GET', url: '/api/v1/employees', headers: { cookie: w.cookie, 'x-projectos-workspace': 'legacy' } })
    expect(res.statusCode).toBe(403)
    expect(res.json().error.code).toBe('MODULE_VIEW_FORBIDDEN')
  })
})