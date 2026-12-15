import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { loadAdminConfig } from '../src/auth/config.js'

const created: string[] = []
const previous = process.env.PROJECTOS_SECRET_FILE
afterEach(() => {
  for (const file of created.splice(0)) fs.rmSync(file, { recursive: true, force: true })
  if (previous === undefined) delete process.env.PROJECTOS_SECRET_FILE
  else process.env.PROJECTOS_SECRET_FILE = previous
})

describe('admin secret file', () => {
  it('loads credentials from a private file', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'projectos-secret-')), 'admin.env')
    created.push(file, path.dirname(file))
    fs.writeFileSync(file, 'PROJECTOS_ADMIN_USERNAME=admin\nPROJECTOS_ADMIN_PASSWORD_VERIFIER=scrypt$test\n', { mode: 0o600 })
    process.env.PROJECTOS_SECRET_FILE = file
    expect(loadAdminConfig()).toEqual({ username: 'admin', passwordVerifier: 'scrypt$test' })
  })

  it('rejects a file readable by group or other users', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'projectos-secret-')), 'admin.env')
    created.push(file, path.dirname(file))
    fs.writeFileSync(file, 'PROJECTOS_ADMIN_USERNAME=admin\nPROJECTOS_ADMIN_PASSWORD_VERIFIER=x\n', { mode: 0o644 })
    process.env.PROJECTOS_SECRET_FILE = file
    expect(() => loadAdminConfig()).toThrow(/mode 0600/)
  })
})
