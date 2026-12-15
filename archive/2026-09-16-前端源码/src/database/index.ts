/**
 * 数据库模块统一出口
 * 业务代码一律 `import { db } from '@/database'`，
 * 后续若要切换数据实现，只需调整本文件与 services 层。
 */
export { db, TABLE_NAMES, table, AppDatabase } from './db'
export type { TableName } from './db'
export * from './blob'
