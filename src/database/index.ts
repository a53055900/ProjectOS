/**
 * 数据库模块统一出口
 * 业务代码一律 `import { db } from '@/database'`，
 * 后续若要切换数据实现，只需调整本文件与 services 层。
 */
export { db, TABLE_NAMES, table, AppDatabase, LEGACY_DATABASE_NAME, WORKSPACE_DATABASE_KEY, WORKSPACE_LIST_KEY, DATABASE_INITIALIZED_KEY, createWorkspaceDatabase, createWorkspaceName } from './db'
export type { TableName } from './db'
export * from './blob'
