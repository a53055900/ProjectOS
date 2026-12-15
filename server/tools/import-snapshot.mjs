#!/usr/bin/env node
/**
 * 快照导入 CLI（架构 §6 P2 入口）
 * 用途：把浏览器导出的备份 JSON（backupService.exportSnapshot 格式）直接灌入服务端 SQLite，
 *       供无法走浏览器迁移通道时使用（服务器本地操作）。
 * 用法：node --import tsx server/tools/import-snapshot.mjs <snapshot.json> [--verify]
 * 说明：与浏览器迁移共用同一套 /migration/batch 语义（业务键 upsert 幂等），重复执行不产生重复数据。
 */
import { readFileSync, existsSync, mkdirSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { createInterface } from 'node:readline'

const args = process.argv.slice(2)
const file = args.find((a) => !a.startsWith('--'))
const doVerify = args.includes('--verify')
if (!file || !existsSync(file)) {
  console.error('用法: node --import tsx server/tools/import-snapshot.mjs <snapshot.json> [--verify]')
  process.exit(1)
}

// 数据目录环境变量须在导入 db 模块前设置
const dataDir = process.env.PROJECTOS_DATA_DIR ?? resolve(process.cwd(), 'data')
if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true })
process.env.PROJECTOS_DATA_DIR = dataDir

const snap = JSON.parse(readFileSync(file, 'utf8'))
if (snap?.app !== 'projectos-construction') {
  console.error('不是有效的 projectos 快照文件（缺少 app 标识）')
  process.exit(1)
}

const { db } = await import('../src/db/index.js')
const { TABLE_BY_NAME } = await import('../src/db/registry.js')
const { entityToRow } = await import('../src/db/serialize.js')
const { buildApp } = await import('../src/app.js')

const BATCH = 500
const jobId = `cli_${Date.now().toString(36)}`
let total = 0
let done = 0

// 通过 HTTP 层（app.inject）走 /migration/batch，与浏览器迁移同一幂等语义
const app = await buildApp({ logger: false })

async function post(url, body) {
  const res = await app.inject({ method: 'POST', url, payload: body })
  const json = res.json()
  // 422 = verify 校验未通过：业务结果而非异常，交由调用方按 checks 呈现
  if (res.statusCode === 422 && url.endsWith('/migration/verify')) return json
  if (res.statusCode >= 400) throw new Error(`${url} → ${res.statusCode}: ${JSON.stringify(json)}`)
  return json
}

for (const [name, rows] of Object.entries(snap.data ?? {})) {
  const def = TABLE_BY_NAME.get(name)
  if (!def || !Array.isArray(rows) || rows.length === 0) continue
  total += rows.length
}
console.log(`快照导出时间: ${snap.exportedAt}，共 ${total} 条记录，${Object.keys(snap.data ?? {}).length} 张表`)

for (const [name, rows] of Object.entries(snap.data ?? {})) {
  const def = TABLE_BY_NAME.get(name)
  if (!def || !Array.isArray(rows) || rows.length === 0) continue
  for (let i = 0; i < rows.length; i += BATCH) {
    const chunk = rows.slice(i, i + BATCH)
    const batchId = `${jobId}:${name}:${Math.floor(i / BATCH)}`
    const r = await post('/api/v1/migration/batch', { jobId, batchId, table: name, records: chunk })
    if (r.failed > 0) {
      console.warn(`  [${name}] 批 ${batchId}: ${r.failed} 条失败 →`, JSON.stringify(r.failures))
    }
    done += chunk.length
    process.stdout.write(`\r已导入 ${done}/${total}`)
  }
}
console.log('')

if (doVerify) {
  const localCounts = {}
  for (const [name, rows] of Object.entries(snap.data ?? {})) {
    if (TABLE_BY_NAME.has(name) && Array.isArray(rows)) localCounts[name] = rows.length
  }
  const rep = (await post('/api/v1/migration/verify', { jobId, localCounts })).data ?? {}
  for (const c of rep.checks ?? []) {
    const detail = c.passed ? '' : ' — ' + (typeof c.detail === 'string' ? c.detail : JSON.stringify(c.detail))
    console.log(`${c.passed ? '✓' : '✗'} ${c.name}${detail}`)
  }
  console.log(rep.passed ? '六项校验全部通过' : '存在未通过的校验项，详见上方明细')
  process.exit(rep.passed ? 0 : 2)
}
console.log('导入完成（未执行校验；可加 --verify）')
process.exit(0)
