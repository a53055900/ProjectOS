import { db } from '@/database'
import { createRepository } from './base'
import { cmpText } from '@/utils/sort'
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

    // ⑤ 编码后缀兜底（CAM-001 输入 001）
    const suffix = mats.find((m) => norm(m.code).endsWith(key))
    if (suffix) return await pick(suffix, 'code')

    return null
  },
}

export type BarcodeService = typeof barcodeService