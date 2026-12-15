/**
 * 行 ↔ 实体序列化。数组/嵌套对象落 JSON 文本，布尔落 0/1，
 * null 与 undefined 一律不写出键，读出时还原为 undefined —— 保证往返无损。
 */
import { TABLE_BY_NAME, type ColType, type TableDef } from './registry.js'

export type JsonValue = string | number | boolean | null | JsonValue[] | { [k: string]: JsonValue }
export type Row = Record<string, unknown>
export type Entity = Record<string, unknown>

function toDbValue(col: ColType, value: unknown): unknown {
  if (value === undefined || value === null) return null
  switch (col) {
    case 'json':
      return JSON.stringify(value)
    case 'bool':
      return value ? 1 : 0
    case 'int':
    case 'real':
      return typeof value === 'number' ? value : Number(value)
    case 'text':
    default:
      return typeof value === 'string' ? value : String(value)
  }
}

function fromDbValue(col: ColType, value: unknown): unknown {
  if (value === null || value === undefined) return undefined
  if (col === 'json') {
    if (typeof value !== 'string') return value
    try {
      return JSON.parse(value)
    } catch {
      return undefined
    }
  }
  if (col === 'bool') return Number(value) === 1
  if (col === 'int' || col === 'real') return Number(value)
  return value
}

function colTypeOf(def: TableDef, name: string): ColType {
  return def.cols.find((c) => name === c.name)?.type ?? 'text'
}

/** 实体 → 可写库的行（只保留注册表中声明的字段 + id / 时间戳） */
export function entityToRow(def: TableDef, entity: Entity): Row {
  const out: Row = { id: String(entity.id ?? '') }
  for (const c of def.cols) {
    if (!(c.name in entity)) continue
    out[c.name] = toDbValue(c.type, entity[c.name])
  }
  if (!('deletedAt' in entity) && !def.cols.some((c) => c.name === 'deletedAt')) {
    out.deletedAt = null
  }
  // 33 个实体全部继承 BaseEntity，故时间戳默认开启（仅显式 false 才关闭）
  if (def.timestamps !== false) {
    const now = new Date().toISOString()
    out.createdAt = typeof entity.createdAt === 'string' ? entity.createdAt : now
    out.updatedAt = typeof entity.updatedAt === 'string' ? entity.updatedAt : now
  }
  return out
}

/** 库行 → 实体（null 转 undefined，JSON 解析回来） */
export function rowToEntity(def: TableDef, row: Row): Entity {
  const out: Entity = {}
  for (const [k, v] of Object.entries(row)) {
    const parsed = fromDbValue(colTypeOf(def, k), v)
    if (parsed === undefined) continue
    out[k] = parsed
  }
  return out
}

export function defOf(name: string): TableDef | undefined {
  return TABLE_BY_NAME.get(name)
}

/** 多值索引字段（employees.projectIds / contacts.projectIds）落投影表 */
export function multivalueRows(table: string, entity: Entity): { entityId: string; projectId: string }[] {
  if (table === 'employees') {
    const ids = Array.isArray(entity.projectIds) ? (entity.projectIds as string[]) : []
    return ids.map((p) => ({ entityId: String(entity.id), projectId: String(p) }))
  }
  if (table === 'contacts') {
    const ids = Array.isArray(entity.projectIds) ? (entity.projectIds as string[]) : []
    return ids.map((p) => ({ entityId: String(entity.id), projectId: String(p) }))
  }
  return []
}

export function multivalueEntity(table: string): 'employee' | 'contact' | null {
  if (table === 'employees') return 'employee'
  if (table === 'contacts') return 'contact'
  return null
}