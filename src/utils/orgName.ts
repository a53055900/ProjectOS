/** 公司名上限：结算书表头一行放不下更长的名字 */
export const ORG_NAME_MAX = 40

/**
 * 规范化用户输入的公司名：去首尾空格、把连续空白压成一个空格。
 * 返回 null 表示不合法（空 / 过短 / 过长），由调用方提示。
 */
export function sanitizeOrgName(raw: string): string | null {
  const value = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  if (value.length < 2 || value.length > ORG_NAME_MAX) return null
  return value
}