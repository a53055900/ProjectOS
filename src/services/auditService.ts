import { db } from '@/database'
import { uid } from '@/utils'
import type { AuditLog } from '@/models'
import { cmpText } from '@/utils/sort'
import { dataMode } from '@/data/mode'

/**
 * 操作留痕（P1-14）。只追加，不修改、不删除。
 *
 * 服务端模式下前端不再自己写：服务端有一层全局写操作审计
 * （server/src/audit/recorder.ts），覆盖所有 /api/v1 写请求，
 * 且日志表在应用层和数据库触发器两层都禁止 UPDATE/DELETE。
 *
 * 这里保留本地写入是为了纯浏览器（local）模式与单元测试，
 * 同时避免「同一条操作被前后端各记一遍」。
 */
export const auditService = {
  async log(input: Omit<AuditLog, 'id' | 'at'>): Promise<void> {
    if (dataMode.value !== 'local' && import.meta.env.MODE !== 'test') return
    await db.auditLogs.put({
      id: uid('log'),
      at: new Date().toISOString(),
      ...input,
    })
  },

  async byEntity(entity: string, entityId: string): Promise<AuditLog[]> {
    const all = await db.auditLogs.where('entityId').equals(entityId).toArray()
    return all.filter((l) => l.entity === entity).sort((a, b) => cmpText(b.at, a.at))
  },

  async recent(limit = 50): Promise<AuditLog[]> {
    const all = await db.auditLogs.toArray()
    return all.sort((a, b) => cmpText(b.at, a.at)).slice(0, limit)
  },
}