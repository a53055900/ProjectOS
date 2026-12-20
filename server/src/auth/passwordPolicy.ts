/**
 * 密码策略与管理员密码落盘
 *
 * 之前 admin 密码写死在 secret 文件里、没有任何修改入口，等于永远不换。
 * 这里统一收口：强度校验 + 写入 secret 文件（保留其它键与 0600 权限）。
 */

import fs from 'node:fs'

/**
 * 改密规则（r207 提升）：8–64 位，且必须同时含字母和数字。
 *
 * 原来是 4 位任意字符，等于「1234」也能设，属于评审里的安全硬差距。
 * 提到 8 位 + 字母数字混合，但仍不强制大写/符号——现场工人手机改密要能输入。
 * 老密码不强制踢出，只在下次改密时套用新规则。
 *
 * 与前端 src/utils/passwordPolicy.ts、GET /auth/profile 的 passwordRule 必须一致，
 * 所以只在这里定义一次——路由、测试、补丁都从这里取，避免再出现「两边各写一套」。
 */
export const MIN_PASSWORD_LENGTH = 8
export const MAX_PASSWORD_LENGTH = 64

/** 一眼能猜到的口令，即便长度够也直接拒 */
const WEAK_PASSWORDS = new Set([
  '12345678', '123456789', '1234567890', 'password', 'password1', 'password123',
  'admin123', 'admin1234', 'qwertyui', 'abc12345', 'a1234567', '11111111', '88888888',
  'projectos', 'wo123456', 'asdfghjk', 'zxcvbnm1',
])

/**
 * 校验新密码；返回 null 表示通过，否则返回中文错误提示。
 */
export function passwordProblem(password: string, username?: string): string | null {
  const pw = String(password ?? '')
  if (!pw) return '密码不能为空'
  // 「等于账号名」优先于长度判断：否则 5 位的账号名当密码会被报成「位数不够」，指错方向
  if (username && pw.toLowerCase() === String(username).trim().toLowerCase()) return '密码不能和账号名一样'
  if (pw.length < MIN_PASSWORD_LENGTH) return `密码至少 ${MIN_PASSWORD_LENGTH} 位`
  if (pw.length > MAX_PASSWORD_LENGTH) return `密码太长了，最多 ${MAX_PASSWORD_LENGTH} 位`
  // 先认弱口令再认组成：12345678 这种应当是「太常见」，而不是「缺字母」
  if (WEAK_PASSWORDS.has(pw.toLowerCase())) return '这个密码太常见了，换一个'
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return '密码要同时包含字母和数字'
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