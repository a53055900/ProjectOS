/**
 * 文件接口（架构设计 4.7，需求 DATA-07）
 *   POST   /api/v1/blobs/upload   multipart 上传，内容寻址落盘
 *   GET    /api/v1/blobs/:id       返回文件流（前端 <img src> 直连）
 *   GET    /api/v1/blobs/:id/meta  只取元数据
 *   DELETE /api/v1/blobs/:id       引用计数为零才物理删除
 *
 * 与 Dexie 的结构性差异：BlobRecord.blob: Blob 无法进 SQLite，改为
 * sha256 + path（架构设计 4.4 / 3.2）。文件目录为
 * /var/lib/projectos/uploads/<前两位 SHA-256>/<完整 SHA-256><扩展名>
 */
import type { FastifyInstance, FastifyReply } from 'fastify'
import { randomUUID, createHash } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import type Database from 'better-sqlite3'
import type { WorkspaceDbContext } from '../db/workspaces.js'
import type { WorkspaceStore } from '../db/workspaces.js'
import { heicToJpeg, isHeic, makeThumbOf } from '../files/heic.js'

const MAX_FILE_BYTES = 50 * 1024 * 1024

/** blobs 表：id / name / mime / size / sha256 / path / createdAt（架构设计 4.4） */
type BlobRow = {
  id: string
  name: string | null
  mime: string | null
  size: number | null
  sha256: string | null
  path: string | null
  createdAt: string | null
  deletedAt: string | null
}

function quoted(name: string): string {
  return `"${name.replace(/"/g, '""')}"`
}

function contentPath(filesDir: string, sha: string, ext: string): string {
  // 原来的正则不接受前导点，".jpg" 被判为不安全直接丢掉，
  // 结果落盘文件没有扩展名、缩略图路径也退化成原图路径（r202 实测踩到）
  // 允许 .jpg 与 .thumb.jpg 这类一到两段扩展名，仍禁止路径分隔符与「..」
  const safeExt = ext && /^(\.[A-Za-z0-9]{1,8}){1,2}$/.test(ext) ? ext : ''
  return path.join(filesDir, sha.slice(0, 2), `${sha}${safeExt}`)
}

function err(rep: FastifyReply, status: number, code: string, message: string) {
  return rep.status(status).send({ error: { code, message, requestId: randomUUID() } })
}

function getRow(db: Database.Database, id: string): BlobRow | undefined {
  return db.prepare('SELECT * FROM blobs WHERE id = ? AND "deletedAt" IS NULL').get(id) as BlobRow | undefined
}

/** 引用计数：photos.fileId / docs.fileId 指向 blobs.id */
function refCount(db: Database.Database, id: string): number {
  let n = 0
  for (const table of ['photos', 'docs']) {
    const row = db.prepare(`SELECT COUNT(*) AS c FROM ${quoted(table)} WHERE "fileId" = ? AND "deletedAt" IS NULL`).get(id) as {
      c: number
    }
    n += Number(row.c)
  }
  return n
}

const INSERT_SQL = `INSERT INTO blobs (id, name, mime, size, sha256, path, createdAt, "deletedAt")
  VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
  ON CONFLICT(id) DO UPDATE SET name=excluded.name, mime=excluded.mime, size=excluded.size,
    sha256=excluded.sha256, path=excluded.path, "deletedAt"=NULL`

export async function registerFileRoutes(app: FastifyInstance) {
  app.post('/api/v1/blobs/upload', async (req, rep) => {
    const { db, filesDir } = req.workspace!
    let part: Awaited<ReturnType<typeof req.file>>
    try {
      part = await req.file()
    } catch (e) {
      return err(rep, 400, 'VALIDATION_FAILED', `未收到文件：${e instanceof Error ? e.message : String(e)}`)
    }
    if (!part) return err(rep, 400, 'VALIDATION_FAILED', '缺少 multipart 字段 file')

    const filename = decodeURIComponent(part.filename ?? '')
    const chunks: Buffer[] = []
    let size = 0
    try {
      for await (const chunk of part.file) {
        const buf = chunk as Buffer
        size += buf.length
        if (size > MAX_FILE_BYTES) {
          return err(rep, 413, 'PAYLOAD_TOO_LARGE', `单文件上限 ${MAX_FILE_BYTES} 字节`)
        }
        chunks.push(buf)
      }
    } catch (e) {
      return err(rep, 400, 'VALIDATION_FAILED', e instanceof Error ? e.message : String(e))
    }

    let buf = Buffer.concat(chunks)
    let servedName = filename
    let servedMime = part.mimetype || guessMime(path.extname(filename))

    /**
     * HEIC/HEIF 转码（r201）：手机原图在 Chrome/安卓里显示不出来，
     * 上传时直接解成 JPEG 落盘，前端拿到的就是能显示的图。
     */
    let heicConverted = false
    if (isHeic(filename, servedMime)) {
      try {
        const out = await heicToJpeg(buf)
        buf = out.data
        heicConverted = true
        servedMime = 'image/jpeg'
        servedName = filename.replace(/\.[A-Za-z0-9]+$/, '') + '.jpg'
      } catch (e) {
        // 解不了就原样存，至少别把上传卡死；前端会看到「无法预览」
        app.log.warn({ err: e instanceof Error ? e.message : String(e) }, '[files] HEIC 转码失败，按原文件保存')
      }
    }

    const sha256 = createHash('sha256').update(buf).digest('hex')

    // 同 sha 已存在即复用（内容寻址天然去重 + 幂等重传不产生副本）
    const existing = db.prepare('SELECT * FROM blobs WHERE sha256 = ? AND "deletedAt" IS NULL').get(sha256) as
      | BlobRow
      | undefined

    const ext = path.extname(servedName)
    const target = contentPath(filesDir, sha256, ext)
    // 去重命中时以库里已记录的 path 为准：早先版本落盘文件名没有扩展名，
    // 若这里按新规则再写一份 <sha>.jpg，删记录时就会留下一个没人管的孤儿文件
    const writeTarget = existing?.path || target
    if (!fs.existsSync(writeTarget)) {
      await fsp.mkdir(path.dirname(writeTarget), { recursive: true })
      await fsp.writeFile(writeTarget, buf)
    }

    // 缩略图（列表用）：<sha>.thumb.jpg，失败不阻塞上传
    // r207：PNG 也出缩略图（手机截图/设计导出图），之前只有 JPEG 有
    let thumbPath: string | null = null
    if (servedMime === 'image/jpeg' || servedMime === 'image/png') {
      const thumb = makeThumbOf(buf, servedMime)
      if (thumb) {
        thumbPath = contentPath(filesDir, sha256, '.thumb.jpg')
        if (!fs.existsSync(thumbPath)) {
          await fsp.mkdir(path.dirname(thumbPath), { recursive: true })
          await fsp.writeFile(thumbPath, thumb)
        }
      }
    }

    if (existing) {
      return {
        id: existing.id,
        sha256,
        name: existing.name,
        mime: existing.mime,
        size: Number(existing.size ?? size),
        deduplicated: true,
        converted: heicConverted,
        thumb: !!thumbPath,
      }
    }

    const id = `blob_${Date.now().toString(36)}${randomUUID().slice(0, 8)}`
    const mime = servedMime || guessMime(ext)
    db.prepare(INSERT_SQL).run(id, path.basename(servedName) || id + ext, mime, buf.length, sha256, target, new Date().toISOString())

    rep.status(201)
    return { id, sha256, name: path.basename(servedName) || id + ext, mime, size: buf.length, deduplicated: false, converted: heicConverted, thumb: !!thumbPath }
  })

  app.get<{ Params: { id: string } }>('/api/v1/blobs/:id/meta', async (req, rep) => {
    const db = req.workspace!.db
    const row = getRow(db, req.params.id)
    if (!row) return err(rep, 404, 'NOT_FOUND', '文件不存在')
    return {
      id: row.id,
      name: row.name,
      mime: row.mime,
      size: Number(row.size ?? 0),
      sha256: row.sha256,
      createdAt: row.createdAt,
      refs: refCount(db, row.id),
    }
  })

  /**
   * 缩略图（r201）：有 <sha>.thumb.jpg 就发它，没有就退回原图。
   * 列表页用这个地址，手机上一张签到照片从 3MB 降到 ~60KB。
   */
  app.get<{ Params: { id: string } }>('/api/v1/blobs/:id/thumb', async (req, rep) => {
    const row = getRow(req.workspace!.db, req.params.id)
    if (!row) return err(rep, 404, 'NOT_FOUND', '文件不存在')
    const thumb = row.sha256 ? contentPath(req.workspace!.filesDir, row.sha256, '.thumb.jpg') : ''
    if (thumb && fs.existsSync(thumb)) {
      rep.header('Content-Type', 'image/jpeg')
      rep.header('Cache-Control', 'private, max-age=31536000, immutable')
      return rep.send(fs.createReadStream(thumb))
    }
    if (!row.path || !fs.existsSync(row.path)) return err(rep, 404, 'NOT_FOUND', '文件实体缺失')
    rep.header('Content-Type', row.mime ?? 'application/octet-stream')
    rep.header('Cache-Control', 'private, max-age=31536000, immutable')
    return rep.send(fs.createReadStream(row.path))
  })

  app.get<{ Params: { id: string } }>('/api/v1/blobs/:id', async (req, rep) => {
    const row = getRow(req.workspace!.db, req.params.id)
    if (!row) return err(rep, 404, 'NOT_FOUND', '文件不存在')
    if (!row.path || !fs.existsSync(row.path)) return err(rep, 404, 'NOT_FOUND', '文件实体缺失')

    rep.header('Content-Type', row.mime ?? 'application/octet-stream')
    rep.header('Content-Length', String(row.size ?? fs.statSync(row.path).size))
    rep.header('Cache-Control', 'private, max-age=31536000, immutable')
    return rep.send(fs.createReadStream(row.path))
  })

  app.delete<{ Params: { id: string } }>('/api/v1/blobs/:id', async (req, rep) => {
    const db = req.workspace!.db
    // 不按 deletedAt 过滤：软删过的孤儿在引用清零后也要能从这里物理回收
    // （P2-2 修复：旧实现过滤软删行，引用清零后 DELETE 反而 404，物理清理无入口）
    const row = db.prepare('SELECT * FROM blobs WHERE id = ?').get(req.params.id) as BlobRow | undefined
    if (!row) return err(rep, 404, 'NOT_FOUND', '文件不存在')
    const refs = refCount(db, row.id)
    if (refs > 0) {
      // 架构设计 4.7：引用计数不为零时不物理删除，置孤儿由定时任务回收
      db.prepare('UPDATE blobs SET "deletedAt" = ? WHERE id = ?').run(new Date().toISOString(), row.id)
      return { success: true, physical: false, refs, reason: 'REFERENCED' }
    }
    db.prepare('DELETE FROM blobs WHERE id = ?').run(row.id)
    if (row.path) {
      try {
        await fsp.unlink(row.path)
      } catch {
        /* 文件已不存在，忽略 */
      }
    }
    if (row.sha256) {
      try {
        await fsp.unlink(contentPath(req.workspace!.filesDir, row.sha256, '.thumb.jpg'))
      } catch {
        /* 没有缩略图 */
      }
    }
    return { success: true, physical: true, refs: 0 }
  })
}

/**
 * 孤儿 blob 回收（P2-2 修复落地，架构设计 4.7 承诺的「定时任务」）：
 * 软删且引用计数归零的 blob 物理删除（行 + 磁盘文件）。
 * 由进程入口定时触发，也可在测试 / 运维中直接调用。
 */
export function sweepOrphanBlobs(context: WorkspaceDbContext): { swept: number; skipped: number } {
  const { db, filesDir } = context
  const orphans = db.prepare('SELECT id, path FROM blobs WHERE "deletedAt" IS NOT NULL').all() as {
    id: string
    path: string | null
  }[]
  let swept = 0
  let skipped = 0
  for (const o of orphans) {
    if (refCount(db, o.id) > 0) {
      skipped++
      continue
    }
    db.prepare('DELETE FROM blobs WHERE id = ?').run(o.id)
    if (o.path) {
      try {
        const target = path.resolve(o.path)
        if (!target.startsWith(`${path.resolve(filesDir)}${path.sep}`)) {
          skipped++
          continue
        }
        fs.unlinkSync(target)
      } catch {
        /* 文件已不存在，忽略 */
      }
    }
    swept++
  }
  return { swept, skipped }
}

export function sweepAllWorkspaceBlobs(store: WorkspaceStore): { swept: number; skipped: number } {
  const total = { swept: 0, skipped: 0 }
  for (const workspace of store.list()) {
    if (workspace.status !== 'active') continue
    const result = sweepOrphanBlobs(store.resolve(workspace.id))
    total.swept += result.swept
    total.skipped += result.skipped
  }
  return total
}

function guessMime(ext: string): string {
  const map: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.pdf': 'application/pdf',
    '.txt': 'text/plain',
    '.csv': 'text/csv',
    '.json': 'application/json',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.zip': 'application/zip',
  }
  return map[ext.toLowerCase()] ?? 'application/octet-stream'
}
