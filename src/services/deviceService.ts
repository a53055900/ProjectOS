import { db } from '@/database'
import { createRepository } from './base'
import { dispatch } from '@/automation/engine'
import { stampDeviceStage } from '@/automation/rules'
import type { Device } from '@/models'

const repo = createRepository<Device>(db.devices, 'dev')

export const deviceService = {
  ...repo,

  /** 保存设备：补齐生命周期时间戳 → 设备成本入账 → BOM 四率 → 项目进度 */
  async create(data: Omit<Device, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<Device> {
    const rec = await repo.create(await stampDeviceStage(data as Device))
    await dispatch({ type: 'device:saved', deviceId: rec.id })
    return rec
  },

  async update(id: string, patch: Partial<Device>): Promise<void> {
    const cur = await repo.get(id)
    await repo.update(id, await stampDeviceStage({ ...cur, ...patch } as Device))
    await dispatch({ type: 'device:saved', deviceId: id })
  },

  async remove(id: string): Promise<void> {
    const old = await repo.get(id)
    await repo.remove(id)
    if (old) await dispatch({ type: 'device:removed', deviceId: id, projectId: old.projectId })
  },

  async byProject(projectId: string): Promise<Device[]> {
    return db.devices.where('projectId').equals(projectId).toArray()
  },

  /** 按 IP / 序列号 / MAC / 名称 模糊查询 */
  async search(keyword: string): Promise<Device[]> {
    const k = keyword.trim().toLowerCase()
    if (!k) return []
    const all = await repo.list()
    return all.filter((d) =>
      [d.ip, d.serial, d.mac, d.name, d.model, d.code, d.brand].some((v) => (v ?? '').toLowerCase().includes(k)),
    )
  },

  async stats() {
    const all = await repo.list()
    const byStatus: Record<string, number> = {}
    all.forEach((d) => (byStatus[d.status] = (byStatus[d.status] ?? 0) + 1))
    const priced = all.filter((d) => (d.price ?? 0) > 0)
    return {
      total: all.length,
      byStatus,
      // 只按已填单价的设备估值，避免 0 元设备把资产总额悄悄拉低
      value: priced.reduce((a, d) => a + d.price, 0),
      priced: priced.length,
      unpriced: all.length - priced.length,
      fault: all.filter((d) => d.status === 'fault').length,
    }
  },
}
