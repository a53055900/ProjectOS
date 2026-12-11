import Database from 'better-sqlite3'
import path from 'node:path'
import fs from 'node:fs'
import { SCHEMA_SQL } from './schema.js'
import { ensureColumns } from './migrate.js'

const DATA_DIR = process.env.PROJECTOS_DATA_DIR ?? '/var/lib/projectos'
const DB_PATH = process.env.PROJECTOS_DB_PATH ?? path.join(DATA_DIR, 'projectos.db')

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true })

export const db = new Database(DB_PATH)

// WAL + busy_timeout：架构设计 3.1 要求 WAL，读多写少场景最合适
db.pragma('journal_mode = WAL')
db.pragma('synchronous = NORMAL')
db.pragma('busy_timeout = 5000')

// schema 幂等：CREATE TABLE/INDEX IF NOT EXISTS
db.exec(SCHEMA_SQL)

ensureColumns(db)

export const DB_FILE = DB_PATH
export const DATA_DIRECTORY = DATA_DIR

/** 在线备份（WAL 下 cp 会得到不一致快照，必须走 SQLite 备份 API） */
export function backupTo(targetPath: string): Promise<void> {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true })
  return db.backup(targetPath).then(() => undefined)
}