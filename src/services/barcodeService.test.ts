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