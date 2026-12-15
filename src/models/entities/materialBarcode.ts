// 条码对照表：一个物料可以挂多个码（商品码 / 箱码 / 设备机身码），扫码时按码反查物料。
// 单独建表而不是只留 materials.barcode，是因为「一箱 16 个」和「单台机身码」必须能区分，
// 且同一物料在不同供应商下的条码不唯一。
import type { BaseEntity } from './base'

/** 码的类型：商品码按件、箱码按整箱换算、设备码指向具体那一台（SN） */
export type MaterialBarcodeKind = 'sku' | 'box' | 'sn'

export const BARCODE_KIND_OPTIONS: Array<{ value: MaterialBarcodeKind; label: string; hint: string }> = [
  { value: 'sku', label: '商品码', hint: '扫一次计 1 件（厂家条码 / 自编码）' },
  { value: 'box', label: '箱码', hint: '扫一次按「每码数量」计入，如一箱 16 件' },
  { value: 'sn', label: '设备机身码', hint: '指向具体某一台，扫后定位到该台设备' },
]

export const barcodeKindLabel = (k: string): string =>
  BARCODE_KIND_OPTIONS.find((o) => o.value === k)?.label ?? k

export interface MaterialBarcode extends BaseEntity {
  materialId: string
  /** 实际扫到的码，全局唯一（大小写不敏感比较） */
  code: string
  kind: MaterialBarcodeKind
  /** 一条码代表多少件：箱码填整箱数量，其余为 1 */
  qtyPerCode: number
  /** 设备机身码对应的台账 id（kind=sn 时填） */
  deviceId?: string
  remark?: string
}