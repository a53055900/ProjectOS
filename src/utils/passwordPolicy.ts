/**
 * 登录口令规则（2026-12-10 调整）
 * 业务要求：4 位以上即可，不强制字母/符号，也不拦常见口令。
 * 只保留长度上下限与「不能等于账号名」这一条，前后端保持一致。
 */

export const PASSWORD_HINT = '4 位以上即可，不需要字母或符号；建议别用生日、手机号这类一眼能猜到的'

export const PASSWORD_MIN = 4

export function passwordError(password: string, username?: string): string {
  const pw = String(password ?? '')
  if (!pw) return '密码不能为空'
  if (pw.length < PASSWORD_MIN) return `密码至少 ${PASSWORD_MIN} 位`
  if (pw.length > 64) return '密码太长了，最多 64 位'
  const name = String(username ?? '').trim().toLowerCase()
  if (name && pw.toLowerCase() === name) return '密码不能和账号名一样'
  return ''
}

export function passwordOk(password: string, username?: string): boolean {
  return passwordError(password, username) === ''
}
