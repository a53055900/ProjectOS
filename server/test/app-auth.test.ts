import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import Database from 'better-sqlite3'
import { SCHEMA_SQL } from '../src/db/schema.js'
import { buildApp } from '../src/app.js'
import { hashPassword } from '../src/auth/crypto.js'

let app: Awaited<ReturnType<typeof buildApp>>

beforeAll(async () => {
  delete process.env.PROJECTOS_TEST_AUTH_BYPASS
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'projectos-auth-test-'))
  process.env.PROJECTOS_DATA_DIR = dir
  process.env.PROJECTOS_DB_PATH = path.join(dir, 'projectos.db')
  process.env.PROJECTOS_FILES_DIR = path.join(dir, 'uploads')
  fs.mkdirSync(process.env.PROJECTOS_FILES_DIR, { recursive: true })
  const legacyDb = new Database(process.env.PROJECTOS_DB_PATH)
  legacyDb.exec(SCHEMA_SQL)
  legacyDb.close()
  process.env.PROJECTOS_ADMIN_USERNAME = 'admin'
  process.env.PROJECTOS_ADMIN_PASSWORD_VERIFIER = await hashPassword('secure-test-passphrase')
  app = await buildApp()
})

afterAll(async () => {
  await app.close()
  const dir = process.env.PROJECTOS_DATA_DIR
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
})

describe('application authentication boundary', () => {
  it('keeps health public but denies business routes anonymously', async () => {
    expect((await app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200)
    expect((await app.inject({ method: 'GET', url: '/api/v1/projects' })).statusCode).toBe(401)
  })

  it('issues an HttpOnly strict session cookie on successful login', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'admin', password: 'secure-test-passphrase' },
    })
    expect(response.statusCode).toBe(200)
    expect(response.headers['set-cookie']).toMatch(/HttpOnly/)
    expect(response.headers['set-cookie']).toMatch(/SameSite=Strict/)
  })

  it('protects workspace discovery and creates server-generated opaque ids', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/workspaces' })).statusCode).toBe(401)
    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'admin', password: 'secure-test-passphrase' },
    })
    const cookie = String(login.headers['set-cookie']).split(';')[0]
    const csrf = login.json().data.csrfToken as string
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/workspaces',
      headers: { cookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': csrf },
      payload: { name: 'Operations' },
    })
    expect(created.statusCode).toBe(201)
    expect(created.json().data.id).toMatch(/^[A-Za-z0-9_-]{24}$/)
    expect(JSON.stringify(created.json())).not.toContain('projectos.db')
    const isolatedRead = await app.inject({
      method: 'GET',
      url: '/api/v1/projects',
      headers: { cookie, 'x-projectos-workspace': created.json().data.id },
    })
    expect(isolatedRead.statusCode).toBe(200)
    expect(isolatedRead.json().items).toEqual([])
    const legacyRead = await app.inject({
      method: 'GET',
      url: '/api/v1/projects',
      headers: { cookie, 'x-projectos-workspace': 'legacy' },
    })
    expect(legacyRead.statusCode).toBe(200)
    expect(legacyRead.json().items).not.toContainEqual(expect.objectContaining({ id: 'P-ISOLATED' }))
    const write = await app.inject({
      method: 'POST',
      url: '/api/v1/projects',
      headers: { cookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': csrf, 'x-projectos-workspace': created.json().data.id },
      payload: { id: 'P-ISOLATED', name: 'Private project' },
    })
    expect(write.statusCode).toBe(201)
    const isolatedAgain = await app.inject({ method: 'GET', url: '/api/v1/projects/P-ISOLATED', headers: { cookie, 'x-projectos-workspace': created.json().data.id } })
    expect(isolatedAgain.json().name).toBe('Private project')
    const legacyAgain = await app.inject({ method: 'GET', url: '/api/v1/projects/P-ISOLATED', headers: { cookie, 'x-projectos-workspace': 'legacy' } })
    expect(legacyAgain.statusCode).toBe(404)
    const list = await app.inject({ method: 'GET', url: '/api/v1/workspaces', headers: { cookie } })
    expect(list.statusCode).toBe(200)
    expect(list.json().data.some((entry: { id: string }) => entry.id === created.json().data.id)).toBe(true)
  })

  it('requires an explicit workspace header for business requests', async () => {
    const login = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'admin', password: 'secure-test-passphrase' } })
    const cookie = String(login.headers['set-cookie']).split(';')[0]
    const missing = await app.inject({ method: 'GET', url: '/api/v1/projects', headers: { cookie } })
    expect(missing.statusCode).toBe(400)
    expect(missing.json().error.code).toBe('WORKSPACE_REQUIRED')
  })

  it('rejects malformed migration sample payload without crashing', async () => {
    const login = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'admin', password: 'secure-test-passphrase' } })
    const cookie = String(login.headers['set-cookie']).split(';')[0]
    const csrf = login.json().data.csrfToken as string
    const result = await app.inject({
      method: 'POST',
      url: '/api/v1/migration/verify',
      headers: { cookie, origin: 'http://localhost', host: 'localhost', 'x-projectos-csrf': csrf, 'x-projectos-workspace': 'legacy' },
      payload: { jobId: 'malformed-sample', sampleIds: { projects: ['P-1'] }, localSample: { projects: { 'P-1': 'not-an-object' } } },
    })
    expect(result.statusCode).toBe(400)
  })
})
