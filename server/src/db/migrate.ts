/** 增量补列：CREATE TABLE IF NOT EXISTS 不会给已存在的表加新列，这里按注册表对一遍 PRAGMA 缺列即补（只加不删） */
import type Database from 'better-sqlite3'
import { TABLES } from './registry.js'

export function ensureColumns(db: Database.Database): string[] {
  const added: string[] = []
  for (const def of TABLES) {
    const rows = db.prepare(`PRAGMA table_info("${def.name}")`).all() as { name: string }[]
    if (!rows.length) continue
    const exist = new Set(rows.map((r) => r.name))
    for (const col of def.cols) {
      if (exist.has(col.name)) continue
      const type = col.type === 'real' ? 'REAL' : col.type === 'int' || col.type === 'bool' ? 'INTEGER' : 'TEXT'
      db.exec(`ALTER TABLE "${def.name}" ADD COLUMN "${col.name}" ${type}`)
      added.push(`${def.name}.${col.name}`)
    }
  }
  return added
}