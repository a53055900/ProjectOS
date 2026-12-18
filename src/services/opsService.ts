/** 运维中心服务层：IP 台账 / 密码库 / 便签 / 图纸算量 */
import { db } from '@/database'
import { createRepository } from './base'
import { ipInSubnet, parseIpv4, subnetInfo } from '@/utils/subnet'
import type { OpsCredential, OpsDrawing, OpsDrawingPath, OpsDrawingSymbol, OpsIpRecord, OpsNote, PathPoint } from '@/models'
import { symbolDef } from '@/constants/opsSymbols'
import { cmpText } from '@/utils/sort'

/** IP 排序：按数值比较，192.168.2.9 才能排在 192.168.2.10 前面 */
function cmpIp(a: string, b: string): number {
  const toNum = (ip: string) => ip.split('.').reduce((acc, n) => acc * 256 + (Number(n) || 0), 0)
  return toNum(a) - toNum(b)
}

/* ============================== IP 地址台账 ============================== */

const ipRepo = createRepository<OpsIpRecord>(db.opsIpRecords, 'ipr')

export interface IpStats {
  total: number
  used: number
  free: number
  reserved: number
  conflict: number
  offline: number
  /** 利用率 %（used / total） */
  usage: number
  vlans: number
}

export const ipRecordService = {
  ...ipRepo,

  async byProject(projectId: string): Promise<OpsIpRecord[]> {
    if (!projectId) return (await ipRepo.list()).sort((a, b) => cmpIp(a.ip, b.ip))
    const list = await db.opsIpRecords.where('projectId').equals(projectId).toArray()
    return list.sort((a, b) => cmpIp(a.ip, b.ip))
  },

  /**
   * 按「项目 + IP」幂等写入：存在就更新，不存在才新增。
   * 为什么不用 create：保存按钮连点两次（弱网、手指抖动）会插出两条同 IP 记录，
   * 内存里的重复校验拦不住异步请求，最终台账上出现"同一个 IP 两台设备"。
   */
  async upsertByIp(row: Partial<OpsIpRecord> & { projectId: string; ip: string }): Promise<OpsIpRecord> {
    const existing = await db.opsIpRecords.where('projectId').equals(row.projectId).toArray()
    const hit = existing.find((r) => r.ip === row.ip)
    if (hit) {
      const { id: _id, createdAt: _c, ...rest } = row as Partial<OpsIpRecord> & { id?: string; createdAt?: string }
      await ipRepo.update(hit.id, rest)
      return { ...hit, ...rest } as OpsIpRecord
    }
    return ipRepo.create(row as never)
  },

  /** 同项目内 IP 重复检测：返回重复 IP 集合 */
  duplicates(rows: OpsIpRecord[]): Set<string> {
    const seen = new Map<string, number>()
    rows.forEach((r) => seen.set(r.ip, (seen.get(r.ip) ?? 0) + 1))
    return new Set([...seen.entries()].filter(([, n]) => n > 1).map(([ip]) => ip))
  },

  stats(rows: OpsIpRecord[]): IpStats {
    const count = (s: OpsIpRecord['status']) => rows.filter((r) => r.status === s).length
    const total = rows.length
    const used = count('used')
    return {
      total,
      used,
      free: count('free'),
      reserved: count('reserved'),
      conflict: count('conflict'),
      offline: count('offline'),
      usage: total ? Math.round((used / total) * 1000) / 10 : 0,
      vlans: new Set(rows.map((r) => r.vlan).filter(Boolean)).size,
    }
  },

  /** 按网段聚合：每个网段的已用 / 容量 / 使用率 */
  bySubnet(rows: OpsIpRecord[]) {
    const map = new Map<string, { subnet: string; used: number; total: number; usage: number }>()
    rows.forEach((r) => {
      const key = r.subnet || '未归网段'
      const info = subnetInfo(key.includes('/') ? key : `${key}/24`)
      const item = map.get(key) ?? { subnet: key, used: 0, total: info?.hostCount ?? 0, usage: 0 }
      if (r.status === 'used') item.used += 1
      map.set(key, item)
    })
    return [...map.values()]
      .map((it) => ({ ...it, usage: it.total ? Math.round((it.used / it.total) * 1000) / 10 : 0 }))
      .sort((a, b) => cmpText(a.subnet, b.subnet))
  },

  /** 批量导入行：自动按 projectId 去重（同 IP 更新，其余新增） */
  async importRows(projectId: string, rows: Partial<OpsIpRecord>[]): Promise<{ created: number; updated: number; skipped: number; errors: string[] }> {
    const existing = await this.byProject(projectId)
    const byIp = new Map(existing.map((r) => [r.ip, r]))
    let created = 0
    let updated = 0
    let skipped = 0
    const errors: string[] = []
    for (const raw of rows) {
      const ip = (raw.ip ?? '').trim()
      if (!ip) {
        skipped += 1
        continue
      }
      if (!parseIpv4(ip)) {
        errors.push(`IP 格式不正确：${ip}`)
        skipped += 1
        continue
      }
      const patch: Partial<OpsIpRecord> = {
        projectId,
        ip,
        status: raw.status ?? 'used',
        subnet: raw.subnet || `${ip.split('.').slice(0, 3).join('.')}.0/24`,
      } as Partial<OpsIpRecord>
      ;(['deviceName', 'assetNo', 'owner', 'vlan', 'deviceType', 'applyDate', 'mac', 'gateway', 'switchName', 'switchPort', 'remark'] as const).forEach((k) => {
        const v = raw[k]
        if (v !== undefined && v !== '') (patch as Record<string, unknown>)[k] = v
      })
      const hit = byIp.get(ip)
      if (hit) {
        await ipRepo.update(hit.id, patch)
        updated += 1
      } else {
        const rec = await ipRepo.create(patch as Omit<OpsIpRecord, 'id' | 'createdAt' | 'updatedAt'>)
        byIp.set(ip, rec)
        created += 1
      }
    }
    return { created, updated, skipped, errors }
  },

  /** 找出与已有网段冲突的 IP（同一 IP 出现在不同项目且都标记为占用） */
  crossProjectConflicts(rows: OpsIpRecord[]): OpsIpRecord[] {
    return rows.filter((r) => r.status === 'used' && rows.some((o) => o.projectId !== r.projectId && o.ip === r.ip && o.status === 'used'))
  },

  /** 判断 IP 是否落在项目登记的某个网段内（用于表单一键带出网段） */
  guessSubnet(ip: string, subnets: string[]): string {
    return subnets.find((s) => ipInSubnet(ip, s)) ?? ''
  },
}

/* ============================== 密码库 ============================== */

const credRepo = createRepository<OpsCredential>(db.opsCredentials, 'crd')

export const credentialService = {
  ...credRepo,
  async listSorted(): Promise<OpsCredential[]> {
    const list = await credRepo.list()
    return list.sort((a, b) => cmpText(a.category, b.category) || cmpText(a.deviceName, b.deviceName))
  },
  async byProject(projectId: string): Promise<OpsCredential[]> {
    const list = await this.listSorted()
    return projectId ? list.filter((c) => c.projectId === projectId) : list
  },
}

/* ============================== 便签 / 笔记 ============================== */

const noteRepo = createRepository<OpsNote>(db.opsNotes, 'not')

export const noteService = {
  ...noteRepo,
  async listSorted(projectId?: string): Promise<OpsNote[]> {
    const list = await noteRepo.list()
    return list
      .filter((n) => !projectId || n.projectId === projectId)
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || cmpText(b.updatedAt, a.updatedAt))
  },
}

/* ============================== 图纸算量 ============================== */

const drawingRepo = createRepository<OpsDrawing>(db.opsDrawings, 'drw')
const pathRepo = createRepository<OpsDrawingPath>(db.opsDrawingPaths, 'drp')
const symbolRepo = createRepository<OpsDrawingSymbol>(db.opsDrawingSymbols, 'dsy')

/** 折线像素长度 */
export function polylineLengthPx(points: PathPoint[]): number {
  let total = 0
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!
    const b = points[i]!
    total += Math.hypot(b.x - a.x, b.y - a.y)
  }
  return Math.round(total * 100) / 100
}

/** 像素长度 → 实际米数（比例尺：scalePx 像素 = scaleM 米） */
export function pxToMeters(px: number, drawing: Pick<OpsDrawing, 'scalePx' | 'scaleM'>): number {
  if (!drawing.scalePx) return 0
  return Math.round((px / drawing.scalePx) * drawing.scaleM * 100) / 100
}

/** 按损耗率 + 每箱米数算箱数（不足一箱算一箱） */
export function boxCount(meters: number, boxMeters: number, wastePercent: number): number {
  if (!boxMeters || meters <= 0) return 0
  const withWaste = meters * (1 + wastePercent / 100)
  return Math.ceil(withWaste / boxMeters)
}

export interface DrawingSummaryRow {
  kind: string
  count: number
  meters: number
  withWaste: number
  boxes: number
}

export const drawingService = {
  ...drawingRepo,
  async byProject(projectId: string): Promise<OpsDrawing[]> {
    const list = await drawingRepo.list()
    return list.filter((d) => d.projectId === projectId).sort((a, b) => cmpText(b.updatedAt, a.updatedAt))
  },
  /** 删图纸：路由与点位一起删，避免留下看不见的孤儿数据 */
  async removeWithPaths(id: string): Promise<void> {
    const [paths, symbols] = await Promise.all([pathRepo.list(), symbolRepo.list()])
    await Promise.all(paths.filter((p) => p.drawingId === id).map((p) => pathRepo.remove(p.id)))
    await Promise.all(symbols.filter((s2) => s2.drawingId === id).map((s2) => symbolRepo.remove(s2.id)))
    await drawingRepo.remove(id)
  },
}

export const drawingPathService = {
  ...pathRepo,
  async byDrawing(drawingId: string): Promise<OpsDrawingPath[]> {
    const list = await pathRepo.list()
    return list.filter((p) => p.drawingId === drawingId).sort((a, b) => cmpText(a.createdAt, b.createdAt))
  },
  /** 汇总：按线缆类型统计长度与箱数 */
  summary(paths: OpsDrawingPath[], drawing: Pick<OpsDrawing, 'boxMeters' | 'wastePercent'>): DrawingSummaryRow[] {
    const map = new Map<string, DrawingSummaryRow>()
    paths.forEach((p) => {
      const row = map.get(p.kind) ?? { kind: p.kind, count: 0, meters: 0, withWaste: 0, boxes: 0 }
      row.count += 1
      row.meters += p.lengthM
      map.set(p.kind, row)
    })
    return [...map.values()].map((r) => {
      const withWaste = Math.round(r.meters * (1 + drawing.wastePercent / 100) * 100) / 100
      return {
        ...r,
        meters: Math.round(r.meters * 100) / 100,
        withWaste,
        boxes: boxCount(r.meters, drawing.boxMeters, drawing.wastePercent),
      }
    })
  },
}
/* ============================== 图纸点位（图例符号） ============================== */

export interface SymbolSummaryRow {
  code: string
  name: string
  system: string
  unit: string
  bomName: string
  count: number
}

export const drawingSymbolService = {
  ...symbolRepo,
  async byDrawing(drawingId: string): Promise<OpsDrawingSymbol[]> {
    const list = await symbolRepo.list()
    return list
      .filter((s) => s.drawingId === drawingId)
      .sort((a, b) => cmpText(a.system, b.system) || cmpText(a.code, b.code) || cmpText(a.createdAt, b.createdAt))
  },
  /** 按符号编码汇总数量（同一编码合并，名称与单位取符号库） */
  summary(symbols: OpsDrawingSymbol[]): SymbolSummaryRow[] {
    const map = new Map<string, SymbolSummaryRow>()
    symbols.forEach((s) => {
      const def = symbolDef(s.code)
      const row = map.get(s.code) ?? {
        code: s.code,
        name: def?.name ?? s.name,
        system: s.system || def?.system || '其他',
        unit: def?.unit ?? '个',
        bomName: def?.bomName ?? `${s.name}（图纸算量）`,
        count: 0,
      }
      row.count += 1
      map.set(s.code, row)
    })
    return [...map.values()].sort((a, b) => cmpText(a.system, b.system) || b.count - a.count)
  },
  /** 现场编号：同一图纸同一编码取已有最大尾号 +1，如「球机-3」；删掉 1 号再加不会重号 */
  nextIndex(symbols: OpsDrawingSymbol[], code: string): number {
    let max = 0
    for (const s of symbols) {
      if (s.code !== code) continue
      const m = /-(\d+)$/.exec(s.name ?? '')
      if (m) max = Math.max(max, Number(m[1]))
    }
    return max + 1
  },
  async removeByDrawing(drawingId: string): Promise<void> {
    const list = await symbolRepo.list()
    await Promise.all(list.filter((s) => s.drawingId === drawingId).map((s) => symbolRepo.remove(s.id)))
  },
}
