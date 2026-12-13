import Database from 'better-sqlite3'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { SCHEMA_SQL } from './schema.js'
import { ensureColumns } from './migrate.js'

/** 尽力把数据文件收紧到 0600；非 root 或跨挂载失败时不影响启动 */
function hardenFileMode(file: string): void {
  for (const f of [file, `${file}-wal`, `${file}-shm`]) {
    try {
      fs.chmodSync(f, 0o600)
    } catch {
      /* 文件还没生成或权限不足，忽略 */
    }
  }
}

/**
 * 清理过期幂等记录（默认 24 小时）。
 * _idempotency 只承担「重试不重复记账」，历史值没有任何业务用途。
 */
function sweepIdempotency(db: Database.Database): void {
  try {
    const cutoff = new Date(Date.now() - 24 * 3600 * 1000).toISOString()
    db.prepare('DELETE FROM _idempotency WHERE createdAt < ?').run(cutoff)
  } catch {
    /* 老库没有该表时忽略 */
  }
}

export interface WorkspaceDbContext {
  id: string
  name: string
  db: Database.Database
  filesDir: string
}

interface WorkspaceRecord {
  id: string
  name: string
  dbFile: string
  filesDir: string
  status: 'active' | 'disabled'
}

export class WorkspaceStore {
  private readonly registry: Database.Database
  private readonly connections = new Map<string, WorkspaceDbContext>()

  constructor(private readonly dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o750 })
    this.registry = new Database(path.join(dataDir, 'workspaces-registry.db'))
    this.registry.pragma('journal_mode = WAL')
    this.registry.pragma('busy_timeout = 5000')
    this.registry.exec(`
      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        dbFile TEXT NOT NULL UNIQUE,
        filesDir TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL CHECK (status IN ('active', 'disabled')),
        createdAt TEXT NOT NULL
      )
    `)
  }

  create(name: string): WorkspaceDbContext {
    const cleanName = name.trim()
    if (!cleanName || cleanName.length > 80) throw new Error('Invalid workspace name')

    const id = crypto.randomBytes(18).toString('base64url')
    const dbFile = `workspaces/${id}.db`
    const filesDir = `uploads/${id}`
    const dbPath = this.resolveDataPath(dbFile)
    const filesPath = this.resolveDataPath(filesDir)
    fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o750 })
    fs.mkdirSync(filesPath, { recursive: true, mode: 0o750 })

    const insert = this.registry.prepare(
      'INSERT INTO workspaces (id, name, dbFile, filesDir, status, createdAt) VALUES (?, ?, ?, ?, ?, ?)',
    )
    insert.run(id, cleanName, dbFile, filesDir, 'active', new Date().toISOString())
    return this.open({ id, name: cleanName, dbFile, filesDir, status: 'active' })
  }

  list(): Array<{ id: string; name: string; status: string }> {
    return this.registry.prepare('SELECT id, name, status FROM workspaces ORDER BY createdAt ASC').all() as Array<{ id: string; name: string; status: string }>
  }

  adoptLegacy(dbPath: string, filesPath: string): WorkspaceDbContext {
    const absoluteDb = path.resolve(dbPath)
    const absoluteFiles = path.resolve(filesPath)
    if (!fs.statSync(absoluteDb).isFile() || !fs.statSync(absoluteFiles).isDirectory()) {
      throw new Error('Legacy workspace database or uploads directory is invalid')
    }
    const existing = this.registry.prepare('SELECT * FROM workspaces WHERE id = ?').get('legacy') as
      | WorkspaceRecord
      | undefined
    if (existing) return this.open(existing)

    const dbFile = this.relativeDataPath(absoluteDb)
    const filesDir = this.relativeDataPath(absoluteFiles)
    this.registry.prepare(
      'INSERT INTO workspaces (id, name, dbFile, filesDir, status, createdAt) VALUES (?, ?, ?, ?, ?, ?)',
    ).run('legacy', 'Legacy', dbFile, filesDir, 'active', new Date().toISOString())
    return this.open({ id: 'legacy', name: 'Legacy', dbFile, filesDir, status: 'active' })
  }

  resolve(id: string): WorkspaceDbContext {
    if (!/^(legacy|[A-Za-z0-9_-]{24})$/.test(id)) throw new Error('Unknown workspace')
    const record = this.registry.prepare('SELECT * FROM workspaces WHERE id = ?').get(id) as
      | WorkspaceRecord
      | undefined
    if (!record || record.status !== 'active') throw new Error('Unknown workspace')
    return this.open(record)
  }

  /** 健康检查用：拿到默认（优先 legacy）工作区的库句柄，不建新库 */
  defaultDb(): Database.Database | null {
    const record = this.registry
      .prepare("SELECT id FROM workspaces WHERE status = 'active' ORDER BY (id = 'legacy') DESC, createdAt ASC LIMIT 1")
      .get() as { id: string } | undefined
    if (!record) return null
    return this.resolve(record.id).db
  }

  close(): void {
    for (const context of this.connections.values()) context.db.close()
    this.connections.clear()
    this.registry.close()
  }

  private open(record: WorkspaceRecord): WorkspaceDbContext {
    const cached = this.connections.get(record.id)
    if (cached) return cached
    const dbPath = this.resolveDataPath(record.dbFile)
    const filesDir = this.resolveDataPath(record.filesDir)
    fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o750 })
    fs.mkdirSync(filesDir, { recursive: true, mode: 0o750 })
    const db = new Database(dbPath)
    db.pragma('journal_mode = WAL')
    db.pragma('synchronous = NORMAL')
    db.pragma('busy_timeout = 5000')
    db.exec(SCHEMA_SQL)
    ensureColumns(db)
    // 数据文件只给运行账户读写：同机其他用户不应能整份拷走业务库（V3 实测 0644）
    hardenFileMode(dbPath)
    // 幂等表只用于 24 小时内的重放保护，过期行留着只会无限增长
    sweepIdempotency(db)
    const context = { id: record.id, name: record.name, db, filesDir }
    this.connections.set(record.id, context)
    return context
  }

  private resolveDataPath(relativePath: string): string {
    const root = path.resolve(this.dataDir)
    if (path.isAbsolute(relativePath)) throw new Error('Workspace path must be relative')
    const target = path.resolve(root, relativePath)
    if (target !== root && !target.startsWith(`${root}${path.sep}`)) throw new Error('Workspace path escapes data directory')
    let current = root
    for (const part of path.relative(root, target).split(path.sep).filter(Boolean)) {
      current = path.join(current, part)
      try {
        if (fs.lstatSync(current).isSymbolicLink()) throw new Error('Workspace path contains a symbolic link')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
    }
    return target
  }

  private relativeDataPath(absolutePath: string): string {
    const root = path.resolve(this.dataDir)
    const target = path.resolve(absolutePath)
    if (target === root || !target.startsWith(`${root}${path.sep}`)) {
      throw new Error('Legacy workspace must be inside the data directory')
    }
    return path.relative(root, target)
  }
}
