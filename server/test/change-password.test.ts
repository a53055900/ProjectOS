import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import Database from 'better-sqlite3'
import { SCHEMA_SQL } from '../src/db/schema.js'
import { buildApp } from '../src/app.js'
import { hashPassword, verifyPassword } from '../src/auth/crypto.js'
import { passwordProblem, writeAdminVerifier } from '../src/auth/passwordPolicy.js'

/**
 * 管理员改密闭环：secret 文件方式（生产用的就是这条路径）
 * 覆盖：策略校验 → 旧密码校验 → 写回 secret 文件 → 新密码可登录、旧密码失效 → 会话失效
 */
let app: Awaited<ReturnType<typeof buildApp>>
let secretFile: string
const OLD = 'initial-strong-pass-1'

beforeAll(async () => {
  delete process.env.PROJECTOS_TEST_AUTH_BYPASS
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'projectos-chpwd-'))
  process.env.PROJECTOS_DATA_DIR = dir
  process.env.PROJECTOS_DB_PATH = path.join(dir, 'projectos.db')
  process.env.PROJECTOS_FILES_DIR = path.join(dir, 'uploads')
  fs.mkdirSync(process.env.PROJECTOS_FILES_DIR, { recursive: true })
  const legacyDb = new Database(process.env.PROJECTOS_DB_PATH)
  legacyDb.exec(SCHEMA_SQL)
  legacyDb.close()

  secretFile = path.join(dir, 'projectos.secret')
  fs.writeFileSync(
    secretFile,
    [
      'PROJECTOS_ADMIN_USERNAME=admin',
      `PROJECTOS_ADMIN_PASSWORD_VERIFIER=${await hashPassword(OLD)}`,
      '',
    ].join('\n'),
    { mode: 0o600 },
  )
  process.env.PROJECTOS_SECRET_FILE = secretFile
  delete process.env.PROJECTOS_ADMIN_PASSWORD_VERIFIER
  delete process.env.PROJECTOS_ADMIN_USERNAME
  app = await buildApp()
})

afterAll(async () => {
  await app.close()
  const dir = process.env.PROJECTOS_DATA_DIR
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
})

async function login(password: string) {
  return app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'admin', password } })
}

describe('密码策略', () => {
  it('8–64 位且字母数字混合，不能与账号名相同，也不许常见弱口令', () => {
    expect(passwordProblem('')).toMatch(/不能为空/)
    expect(passwordProblem('123')).toMatch(/至少 8 位/)
    expect(passwordProblem('a'.repeat(65))).toMatch(/最多 64 位/)
    expect(passwordProblem('admin', 'admin')).toMatch(/不能和账号名一样/)
    // r207：纯数字 / 纯字母不再放行，必须字母 + 数字
    expect(passwordProblem('88421900', 'worker01')).toMatch(/字母和数字/)
    expect(passwordProblem('abcdefgh', 'worker01')).toMatch(/字母和数字/)
    expect(passwordProblem('12345678')).toMatch(/太常见/)
    expect(passwordProblem('password123')).toMatch(/太常见/)
    // 现场工人用手机改密：不强制大写/符号，只要求 8 位字母数字
    expect(passwordProblem('site2026', 'worker01')).toBeNull()
    expect(passwordProblem('Site2026abc')).toBeNull()
  })

  it('写回 secret 文件时保留其它键并维持 0600', () => {
    const tmp = path.join(process.env.PROJECTOS_DATA_DIR!, 'unit.secret')
    fs.writeFileSync(tmp, 'PROJECTOS_ADMIN_USERNAME=boss\nPROJECTOS_ADMIN_PASSWORD_VERIFIER=old\n', { mode: 0o600 })
    writeAdminVerifier(tmp, 'scrypt$new')
    const text = fs.readFileSync(tmp, 'utf8')
    expect(text).toContain('PROJECTOS_ADMIN_USERNAME=boss')
    expect(text).toContain('PROJECTOS_ADMIN_PASSWORD_VERIFIER=scrypt$new')
    expect(fs.statSync(tmp).mode & 0o077).toBe(0)
  })
})

describe('POST /auth/change-password', () => {
  it('未登录直接拒绝', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/change-password',
      payload: { currentPassword: OLD, newPassword: 'Whatever2026x' },
    })
    expect(res.statusCode).toBe(401)
  })

  it('新密码太弱 / 旧密码错误 / 新旧相同 都返回 400 且不改密', async () => {
    const first = await login(OLD)
    const cookie = String(first.headers['set-cookie']).split(';')[0]
    const csrf = first.json().data.csrfToken as string
    const headers = { cookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': csrf }

    const weak = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/change-password',
      headers,
      payload: { currentPassword: OLD, newPassword: '123' },
    })
    expect(weak.statusCode).toBe(400)
    expect(weak.json().error.code).toBe('PASSWORD_TOO_WEAK')

    const wrong = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/change-password',
      headers,
      payload: { currentPassword: 'not-the-password', newPassword: 'BrandNew2026x' },
    })
    expect(wrong.statusCode).toBe(400)
    expect(wrong.json().error.code).toBe('CURRENT_PASSWORD_INVALID')

    const same = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/change-password',
      headers,
      payload: { currentPassword: OLD, newPassword: OLD },
    })
    expect(same.statusCode).toBe(400)
    expect(same.json().error.code).toBe('PASSWORD_UNCHANGED')

    // 三次失败后原密码依旧可用
    expect((await login(OLD)).statusCode).toBe(200)
  })

  it('改密成功后：旧密码失效、新密码可登录、secret 文件已更新', async () => {
    const first = await login(OLD)
    const cookie = String(first.headers['set-cookie']).split(';')[0]
    const csrf = first.json().data.csrfToken as string
    const NEW = 'SiteNew2026pass'

    const changed = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/change-password',
      headers: { cookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': csrf },
      payload: { currentPassword: OLD, newPassword: NEW },
    })
    expect(changed.statusCode).toBe(200)
    expect(changed.json().data.changed).toBe(true)

    // 旧会话被吊销
    const reuse = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/session',
      headers: { cookie, host: 'localhost' },
    })
    expect(reuse.statusCode).toBe(401)

    expect((await login(OLD)).statusCode).toBe(401)
    expect((await login(NEW)).statusCode).toBe(200)

    const text = fs.readFileSync(secretFile, 'utf8')
    const verifier = text.split('\n').find((l) => l.startsWith('PROJECTOS_ADMIN_PASSWORD_VERIFIER='))!.split('=')[1]!
    expect(await verifyPassword(NEW, verifier)).toBe(true)
    expect(fs.statSync(secretFile).mode & 0o077).toBe(0)
  })
})