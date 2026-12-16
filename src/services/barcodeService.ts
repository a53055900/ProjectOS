import { db } from '@/database'
import { createRepository } from './base'
import { cmpText } from '@/utils/sort'
import { isMaterialEnabled } from '@/models'
import type { Material, MaterialBarcode, MaterialBarcodeKind } from '@/models'

const repo = createRepository<MaterialBarcode>(db.materialBarcodes, 'mbc')

/** 扫码解析结果：命中哪个物料、这次扫了多少件、命中的是什么码 */
export interface ScanHit {
  materialId: string
  material: Material
  /** 本次应计入的数量（箱码按整箱换算） */
  qty: number
  /** 码的来源：barcode=对照表；legacy=物料档案上的单条码；code=物料编码；serial=设备机身码 */
  source: 'barcode' | 'legacy' | 'code' | 'serial'
  /** 命中的码原文 */
  code: string
  /** 命中设备机身码时给出设备 id（用于定位到具体那一台） */
  deviceId?: string
  deviceCode?: string
  deviceName?: string
  kind?: MaterialBarcodeKind
}

/** 模糊查询候选：手输编码时告诉现场「你要找的是哪一个」 */
export interface ScanCandidate {
  /** 候选码原文（选中后直接用这个码走 resolve） */
  code: string
  materialId: string
  name: string
  spec?: string
  unit?: string
  /** 码的来源：条码对照表 / 物料档案老条码 / 物料编码 / 设备机身码 */
  kind: 'barcode' | 'legacy' | 'code' | 'serial'
  /** 这个码对应的件数（箱码 > 1） */
  qty: number
  /** 机身码时带上设备编号，同型号多台靠它区分 */
  deviceCode?: string
  /** 匹配分：0 精确 / 1 前缀 / 2 包含 / 3 名称包含 */
  score: number
}

const norm = (s?: string) => (s ?? '').trim().toLowerCase()

/**
 * 条码服务：所有扫码入口（入库 / 出库 / 盘点 / 查询）统一走 resolve()，
 * 避免每个页面各写一套匹配规则、扫出来结果不一样。
 */
export const barcodeService = {
  ...repo,

  async listByMaterial(materialId: string): Promise<MaterialBarcode[]> {
    const rows = await db.materialBarcodes.where('materialId').equals(materialId).toArray()
    return rows.sort((a, b) => cmpText(a.code, b.code))
  },

  async all(): Promise<MaterialBarcode[]> {
    return repo.list()
  },

  /** 某个码是否已被占用（跨对照表 + 物料档案上的老条码字段 + 物料编码） */
  async occupiedBy(code: string, exceptId?: string): Promise<{ kind: string; label: string } | null> {
    const key = norm(code)
    if (!key) return null
    const codes = await repo.list()
    const hit = codes.find((c) => norm(c.code) === key && c.id !== exceptId)
    if (hit) {
      const m = await db.materials.get(hit.materialId)
      return { kind: 'barcode', label: m?.name ?? hit.materialId }
    }
    const mats = await db.materials.toArray()
    const legacy = mats.find((m) => norm(m.barcode) === key)
    if (legacy) return { kind: 'legacy', label: legacy.name }
    const byCode = mats.find((m) => norm(m.code) === key)
    if (byCode) return { kind: 'code', label: byCode.name }
    return null
  },

  /** 新增一个码：先查重，避免同一个码挂到两个物料上（扫出来认错货） */
  async add(input: {
    materialId: string
    code: string
    kind: MaterialBarcodeKind
    qtyPerCode?: number
    deviceId?: string
    remark?: string
  }): Promise<MaterialBarcode> {
    const code = input.code.trim()
    if (!code) throw new Error('条码不能为空')
    const dup = await this.occupiedBy(code)
    if (dup) throw new Error(`条码「${code}」已被「${dup.label}」占用`)
    return repo.create({
      materialId: input.materialId,
      code,
      kind: input.kind,
      qtyPerCode: input.kind === 'box' ? Math.max(1, Math.round(input.qtyPerCode ?? 1)) : 1,
      deviceId: input.deviceId,
      remark: input.remark,
    })
  },

  async removeCode(id: string): Promise<void> {
    await repo.remove(id)
  },

  /**
   * 模糊查询：输入 123 时，把所有含 123 的码（1234、CAM-12345…）列出来让人挑。
   *
   * 排序按「越像越靠前」：精确 0 → 前缀 1 → 包含 2 → 只有名称包含 3，同分按码排序。
   * 只返回物料存在、且物料没停用的候选（停用物料扫出来也没法用）。
   */
  async suggest(raw: string, limit = 8): Promise<ScanCandidate[]> {
    const key = norm(raw)
    if (!key) return []
    const [mats, codes, devs] = await Promise.all([
      db.materials.toArray(),
      repo.list(),
      db.devices.toArray(),
    ])
    const matById = new Map(mats.map((m) => [m.id, m]))
    const scoreOf = (v: string) => (v === key ? 0 : v.startsWith(key) ? 1 : v.includes(key) ? 2 : -1)
    const out: ScanCandidate[] = []

    // ① 条码对照表（箱码带件数、机身码带设备编号）
    for (const c of codes) {
      const s = scoreOf(norm(c.code))
      if (s < 0) continue
      const m = matById.get(c.materialId)
      if (!m || !isMaterialEnabled(m)) continue
      const dev = c.deviceId ? devs.find((d) => d.id === c.deviceId) : undefined
      out.push({
        code: c.code,
        materialId: m.id,
        name: m.name,
        spec: m.spec,
        unit: m.unit,
        kind: 'barcode',
        qty: Math.max(1, c.qtyPerCode || 1),
        deviceCode: dev?.code,
        score: s,
      })
    }

    // ② 物料档案：老条码 + 物料编码 + 名称兜底
    for (const m of mats) {
      if (!isMaterialEnabled(m)) continue
      if (m.barcode) {
        const s = scoreOf(norm(m.barcode))
        if (s >= 0) {
          out.push({ code: m.barcode, materialId: m.id, name: m.name, spec: m.spec, unit: m.unit, kind: 'legacy', qty: 1, score: s })
        }
      }
      if (m.code) {
        const s = scoreOf(norm(m.code))
        if (s >= 0) {
          out.push({ code: m.code, materialId: m.id, name: m.name, spec: m.spec, unit: m.unit, kind: 'code', qty: 1, score: s })
        }
      }
      if (norm(m.name).includes(key) || norm(m.spec).includes(key)) {
        out.push({ code: m.code || m.barcode || '', materialId: m.id, name: m.name, spec: m.spec, unit: m.unit, kind: 'code', qty: 1, score: 3 })
      }
    }

    // ③ 设备机身码（SN / MAC）
    for (const d of devs) {
      for (const raw of [d.serial, d.mac]) {
        const s = scoreOf(norm(raw))
        if (s < 0 || !raw) continue
        const m = matById.get(d.materialId ?? '')
        if (!m || !isMaterialEnabled(m)) continue
        out.push({
          code: String(raw),
          materialId: m.id,
          name: m.name,
          spec: m.spec,
          unit: m.unit,
          kind: 'serial',
          qty: 1,
          deviceCode: d.code,
          score: s,
        })
      }
    }

    // 去重：同一物料同一个码只留一条（取更优的匹配分）
    const seen = new Map<string, ScanCandidate>()
    for (const c of out) {
      const k = `${c.materialId}|${norm(c.code)}|${c.deviceCode ?? ''}`
      const prev = seen.get(k)
      if (!prev || c.score < prev.score) seen.set(k, c)
    }
    return [...seen.values()]
      .sort((a, b) => a.score - b.score || cmpText(a.code, b.code) || cmpText(a.name, b.name))
      .slice(0, limit)
  },

  /**
   * 扫码解析（各扫码入口的唯一入口）。
   *
   * 匹配优先级：对照表 → 物料档案老条码 → 物料编码精确 → 设备机身码 → 物料编码后缀。
   * 后缀放最后是兜底（老数据只有 CAM-001 这种编码，没有条码），避免误匹配盖掉准确命中。
   */
  async resolve(raw: string): Promise<ScanHit | null> {
    const key = norm(raw)
    if (!key) return null
    const mats = await db.materials.toArray()
    const pick = async (m: Material | undefined, source: ScanHit['source'], qty = 1, extra?: Partial<ScanHit>) => {
      if (!m) return null
      return { materialId: m.id, material: m, qty, source, code: raw.trim(), ...extra } as ScanHit
    }

    // ① 条码对照表（支持箱码换算与机身码定位）
    const codes = await repo.list()
    const hit = codes.find((c) => norm(c.code) === key)
    if (hit) {
      const m = mats.find((x) => x.id === hit.materialId)
      if (m) {
        if (hit.kind === 'sn' && hit.deviceId) {
          const dev = await db.devices.get(hit.deviceId)
          return await pick(m, 'barcode', 1, {
            kind: 'sn',
            deviceId: hit.deviceId,
            deviceCode: dev?.code,
            deviceName: dev?.name,
          })
        }
        return await pick(m, 'barcode', Math.max(1, hit.qtyPerCode || 1), { kind: hit.kind })
      }
    }

    // ② 物料档案上的单条码（兼容老数据）
    const legacy = mats.find((m) => norm(m.barcode) === key)
    if (legacy) return await pick(legacy, 'legacy')

    // ③ 物料编码精确
    const byCode = mats.find((m) => norm(m.code) === key)
    if (byCode) return await pick(byCode, 'code')

    // ④ 设备机身码（SN / MAC）：定位到那一台，再回到它所属的物料
    const devs = await db.devices.toArray()
    const dev = devs.find((d) => norm(d.serial) === key || norm(d.mac) === key)
    if (dev) {
      const m = dev.materialId
        ? mats.find((x) => x.id === dev.materialId)
        : mats.find((x) => norm(x.code) && dev.code.toLowerCase().startsWith(norm(x.code)))
      if (m) {
        return await pick(m, 'serial', 1, {
          kind: 'sn',
          deviceId: dev.id,
          deviceCode: dev.code,
          deviceName: dev.name,
        })
      }
    }

    // ⑤ 编码后缀兜底（CAM-001 输入 001）：只在唯一命中时才认，多个候选交回上层弹选择，
    //    否则「123」会随便匹配到 1234 或 12345，扫错货比扫不出来更糟。
    const suffix = mats.filter((m) => norm(m.code) && norm(m.code).endsWith(key))
    if (suffix.length === 1 && suffix[0]) return await pick(suffix[0], 'code')

    return null
  },
}

export type BarcodeService = typeof barcodeService