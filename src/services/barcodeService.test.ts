import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/database'
import { materialService } from './materialService'
import { barcodeService } from './barcodeService'

async function makeMat(code: string, name = '测试物料', over: Record<string, unknown> = {}) {
  return materialService.create({
    code,
    name,
    category: '网络设备',
    unit: '台',
    stock: 0,
    safeStock: 0,
    unitPrice: 100,
    ...over,
  } as Parameters<typeof materialService.create>[0])
}

describe('扫码解析：一码一物', () => {
  beforeEach(async () => {
    await db.materials.clear()
    await db.materialBarcodes.clear()
    await db.devices.clear()
  })

  it('扫商品码命中物料，默认计 1 件', async () => {
    const m = await makeMat('CAM-001', '网络摄像机')
    await barcodeService.add({ materialId: m.id, code: '6901234567890', kind: 'sku' })
    const hit = await barcodeService.resolve('6901234567890')
    expect(hit?.materialId).toBe(m.id)
    expect(hit?.qty).toBe(1)
    expect(hit?.source).toBe('barcode')
  })

  it('扫箱码按整箱数量带入，而不是 1 件', async () => {
    const m = await makeMat('CBL-001', '超六类网线', { unit: '箱' })
    await barcodeService.add({ materialId: m.id, code: 'BOX-16', kind: 'box', qtyPerCode: 16 })
    const hit = await barcodeService.resolve('box-16')
    expect(hit?.qty).toBe(16)
    expect(hit?.kind).toBe('box')
  })

  it('同一个码不能挂到两个物料上', async () => {
    const a = await makeMat('A-1', '物料A')
    const b = await makeMat('B-1', '物料B')
    await barcodeService.add({ materialId: a.id, code: 'SAME-CODE', kind: 'sku' })
    await expect(barcodeService.add({ materialId: b.id, code: 'SAME-CODE', kind: 'sku' })).rejects.toThrow(/占用/)
  })

  it('条码占用检查同时覆盖物料档案上的老条码字段', async () => {
    await makeMat('OLD-1', '老物料', { barcode: '1234' })
    const taken = await barcodeService.occupiedBy('1234')
    expect(taken?.label).toBe('老物料')
  })

  it('扫设备机身码定位到具体那一台', async () => {
    const m = await makeMat('NVR-001', '录像机')
    const dev = await db.devices.add({
      id: 'dev-1',
      code: 'NVR-001-SN001',
      name: '录像机',
      brand: '',
      model: '',
      serial: 'SN-ABC-001',
      status: 'stock',
      price: 0,
      category: '监控设备',
      materialId: m.id,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    } as never)
    const hit = await barcodeService.resolve('SN-ABC-001')
    expect(hit?.deviceId).toBe(String(dev))
    expect(hit?.deviceName).toBe('录像机')
    expect(hit?.materialId).toBe(m.id)
  })

  it('没有条码时退化为物料编码与后缀匹配，完全不认识返回 null', async () => {
    await makeMat('PWR-220', '电源')
    expect((await barcodeService.resolve('PWR-220'))?.source).toBe('code')
    expect((await barcodeService.resolve('220'))?.source).toBe('code')
    expect(await barcodeService.resolve('NOT-EXIST')).toBeNull()
  })
})
describe('编码模糊查询：多个候选不猜，唯一候选自动补齐', () => {
  beforeEach(async () => {
    await db.materials.clear()
    await db.materialBarcodes.clear()
    await db.devices.clear()
  })

  it('输入 123 时把 1234 与 12345 都列出来，且前缀命中排在前面', async () => {
    await makeMat('1234', '枪机 4mm')
    await makeMat('12345', '枪机 6mm')
    await makeMat('9000', '无关物料')
    const list = await barcodeService.suggest('123')
    expect(list.map((c) => c.code)).toEqual(['1234', '12345'])
    expect(list.every((c) => c.score === 1)).toBe(true)
  })

  it('多个后缀候选时 resolve 返回 null，避免 123 随机命中 1234 或 12345', async () => {
    await makeMat('1234', '枪机 4mm')
    await makeMat('12345', '枪机 6mm')
    expect(await barcodeService.resolve('123')).toBeNull()
  })

  it('只输入编码尾部（234）且唯一时 resolve 直接命中', async () => {
    const m = await makeMat('1234', '枪机 4mm')
    const hit = await barcodeService.resolve('234')
    expect(hit?.materialId).toBe(m.id)
  })

  it('只输入前缀（123）时 resolve 不猜，交给 suggest 返回唯一候选由界面补齐', async () => {
    const m = await makeMat('1234', '枪机 4mm')
    expect(await barcodeService.resolve('123')).toBeNull()
    const list = await barcodeService.suggest('123')
    expect(list).toHaveLength(1)
    expect(list[0]?.materialId).toBe(m.id)
    expect((await barcodeService.resolve(list[0]!.code))?.materialId).toBe(m.id)
  })

  it('条码对照表里的码也参与模糊查询，箱码带出件数', async () => {
    const m = await makeMat('CBL-9', '网线')
    await barcodeService.add({ materialId: m.id, code: '123999', kind: 'box', qtyPerCode: 12 })
    const list = await barcodeService.suggest('1239')
    const box = list.find((c) => c.code === '123999')
    expect(box?.qty).toBe(12)
    expect(box?.kind).toBe('barcode')
  })

  it('停用物料不进候选（扫出来也用不了）', async () => {
    await makeMat('1234', '已停用', { enabled: false })
    expect(await barcodeService.suggest('123')).toHaveLength(0)
  })
})
