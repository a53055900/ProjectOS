import fs from 'node:fs'
import path from 'node:path'

export interface AdminConfig { username: string; passwordVerifier: string }

export function loadAdminConfig(): AdminConfig | null {
  const file = process.env.PROJECTOS_SECRET_FILE
  if (file) {
    const stat = fs.statSync(file)
    if (!stat.isFile() || (stat.mode & 0o077) !== 0) throw new Error('ProjectOS secret file must be a regular file with mode 0600 or stricter')
    const values = new Map<string, string>()
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) continue
      const index = trimmed.indexOf('=')
      if (index <= 0) throw new Error('Invalid ProjectOS secret file format')
      values.set(trimmed.slice(0, index), trimmed.slice(index + 1))
    }
    const username = values.get('PROJECTOS_ADMIN_USERNAME')
    const passwordVerifier = values.get('PROJECTOS_ADMIN_PASSWORD_VERIFIER')
    return username && passwordVerifier ? { username, passwordVerifier } : null
  }

  const username = process.env.PROJECTOS_ADMIN_USERNAME
  const passwordVerifier = process.env.PROJECTOS_ADMIN_PASSWORD_VERIFIER
  return username && passwordVerifier ? { username, passwordVerifier } : null
}

export function resolveSecretFilePath(): string | null {
  const file = process.env.PROJECTOS_SECRET_FILE
  return file ? path.resolve(file) : null
}
