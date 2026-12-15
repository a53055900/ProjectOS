/**
 * 全局阈值与魔法数字集中管理
 * 散落在各处的常量（日期切片长度、导入上限、解析超时、构建分包阈值）统一在此，便于审计与调整。
 */
export const LIMITS = {
  /** 导入 Excel 文件大小上限（10MB），防止恶意大文件拖垮解析线程 */
  EXCEL_IMPORT_MAX_BYTES: 10 * 1024 * 1024,
  /** xlsx 解析超时（ms），防止特制文件造成 ReDoS / 卡死 */
  EXCEL_READ_TIMEOUT_MS: 15_000,
  /** vite 构建 chunk 体积告警阈值（KB） */
  CHUNK_SIZE_WARNING_LIMIT: 1600,
  /** ISO 日期 YYYY-MM-DD 前缀长度，用于 slice 取日期部分 */
  DATE_SLICE_LEN: 10,
} as const
