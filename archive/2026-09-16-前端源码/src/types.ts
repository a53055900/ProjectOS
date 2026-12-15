/**
 * 通用弱类型桥接别名。
 * 来自 Dexie / 第三方库（xlsx、echarts）的数据多为 unknown，
 * 用统一的别名替代散落的 `as unknown as Record<string, unknown>[]`，便于收敛与审计。
 */
export type AnyRecord = Record<string, unknown>
export type AnyRows = AnyRecord[]
