/**
 * 离线写队列（架构设计 5.7）
 *
 * 关键约束：队列**不复用业务库**。业务库 projectos 有 33 张表且 Dexie 版本已从 v1
 * 累加到 v5，插入新版本会要求所有既有实例升级；因此单独开一个 projectos-sync
 * 库存放队列，业务库结构保持冻结——这也是架构设计要求「把重构和换实现分两步」
 * 的可回滚前提。
 */
import Dexie, { type Table } from 'dexie'

export interface QueueItem {
  /** 自增主键，仅用于顺序 */
  seq?: number
  resource: string
  id: string
  op: 'create' | 'update' | 'delete'
  /** 完整实体快照（delete 时为 null），重放时整条提交最稳 */
  payload: Record<string, unknown> | null
  createdAt: string
  attempts: number
  lastError: string | null
}

class SyncDatabase extends Dexie {
  queue!: Table<QueueItem, number>

  constructor() {
    super('projectos-sync')
    this.version(1).stores({ queue: '++seq, resource, id, createdAt' })
  }
}

export const syncDb = new SyncDatabase()

export async function enqueue(item: Omit<QueueItem, 'seq' | 'createdAt' | 'attempts' | 'lastError'>): Promise<void> {
  await syncDb.queue.add({
    ...item,
    createdAt: new Date().toISOString(),
    attempts: 0,
    lastError: null,
  })
}

export async function pendingCount(): Promise<number> {
  return syncDb.queue.count()
}

export async function allQueued(): Promise<QueueItem[]> {
  return syncDb.queue.orderBy('seq').toArray()
}

export async function dropSeqs(seqs: number[]): Promise<void> {
  await syncDb.queue.bulkDelete(seqs)
}

export async function markFailed(seq: number, error: string): Promise<void> {
  await syncDb.queue.update(seq, { attempts: (await syncDb.queue.get(seq))?.attempts ?? 0 + 1, lastError: error })
}

export async function clearQueue(): Promise<void> {
  await syncDb.queue.clear()
}
