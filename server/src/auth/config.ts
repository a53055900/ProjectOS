import fs from 'node:fs'
import path from 'node:path'

export interface AdminConfig { username: string; passwordVerifier: string }

export function loadAdminConfig(): AdminConfig | null {
  const file = process.env.PROJECTOS_SECRET_FILE
  if (file) {
    const stat = fs.statSync(file)
    /**
     * Windows 没有 POSIX 0600：fs.statSync 的 mode 永远是 0o666/0o444 这类值，
     * 按 (mode & 0o077) 判断会让服务在 Windows 上**直接启动失败**。
     * 所以只在 POSIX 上校验权限位；Windows 上退化为「必须是普通文件」，
     * 访问控制交给目录 ACL（安装脚本把数据目录建在 ProgramData，默认只有本机管理员可读）。
     */
    if (!stat.isFile()) throw new Error('ProjectOS secret file must be a regular file')
    if (process.platform !== 'win32' && (stat.mode & 0o077) !== 0) {
      throw new Error('ProjectOS secret file must be a regular file with mode 0600 or stricter')
    }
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
