/**
 * 密码策略与管理员密码落盘
 *
 * 之前 admin 密码写死在 secret 文件里、没有任何修改入口，等于永远不换。
 * 这里统一收口：强度校验 + 写入 secret 文件（保留其它键与 0600 权限）。
 */

import fs from 'node:fs'

const MIN_LENGTH = 10
const MAX_LENGTH = 128

/** 常见弱口令：即使长度够也直接拒绝 */
const WEAK = new Set([
  '1234',
  '12345',
  '123456',
  '1234567',
  '12345678',
  '123456789',
  '1234567890',
  'password',
  'password1',
  'password123',
  'admin123',
  'admin1234',
  'administrator',
  'qwertyuiop',
  'qwerty123',
  'abc123456',
  'aa123456',
  'a123456789',
  'iloveyou',
  'welcome123',
  'projectos',
  'projectos123',
])

/**
 * 校验新密码；返回 null 表示通过，否则返回中文错误提示。
 */
export function checkPasswordStrength(password: string): string | null {
  if (!password) return '新密码不能为空'
  if (password.length < MIN_LENGTH) return `新密码至少 ${MIN_LENGTH} 位`
  if (password.length > MAX_LENGTH) return `新密码不能超过 ${MAX_LENGTH} 位`
  if (/^\d+$/.test(password)) return '新密码不能是纯数字'
  if (/^(.)\1+$/.test(password)) return '新密码不能是同一个字符重复'
  const lower = password.toLowerCase()
  if (WEAK.has(lower)) return '这个密码太常见了，换一个'
  // 常见词根：Password123 / Admin2026 这类"看着复杂其实一猜就中"的密码
  if (lower.includes('password') || lower.includes('admin') || lower.includes('123456')) {
    return '这个密码含有常见词根，换一个'
  }
  if (!/[a-zA-Z]/.test(password) || !/\d/.test(password)) return '新密码需同时包含字母和数字'
  return null
}

/**
 * 把新的管理员密码 verifier 写回 secret 文件。
 * - 只替换 PROJECTOS_ADMIN_PASSWORD_VERIFIER 行，其它键（用户名等）原样保留；
 * - 写临时文件再 rename，避免写一半断电导致文件损坏；
 * - 权限保持 0600。
 */
export function writeAdminVerifier(file: string, verifier: string): void {
  const raw = fs.readFileSync(file, 'utf8')
  const lines = raw.split(/\r?\n/)
  let replaced = false
  const next = lines.map((line) => {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) return line
    const index = trimmed.indexOf('=')
    if (index <= 0) return line
    if (trimmed.slice(0, index) !== 'PROJECTOS_ADMIN_PASSWORD_VERIFIER') return line
    replaced = true
    return `PROJECTOS_ADMIN_PASSWORD_VERIFIER=${verifier}`
  })
  if (!replaced) next.push(`PROJECTOS_ADMIN_PASSWORD_VERIFIER=${verifier}`)
  const tmp = `${file}.tmp-${process.pid}`
  fs.writeFileSync(tmp, next.join('\n'), { mode: 0o600 })
  fs.chmodSync(tmp, 0o600)
  fs.renameSync(tmp, file)
}