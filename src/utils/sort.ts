/**
 * 排序比较的兜底工具。
 *
 * 背景：服务端对 45 张表不做"字段必填"的强约束（历史数据、批量导入、接口直建都可能缺字段）。
 * 前端过去到处写 `a.date.localeCompare(b.date)`，一旦某条记录缺 date，排序回调直接抛
 * TypeError，整页被 ErrorBoundary 顶成"页面渲染出错 / 重试"——线上就这样崩过一次
 * （压测数据缺 endDate，项目列表一打开就白屏）。
 *
 * 结论：比较函数必须对 null/undefined 免疫，缺字段的那条排在最前，而不是把页面带走。
 */
export function cmpText(a: unknown, b: unknown): number {
  const sa = a === null || a === undefined ? '' : String(a)
  const sb = b === null || b === undefined ? '' : String(b)
  return sa.localeCompare(sb, 'zh-CN')
}

/** 数值比较：缺值当 0 处理，避免 NaN 让排序结果随机化 */
export function cmpNum(a: unknown, b: unknown): number {
  const na = typeof a === 'number' ? a : Number(a)
  const nb = typeof b === 'number' ? b : Number(b)
  const va = Number.isFinite(na) ? na : 0
  const vb = Number.isFinite(nb) ? nb : 0
  return va - vb
}