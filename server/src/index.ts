/**
 * 进程入口：默认监听 127.0.0.1，由 nginx 反向代理对外暴露
 * （单用户共享免登录模型下不直接暴露端口）。
 *
 * 环境变量：
 *   PROJECTOS_HOST      默认 127.0.0.1
 *   PROJECTOS_PORT      默认 18083
 *   PROJECTOS_DATA_DIR  默认 /var/lib/projectos
 *   PROJECTOS_DB_PATH   默认 $DATA_DIR/projectos.db
 *   PROJECTOS_FILES_DIR 默认 $DATA_DIR/uploads
 *   LOG_LEVEL           默认 info
 */
import { buildApp } from './app.js'
import { sweepAllWorkspaceBlobs } from './routes/files.js'
import { WorkspaceStore } from './db/workspaces.js'
import path from 'node:path'

async function main(): Promise<void> {
  const app = await buildApp({ logger: true })
  const PORT = parseInt(process.env.PROJECTOS_PORT ?? '18083', 10)
  const HOST = process.env.PROJECTOS_HOST ?? '127.0.0.1'
  const DB_FILE = process.env.PROJECTOS_DB_PATH ?? path.join(process.env.PROJECTOS_DATA_DIR ?? '/var/lib/projectos', 'projectos.db')

// 孤儿 blob 定时回收（P2-2 修复，架构设计 4.7 的「定时任务」落地）：
// 默认每小时清一次（软删且引用计数归零 → 物理删除行 + 磁盘文件），
// 启动 10 秒后先清一次。间隔可用 PROJECTOS_BLOB_SWEEP_MS 调整（下限 60s）。
const SWEEP_MS = Math.max(60_000, parseInt(process.env.PROJECTOS_BLOB_SWEEP_MS ?? '3600000', 10) || 3_600_000)
function runSweep(tag: string): void {
  try {
    const r = sweepAllWorkspaceBlobs((app as typeof app & { workspaceStore: WorkspaceStore }).workspaceStore)
    if (r.swept > 0) app.log.info({ swept: r.swept, skipped: r.skipped }, `orphan blob sweep (${tag})`)
  } catch (err) {
    app.log.warn({ err }, `orphan blob sweep failed (${tag})`)
  }
}
setTimeout(() => runSweep('startup'), 10_000).unref()
setInterval(() => runSweep('timer'), SWEEP_MS).unref()

try {
  await app.listen({ port: PORT, host: HOST })
  app.log.info({ db: DB_FILE, host: HOST, port: PORT }, 'projectos server started')
} catch (err) {
  app.log.error(err)
  process.exit(1)
}
}

export { buildApp, sweepAllWorkspaceBlobs }
if (require.main === module) main().catch((err) => {
  console.error(err)
  process.exit(1)
})
