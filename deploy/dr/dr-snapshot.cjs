#!/usr/bin/env node
/**
 * ProjectOS 本机高频灾备快照（由 /etc/cron.d/projectos-dr 每 5 分钟调用）
 *
 * 设计：
 *  - 数据库：better-sqlite3 在线 backup API 生成一致性副本（WAL 安全），
 *    压缩为 .db.gz，压缩前做 integrity_check 与关键表行数比对。
 *  - 附件：rsync 只增同步 uploads/thumbs（不使用 --delete），
 *    源端误删后备份仍保留文件。
 *  - 保留：数据库细粒度快照默认保留 26 小时；长期每日副本仍由 backup-db.cjs 保留 14 天。
 *  - 位置：独立目录 /var/backups/projectos-dr（与生产数据分离，避免应用清理/误操作连带删除）。
 *
 * 注意：这是“同一台机器、同一块盘”的备份，防误删/坏库/回滚，不防磁盘或整机故障；
 *       异机/云端副本需另行同步本目录（届时必须加密）。
 */
const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')
const { pipeline } = require('node:stream/promises')
const { spawnSync } = require('node:child_process')
const Database = require('/opt/projectos/server/node_modules/better-sqlite3')

const DATA_DIR = process.env.PROJECTOS_DATA_DIR || '/var/lib/projectos'
const DR_ROOT = process.env.PROJECTOS_DR_ROOT || '/var/backups/projectos-dr'
const DB_ROOT = path.join(DR_ROOT, 'db')
const FILE_ROOT = path.join(DR_ROOT, 'files')
const KEEP_MS = 26 * 3600 * 1000 // 高频快照保留 26 小时
const KEEP_MAX = 400 // 份数双保险（5 分钟一次约 312 份/26h）

// 仅对已知核心表做行数比对；其余库只做完整性检查。
const EXPECT_TABLES = {
  'projectos.db': ['projects', 'tasks', 'photos'],
  'auth.db': ['auth_sessions', 'employee_accounts'],
}

function log(msg) {
  console.log(`[${new Date().toISOString()}] ${msg}`)
}

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

function countTables(db, tables) {
  const out = {}
  for (const t of tables || []) {
    try {
      out[t] = db.prepare(`SELECT COUNT(*) AS c FROM "${t}"`).get().c
    } catch {
      out[t] = null
    }
  }
  return out
}

async function gzipFile(src, destGz) {
  await pipeline(
    fs.createReadStream(src),
    zlib.createGzip({ level: 6 }),
    fs.createWriteStream(destGz),
  )
}

async function backupDatabase(fileName, snapshotDir) {
  const srcPath = path.join(DATA_DIR, fileName)
  if (!fs.existsSync(srcPath)) return { fileName, skipped: '源文件不存在' }

  const tmpDb = path.join(snapshotDir, `.${fileName}.tmp`)
  const gzPath = path.join(snapshotDir, `${fileName}.gz`)
  const tables = EXPECT_TABLES[fileName]

  const src = new Database(srcPath, { readonly: true })
  const before = countTables(src, tables)
  try {
    await src.backup(tmpDb)
  } finally {
    src.close()
  }

  const chk = new Database(tmpDb, { readonly: true })
  let integrity
  let after
  try {
    integrity = chk.pragma('integrity_check', { simple: true })
    after = countTables(chk, tables)
  } finally {
    chk.close()
  }

  if (integrity !== 'ok') {
    fs.rmSync(tmpDb, { force: true })
    throw new Error(`${fileName} integrity_check=${integrity}`)
  }
  for (const t of tables || []) {
    if (before[t] !== after[t]) {
      fs.rmSync(tmpDb, { force: true })
      throw new Error(`${fileName}.${t} 行数不一致：${before[t]} -> ${after[t]}`)
    }
  }

  await gzipFile(tmpDb, gzPath)
  fs.rmSync(tmpDb, { force: true })
  const size = fs.statSync(gzPath).size
  log(`DB ${fileName}: ${(size / 1024).toFixed(0)}KB gz 校验通过 ${JSON.stringify(after)}`)
  return { fileName, bytes: size, rows: after }
}

function syncFiles() {
  const jobs = [
    ['uploads', path.join(DATA_DIR, 'uploads')],
    ['thumbs', path.join(DATA_DIR, 'thumbs')],
  ]
  const result = {}
  for (const [name, src] of jobs) {
    if (!fs.existsSync(src)) {
      result[name] = '源目录不存在，跳过'
      continue
    }
    const dst = path.join(FILE_ROOT, name)
    fs.mkdirSync(dst, { recursive: true })
    // 故意不加 --delete：备份侧只增，防止源端误删/清理任务连带删掉历史附件。
    const r = spawnSync(
      'rsync',
      ['-a', '--timeout=300', `${src}/`, `${dst}/`],
      { encoding: 'utf8' },
    )
    if (r.status !== 0) {
      throw new Error(`rsync ${name} 失败(${r.status})：${(r.stderr || r.stdout || '').trim()}`)
    }
    result[name] = 'synced'
  }
  log(`附件同步完成（只增）：${Object.keys(result).join(', ')}`)
  return result
}

function pruneOld() {
  if (!fs.existsSync(DB_ROOT)) return { removed: 0 }
  const now = Date.now()
  const dirs = fs
    .readdirSync(DB_ROOT, { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^\d{8}-\d{6}$/.test(e.name))
    .map((e) => {
      const p = path.join(DB_ROOT, e.name)
      return { p, name: e.name, mtime: fs.statSync(p).mtimeMs }
    })
    .sort((a, b) => b.name.localeCompare(a.name)) // 新 -> 旧

  let removed = 0
  dirs.forEach((d, i) => {
    const tooOld = d.mtime < now - KEEP_MS
    const overCount = i >= KEEP_MAX
    if (tooOld || overCount) {
      fs.rmSync(d.p, { recursive: true, force: true })
      removed++
    }
  })
  if (removed) log(`清理过期高频快照 ${removed} 份`)
  return { removed, kept: dirs.length - removed }
}

function updateLatest(ts) {
  const link = path.join(DB_ROOT, 'latest')
  try {
    if (fs.lstatSync(link).isSymbolicLink()) fs.unlinkSync(link)
  } catch {}
  fs.symlinkSync(ts, link)
}

;(async () => {
  const started = Date.now()
  try {
    fs.mkdirSync(DB_ROOT, { recursive: true, mode: 0o700 })
    fs.mkdirSync(FILE_ROOT, { recursive: true, mode: 0o700 })
    try {
      fs.chmodSync(DR_ROOT, 0o700)
    } catch {}

    const ts = stamp()
    const dir = path.join(DB_ROOT, ts)
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })

    const dbFiles = fs
      .readdirSync(DATA_DIR, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith('.db'))
      .map((e) => e.name)

    const databases = []
    for (const f of dbFiles) {
      databases.push(await backupDatabase(f, dir))
    }

    const files = syncFiles()
    const pruned = pruneOld()
    updateLatest(ts)

    const manifest = {
      timestamp: new Date().toISOString(),
      host: require('node:os').hostname(),
      dataDir: DATA_DIR,
      databases,
      files,
      pruned,
      durationMs: Date.now() - started,
    }
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), { mode: 0o600 })
    log(`快照完成 -> db/${ts}（${manifest.durationMs}ms）`)
  } catch (e) {
    log(`快照失败：${e && e.stack ? e.stack : e}`)
    process.exitCode = 1
  }
})()
