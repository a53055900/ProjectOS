// 设备型号库存聚合：把逐台设备实例按「品牌 + 型号」汇总成库存看板所需的口径
// 口径（贴合弱电工程语义）：
//  库存 total  = 该型号登记设备总数
//  安装 onSite = 现场在网（installed 已安装 / accepted 已验收 / debugging 调试中）
//  剩余 remaining = total - onSite（还能装到现场的数量）
//  在库 stock  = 状态为 stock（仓库待安装）
//  故障 fault  = fault 故障 + scrapped 报废（损耗，单独预警，不计入安装也不计入剩余误导）
import type { Device } from '@/models'

export interface ModelInventory {
  brand: string
  model: string
  category: string
  total: number
  onSite: number
  stock: number
  fault: number
  remaining: number
}

const ON_SITE: ReadonlySet<Device['status']> = new Set(['installed', 'accepted', 'debugging'])
const STOCK: ReadonlySet<Device['status']> = new Set(['stock'])
const FAULT: ReadonlySet<Device['status']> = new Set(['fault', 'scrapped'])

/** 按 品牌 + 型号 聚合设备库存，按 total 降序 */
export function aggregateDeviceInventory(devices: Device[]): ModelInventory[] {
  const map = new Map<string, ModelInventory>()
  for (const d of devices) {
    const key = `${d.brand}||${d.model}`
    let g = map.get(key)
    if (!g) {
      g = {
        brand: d.brand,
        model: d.model,
        category: d.category || '',
        total: 0,
        onSite: 0,
        stock: 0,
        fault: 0,
        remaining: 0,
      }
      map.set(key, g)
    }
    g.total++
    if (ON_SITE.has(d.status)) g.onSite++
    else if (STOCK.has(d.status)) g.stock++
    if (FAULT.has(d.status)) g.fault++
  }
  const arr = [...map.values()]
  for (const g of arr) g.remaining = g.total - g.onSite
  return arr.sort((a, b) => b.total - a.total)
}

/** 百分比（避免除零），四舍五入 */
export function pct(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 100) : 0
}
