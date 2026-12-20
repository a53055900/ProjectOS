/**
 * 登录口令规则（r207 提升）
 * 8 位以上，且必须同时含字母和数字；不强制大写或符号（现场手机改密要好输）。
 * 与 server/src/auth/passwordPolicy.ts 保持一致。
 */

export const PASSWORD_HINT = '至少 8 位，且同时包含字母和数字；建议别用生日、手机号这类一眼能猜到的'

export const PASSWORD_MIN = 8

const WEAK = new Set([
  '12345678', '123456789', '1234567890', 'password', 'password1', 'password123',
  'admin123', 'admin1234', 'qwertyui', 'abc12345', 'a1234567', '11111111', '88888888',
  'projectos', 'wo123456', 'asdfghjk', 'zxcvbnm1',
])

export function passwordError(password: string, username?: string): string {
  const pw = String(password ?? '')
  if (!pw) return '密码不能为空'
  // 「等于账号名」先判：否则短账号名当密码时会被报成「位数不够」，指错方向
  const name = String(username ?? '').trim().toLowerCase()
  if (name && pw.toLowerCase() === name) return '密码不能和账号名一样'
  if (pw.length < PASSWORD_MIN) return `密码至少 ${PASSWORD_MIN} 位`
  if (pw.length > 64) return '密码太长了，最多 64 位'
  if (WEAK.has(pw.toLowerCase())) return '这个密码太常见了，换一个'
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return '密码要同时包含字母和数字'
  return ''
}

export function passwordOk(password: string, username?: string): boolean {
  return passwordError(password, username) === ''
}
