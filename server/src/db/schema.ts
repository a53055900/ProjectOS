/** 由表注册表生成 DDL，保证 schema 与 API 字段集合同源 */
import { TABLES, MULTIVALUE_TABLES, type TableDef, type ColType } from './registry.js'

function sqlType(c: ColType): string {
  switch (c) {
    case 'real':
      return 'REAL'
    case 'int':
      return 'INTEGER'
    case 'bool':
      return 'INTEGER'
    case 'json':
    case 'text':
    default:
      return 'TEXT'
  }
}

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`
}

export function createTableSQL(def: TableDef): string {
  const parts: string[] = ['id TEXT PRIMARY KEY']
  for (const c of def.cols) parts.push(`${quoteIdent(c.name)} ${sqlType(c.type)}`)

  // 所有表统一增加软删列（架构设计 3.6），projects 已有 deletedAt 故跳过
  if (!def.cols.some((c) => c.name === 'deletedAt')) {
    parts.push('"deletedAt" TEXT')
  }

  // 33 个实体全部继承 BaseEntity（id/createdAt/updatedAt），故时间戳默认开启
  if (def.timestamps !== false) {
    parts.push('"createdAt" TEXT', '"updatedAt" TEXT')
  }

  const body = parts.join(',\n  ')
  let sql = `CREATE TABLE IF NOT EXISTS ${quoteIdent(def.name)} (\n  ${body}\n);`

  for (const idx of def.indexes ?? []) {
    const idxName = `idx_${def.name}_${idx.join('_')}`
    const idxCols = idx.map(quoteIdent).join(', ')
    sql += `\nCREATE INDEX IF NOT EXISTS ${quoteIdent(idxName)} ON ${quoteIdent(def.name)} (${idxCols});`
  }
  return sql
}

export function multivalueSQL(): string {
  const stmts = MULTIVALUE_TABLES.map(({ table, field }) => {
    const t = table === 'employees' ? 'employee' : 'contact'
    return `CREATE TABLE IF NOT EXISTS ${t}_project (
  ${t}_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  PRIMARY KEY (${t}_id, project_id)
);
CREATE INDEX IF NOT EXISTS idx_${t}_project_project ON ${t}_project (project_id);`
  })
  return stmts.join('\n')
}

export const SCHEMA_SQL: string = [
  ...TABLES.map(createTableSQL),
  multivalueSQL(),
  // 幂等键缓存（架构设计 4.1）
  `CREATE TABLE IF NOT EXISTS _idempotency (
  key TEXT PRIMARY KEY,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  status INTEGER NOT NULL,
  body TEXT NOT NULL,
  createdAt TEXT NOT NULL DEFAULT (datetime('now'))
);`,
  // 幂等闸 ③：batchId → 表名 → 起始主键 → 状态，续跑时跳过已完成批次（架构设计 6.6）
  `CREATE TABLE IF NOT EXISTS _migration_checkpoint (
  jobId TEXT NOT NULL,
  batchId TEXT NOT NULL,
  tableName TEXT NOT NULL,
  tier TEXT NOT NULL DEFAULT 'T0',
  startedAt TEXT NOT NULL,
  finishedAt TEXT,
  status TEXT NOT NULL,
  succeeded INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  cursor TEXT,
  detail TEXT,
  PRIMARY KEY (jobId, batchId)
);
CREATE INDEX IF NOT EXISTS idx_migration_checkpoint_job ON _migration_checkpoint (jobId);`,
  // 六项校验报告归档，换设备后仍可查（架构设计 6.8）
  `CREATE TABLE IF NOT EXISTS _migration_report (
  id TEXT PRIMARY KEY,
  jobId TEXT NOT NULL,
  report TEXT NOT NULL,
  passed INTEGER NOT NULL DEFAULT 0,
  "createdAt" TEXT NOT NULL
);`,
  // 审计日志只追加（P0）：应用层已经拦了，这里再从数据库层兜一道，
  // 防止将来某个新接口 / 迁移脚本误改历史留痕。
  `CREATE TRIGGER IF NOT EXISTS audit_logs_no_update
BEFORE UPDATE ON "auditLogs"
BEGIN SELECT RAISE(ABORT, '审计日志不可修改'); END;`,
  `CREATE TRIGGER IF NOT EXISTS audit_logs_no_delete
BEFORE DELETE ON "auditLogs"
BEGIN SELECT RAISE(ABORT, '审计日志不可删除'); END;`,
].join('\n\n')