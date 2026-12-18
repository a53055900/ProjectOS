/**
 * IPv4 计算工具（并入自「运维杂记」的 IP 规划 / 子网计算器）
 * 纯函数、无依赖，供 IP 台账与工具箱共用。
 */

export interface Ipv4 {
  a: number
  b: number
  c: number
  d: number
}

export function parseIpv4(input: string): Ipv4 | null {
  const text = input.trim()
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(text)) return null
  const parts = text.split('.').map((n) => Number(n))
  if (parts.some((n) => n < 0 || n > 255)) return null
  return { a: parts[0]!, b: parts[1]!, c: parts[2]!, d: parts[3]! }
}

export function ipToInt(input: string): number | null {
  const ip = parseIpv4(input)
  if (!ip) return null
  return ((ip.a << 24) >>> 0) + (ip.b << 16) + (ip.c << 8) + ip.d
}

export function intToIp(value: number): string {
  const n = value >>> 0
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.')
}

/** 前缀长度 → 掩码（如 24 → 255.255.255.0） */
export function prefixToMask(prefix: number): string {
  const p = clampPrefix(prefix)
  const mask = p === 0 ? 0 : (0xffffffff << (32 - p)) >>> 0
  return intToIp(mask)
}

/** 掩码 → 前缀长度；非法（非连续 1）返回 null */
export function maskToPrefix(mask: string): number | null {
  const n = ipToInt(mask)
  if (n === null) return null
  let ones = 0
  for (let i = 31; i >= 0; i -= 1) {
    if ((n >>> i) & 1) ones += 1
    else break
  }
  const expect = ones === 0 ? 0 : (0xffffffff << (32 - ones)) >>> 0
  return expect === n >>> 0 ? ones : null
}

export function clampPrefix(prefix: number): number {
  if (!Number.isFinite(prefix)) return 24
  return Math.min(32, Math.max(0, Math.floor(prefix)))
}

export interface SubnetInfo {
  /** 标准写法 192.168.1.0/24 */
  cidr: string
  network: string
  broadcast: string
  mask: string
  prefix: number
  /** 可用主机数（/31、/32 特殊处理） */
  hostCount: number
  firstHost: string
  lastHost: string
  /** 私有地址 / 保留地址 */
  isPrivate: boolean
  /** 地址类别（A/B/C/D/E） */
  classLabel: string
  wildcard: string
}

export function subnetInfo(input: string, prefix = 24): SubnetInfo | null {
  const ipInt = ipToInt(input.split('/')[0] ?? '')
  if (ipInt === null) return null
  const p = input.includes('/') ? maskToPrefix(input.split('/')[1] ?? '') ?? clampPrefix(prefix) : clampPrefix(prefix)
  const mask = p === 0 ? 0 : (0xffffffff << (32 - p)) >>> 0
  const network = (ipInt & mask) >>> 0
  const broadcast = (network | (~mask >>> 0)) >>> 0
  const total = 2 ** (32 - p)
  const hostCount = p >= 31 ? (p === 32 ? 1 : 2) : Math.max(0, total - 2)
  const firstHost = p >= 31 ? network : network + 1
  const lastHost = p >= 31 ? broadcast : broadcast - 1
  const first = (ipInt >>> 24) & 255
  const classLabel = first < 128 ? 'A' : first < 192 ? 'B' : first < 224 ? 'C' : first < 240 ? 'D(组播)' : 'E(保留)'
  const isPrivate =
    first === 10 ||
    (first === 172 && ((ipInt >>> 16) & 255) >= 16 && ((ipInt >>> 16) & 255) <= 31) ||
    (first === 192 && ((ipInt >>> 16) & 255) === 168)
  return {
    cidr: `${intToIp(network)}/${p}`,
    network: intToIp(network),
    broadcast: intToIp(broadcast),
    mask: intToIp(mask),
    prefix: p,
    hostCount,
    firstHost: intToIp(firstHost),
    lastHost: intToIp(lastHost),
    isPrivate,
    classLabel,
    wildcard: intToIp(~mask >>> 0),
  }
}

/** 判断某个 IP 是否落在网段内（支持 192.168.1.0/24 或裸 IP） */
export function ipInSubnet(ip: string, subnet: string): boolean {
  if (!subnet) return false
  const info = subnetInfo(subnet.includes('/') ? subnet : `${subnet}/24`)
  const n = ipToInt(ip)
  if (!info || n === null) return false
  const net = ipToInt(info.network)
  const bcast = ipToInt(info.broadcast)
  return net !== null && bcast !== null && n >= net && n <= bcast
}

/** 超大网段（/16 以下）不做逐条枚举，避免把浏览器卡死 */
export const ENUM_LIMIT = 4096

/** 列出网段内可用主机（最多 limit 条） */
export function listHosts(subnet: string, limit = ENUM_LIMIT): string[] {
  const info = subnetInfo(subnet.includes('/') ? subnet : `${subnet}/24`)
  if (!info) return []
  const start = ipToInt(info.network)
  if (start === null) return []
  const out: string[] = []
  const count = Math.min(info.hostCount, limit)
  const base = info.prefix >= 31 ? start : start + 1
  for (let i = 0; i < count; i += 1) out.push(intToIp(base + i))
  return out
}

/** 子网切分（等长）：把 /24 切成 4 个 /26 */
export function splitSubnet(subnet: string, newPrefix: number): string[] {
  const info = subnetInfo(subnet.includes('/') ? subnet : `${subnet}/24`)
  if (!info) return []
  const target = clampPrefix(newPrefix)
  if (target < info.prefix) return []
  const parts: string[] = []
  const step = 2 ** (32 - target)
  const start = ipToInt(info.network) ?? 0
  const end = ipToInt(info.broadcast) ?? 0
  for (let n = start; n <= end; n += step) {
    parts.push(`${intToIp(n)}/${target}`)
    if (parts.length >= 256) break
  }
  return parts
}

/** 网段总地址数 */
export function addressCount(prefix: number): number {
  return 2 ** (32 - clampPrefix(prefix))
}