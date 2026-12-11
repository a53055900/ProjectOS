/**
 * 日报内容校验（B1）
 * 实测出现过 "141" 这种内容也能入库并计 4 小时工时，导致日报变成摆设。
 * 规则：至少 8 个字、必须含汉字或字母、不能是纯数字/符号。
 */
export function reportContentError(raw: unknown): string | undefined {
  const v = String(raw ?? '').trim()
  if (!v) return '请写清今天做了什么'
  if (v.length < 8) return '太短了，至少写 8 个字，说清做了哪些活'
  if (!/[\u4e00-\u9fa5a-zA-Z]/.test(v)) return '别只填数字或符号，写一句话说明工作内容'
  return undefined
}

/** 检验一批行的内容，返回第一条错误（用于批量导入场景） */
export function firstBadContent(rows: { content?: string }[]): { index: number; message: string } | undefined {
  for (let i = 0; i < rows.length; i += 1) {
    const msg = reportContentError(rows[i]?.content)
    if (msg) return { index: i + 1, message: msg }
  }
  return undefined
}