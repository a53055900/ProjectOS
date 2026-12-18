/**
 * 图纸点位符号库（并入自「运维杂记」的 drawing_symbols）
 *
 * 为什么单独放常量：点位要按「符号编码 + 系统」统计并写进材料预算，
 * 编码必须稳定，不能随界面文案改来改去；单位与 BOM 名称也只在这一处定义。
 */

export interface OpsSymbolDef {
  code: string
  /** 符号名称（图例上显示） */
  name: string
  /** 所属系统 */
  system: string
  /** 图上标记的两个字，空间小 */
  short: string
  /** 单位：台 / 个 / 只 / 把 */
  unit: '台' | '个' | '只' | '把'
  /** 写入材料预算时的物料名（带「图纸算量」后缀，便于和手工清单区分） */
  bomName: string
}

export const SYMBOL_LIB: OpsSymbolDef[] = [
  { code: 'CAM-BULLET', name: '枪机', system: '视频监控', short: '枪', unit: '台', bomName: '网络摄像机-枪机（图纸算量）' },
  { code: 'CAM-DOME', name: '半球', system: '视频监控', short: '半', unit: '台', bomName: '网络摄像机-半球（图纸算量）' },
  { code: 'CAM-PTZ', name: '球机', system: '视频监控', short: '球', unit: '台', bomName: '网络摄像机-球机（图纸算量）' },
  { code: 'NVR', name: 'NVR 录像机', system: '视频监控', short: 'N', unit: '台', bomName: 'NVR 录像机（图纸算量）' },
  { code: 'ACS-READER', name: '门禁读卡器', system: '门禁', short: '读', unit: '台', bomName: '门禁读卡器（图纸算量）' },
  { code: 'ACS-LOCK', name: '电锁', system: '门禁', short: '锁', unit: '把', bomName: '门禁电锁（图纸算量）' },
  { code: 'ACS-CTRL', name: '门禁控制器', system: '门禁', short: '控', unit: '台', bomName: '门禁控制器（图纸算量）' },
  { code: 'NET-PANEL', name: '网络面板', system: '网络', short: '面', unit: '个', bomName: '网络面板（图纸算量）' },
  { code: 'NET-AP', name: '无线 AP', system: '网络', short: 'AP', unit: '台', bomName: '无线 AP（图纸算量）' },
  { code: 'SW-ACC', name: '接入交换机', system: '网络', short: '交', unit: '台', bomName: '接入交换机（图纸算量）' },
  { code: 'ALM-PIR', name: '红外探测器', system: '报警', short: '探', unit: '个', bomName: '红外探测器（图纸算量）' },
  { code: 'ALM-SMOKE', name: '烟感', system: '报警', short: '烟', unit: '个', bomName: '烟感探测器（图纸算量）' },
  { code: 'AUD-SPK', name: '广播音箱', system: '广播', short: '音', unit: '只', bomName: '广播音箱（图纸算量）' },
  { code: 'OTHER', name: '其他设备', system: '其他', short: '其', unit: '个', bomName: '其他设备（图纸算量）' },
]

export const SYSTEM_COLORS: Record<string, string> = {
  视频监控: '#0A84FF',
  门禁: '#FF9F0A',
  网络: '#30D158',
  报警: '#FF453A',
  广播: '#BF5AF2',
  其他: '#8E8E93',
}

export function symbolDef(code: string): OpsSymbolDef | undefined {
  return SYMBOL_LIB.find((s) => s.code === code)
}

export function systemColor(system: string): string {
  return SYSTEM_COLORS[system] ?? '#8E8E93'
}

/** 按系统分组，用于符号选择条 */
export const SYMBOL_GROUPS: Array<{ system: string; items: OpsSymbolDef[] }> = (() => {
  const map = new Map<string, OpsSymbolDef[]>()
  SYMBOL_LIB.forEach((s) => {
    const list = map.get(s.system) ?? []
    list.push(s)
    map.set(s.system, list)
  })
  return [...map.entries()].map(([system, items]) => ({ system, items }))
})()