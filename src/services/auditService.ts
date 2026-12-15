import { db } from '@/database'
import { uid } from '@/utils'
import type { AuditLog } from '@/models'

/** 操作留痕（P1-14）。只追加，不修改、不删除。 */
export const auditService = {
  async log(input: Omit<AuditLog, 'id' | 'at'>): Promise<void> {
    await db.auditLogs.put({
      id: uid('log'),
      at: new Date().toISOString(),
      ...input,
    })
  },

  async byEntity(entity: string, entityId: string): Promise<AuditLog[]> {
    const all = await db.auditLogs.where('entityId').equals(entityId).toArray()
    return all.filter((l) => l.entity === entity).sort((a, b) => b.at.localeCompare(a.at))
  },

  async recent(limit = 50): Promise<AuditLog[]> {
    const all = await db.auditLogs.toArray()
    return all.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit)
  },
}
