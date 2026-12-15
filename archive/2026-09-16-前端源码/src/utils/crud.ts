/**
 * 通用 CRUD 辅助函数（纯函数，便于单测）
 */

/**
 * 客户端关键字过滤：在指定字段（默认全部顶层字段）中做大小写不敏感的包含匹配。
 * @param rows   原始行
 * @param kw     关键字（自动 trim）
 * @param fields 参与匹配的字段；留空则匹配所有顶层字符串 / 数字字段
 */
export function filterRowsByKeyword<T extends Record<string, any>>(
  rows: T[],
  kw: string,
  fields?: (keyof T | string)[],
): T[] {
  const k = (kw ?? '').trim().toLowerCase()
  if (!k) return rows
  const keys = fields && fields.length ? fields.map(String) : null
  return rows.filter((row) =>
    Object.entries(row).some(([key, val]) => {
      if (keys && !keys.includes(key)) return false
      if (val == null) return false
      if (typeof val === 'object') return false
      return String(val).toLowerCase().includes(k)
    }),
  )
}
