/**
 * 管理接口（架构设计 4.8）
 *   GET  /api/v1/admin/health   存活、数据库可读、磁盘余量、最近备份
 *   GET  /api/v1/admin/status   各表记录数、全库 max(updatedAt)、迁移状态
 *   POST /api/v1/admin/backup   手工触发备份
 */
import type { FastifyInstance } from 'fastify'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TABLES, SYSTEM_TABLES } from '../db/registry.js'

const BACKUP_PREFIX = 'projectos-'
const BACKUP_SUFFIX = '.db'

function quoted(name: string): string {
  return `"${name.replace(/"/g, '""')}"`
}

function lastBackup(backupDir: string): { file: string | null; at: string | null; size: number } {
  try {
    const files = fs
      .readdirSync(backupDir)
      .filter((f) => f.startsWith(BACKUP_PREFIX) && f.endsWith(BACKUP_SUFFIX))
      .sort()
    if (files.length === 0) return { file: null, at: null, size: 0 }
    // 只返回文件名，不外泄备份目录的绝对路径（P2 修复：内部路径不进接口响应）
    const file = files[files.length - 1] as string
    const st = fs.statSync(path.join(backupDir, file))
    return { file, at: st.mtime.toISOString(), size: st.size }
  } catch {
    return { file: null, at: null, size: 0 }
  }
}

/** 可读性探针：SELECT 1 之外再真实读一张表，避免「进程活着但库损坏」被误报健康 */
function dbReadable(db: import('better-sqlite3').Database): boolean {
  try {
    db.prepare('SELECT COUNT(*) AS c FROM projects').get()
    return true
  } catch {
    return false
  }
}

export async function registerAdminRoutes(app: FastifyInstance) {
  app.get('/api/v1/admin/health', async (req) => {
    const db = req.workspace!.db
    const dataDir = process.env.PROJECTOS_DATA_DIR ?? '/var/lib/projectos'
    const backupDir = path.join(dataDir, 'backups', req.workspace!.id)
    const readable = dbReadable(db)
    const free = (() => {
      try {
        return fs.statfsSync(dataDir).bavail * fs.statfsSync(dataDir).bsize
      } catch {
        return -1
      }
    })()
    return {
      status: readable ? 'ok' : 'degraded',
      time: new Date().toISOString(),
      // P2 修复：不外泄数据库文件 / 数据目录的绝对路径，只报可读性与日志模式
      database: { readable, journalMode: (db.pragma('journal_mode', { simple: true }) as string) ?? null },
      disk: { freeBytes: free },
      backup: lastBackup(backupDir),
      runtime: { node: process.version, platform: `${os.platform()}-${os.arch()}`, uptimeSec: Math.round(process.uptime()) },
      host: process.env.PROJECTOS_HOST ?? '127.0.0.1',
    }
  })

  app.get('/api/v1/admin/status', async (req) => {
    const db = req.workspace!.db
    const recordCounts: Record<string, number> = {}
    let maxUpdatedAt: string | null = null
    for (const def of TABLES) {
      const row = db
        .prepare(
          `SELECT COUNT(*) AS c, MAX("updatedAt") AS m FROM ${quoted(def.name)} WHERE "deletedAt" IS NULL`,
        )
        .get() as { c: number; m: string | null }
      recordCounts[def.resource] = Number(row.c)
      if (row.m && (!maxUpdatedAt || row.m > maxUpdatedAt)) maxUpdatedAt = row.m
    }
    const systemCounts: Record<string, number> = {}
    for (const name of SYSTEM_TABLES) {
      const row = db.prepare(`SELECT COUNT(*) AS c FROM ${quoted(name)}`).get() as { c: number }
      systemCounts[name] = Number(row.c)
    }
    return {
      data: { recordCounts, maxUpdatedAt, systemCounts, tableCount: TABLES.length },
      meta: { computedAt: new Date().toISOString(), sourceVersion: maxUpdatedAt ?? '' },
    }
  })

  app.post('/api/v1/admin/backup', async (req, rep) => {
    const db = req.workspace!.db
    const backupDir = path.join(process.env.PROJECTOS_DATA_DIR ?? '/var/lib/projectos', 'backups', req.workspace!.id)
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const target = path.join(backupDir, `${BACKUP_PREFIX}${stamp}${BACKUP_SUFFIX}`)
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o750 })
    await db.backup(target)
    const st = fs.statSync(target)
    rep.status(201)
    // 只返回文件名，不外泄备份目录绝对路径（P2 修复）
    return { file: path.basename(target), size: st.size, at: st.mtime.toISOString() }
  })

  /** 暴露给迁移编排的磁盘快照信息 */
  app.get('/api/v1/admin/backup', async (req) => lastBackup(path.join(process.env.PROJECTOS_DATA_DIR ?? '/var/lib/projectos', 'backups', req.workspace!.id)))
}
