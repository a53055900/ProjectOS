/**
 * 定位采集（施工照片水印用）
 *
 * 为什么缓存几分钟：手机 GPS 首次定位要 3~10 秒，用户连拍十几张时不该每张都等。
 * 同一现场 3 分钟内复用上一次坐标，位置误差远小于"多等 5 秒"的时间成本。
 * 取不到（浏览器不支持 / 用户拒绝授权 / 超时）一律返回 null，拍照上传照常进行，只是水印少一行。
 */

export interface GeoPoint {
  lat: number
  lng: number
  /** 水平精度（米），有的设备不给，可能是 undefined */
  accuracy?: number
  /** 采集时刻（ms），用于判断缓存是否过期 */
  at: number
}

const CACHE_TTL = 3 * 60 * 1000
let cache: GeoPoint | null = null

export function isGeoSupported(): boolean {
  return typeof navigator !== 'undefined' && 'geolocation' in navigator
}

/** 读缓存坐标（未过期才返回） */
export function cachedLocation(maxAge = CACHE_TTL): GeoPoint | null {
  if (!cache) return null
  return Date.now() - cache.at <= maxAge ? cache : null
}

export function clearLocationCache(): void {
  cache = null
}

/**
 * 取一次当前坐标。
 * @param timeout 允许等待的毫秒数，默认 8 秒（现场信号差时也别把用户卡死）
 */
export function captureLocation(timeout = 8000): Promise<GeoPoint | null> {
  if (!isGeoSupported()) return Promise.resolve(null)
  return new Promise((resolve) => {
    let settled = false
    const finish = (v: GeoPoint | null) => {
      if (settled) return
      settled = true
      resolve(v)
    }
    const timer = setTimeout(() => finish(cachedLocation(10 * 60 * 1000)), timeout)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        clearTimeout(timer)
        const point: GeoPoint = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : undefined,
          at: Date.now(),
        }
        cache = point
        finish(point)
      },
      () => {
        clearTimeout(timer)
        // 失败时退回最近的缓存（哪怕久一点），总比水印上什么都没有强
        finish(cachedLocation(10 * 60 * 1000))
      },
      { enableHighAccuracy: true, timeout, maximumAge: 60_000 },
    )
  })
}

/** 缓存优先，没有就现取：上传链路用这个，避免每次上传都等 GPS */
export async function ensureLocation(): Promise<GeoPoint | null> {
  const hit = cachedLocation()
  if (hit) return hit
  return captureLocation()
}

/** 45.123456°N 126.987654°E —— 带方向比负数坐标好认，也符合工地习惯 */
export function formatCoord(lat: number, lng: number): string {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return ''
  if (lat === 0 && lng === 0) return ''
  const ns = lat >= 0 ? 'N' : 'S'
  const ew = lng >= 0 ? 'E' : 'W'
  return `${Math.abs(lat).toFixed(6)}°${ns} ${Math.abs(lng).toFixed(6)}°${ew}`
}

/** 精度写成 ±12m，甲方看照片时能判断是"就在这个杆边上"还是"大概在这个片区" */
export function formatAccuracy(accuracy?: number): string {
  if (typeof accuracy !== 'number' || !Number.isFinite(accuracy) || accuracy <= 0) return ''
  return `±${accuracy >= 10 ? Math.round(accuracy) : accuracy.toFixed(1)}m`
}

/** 水印里的一整行：位置：45.12°N 126.98°E（±12m） */
export function formatGeoLine(p?: Pick<GeoPoint, 'lat' | 'lng' | 'accuracy'> | null): string {
  if (!p) return ''
  const coord = formatCoord(p.lat, p.lng)
  if (!coord) return ''
  const acc = formatAccuracy(p.accuracy)
  return `位置：${coord}${acc ? `（${acc}）` : ''}`
}

/** 点开地图看点位：优先高德（手机装了会直接唤起），没装则打开网页 */
export function mapUrl(lat: number, lng: number, name = '拍照位置'): string {
  const nm = encodeURIComponent(name)
  return `https://uri.amap.com/marker?position=${lng.toFixed(6)},${lat.toFixed(6)}&name=${nm}&callnative=1`
}

export function copyText(text: string): Promise<boolean> {
  if (!text) return Promise.resolve(false)
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard
      .writeText(text)
      .then(() => true)
      .catch(() => false)
  }
  return Promise.resolve(false)
}
/* ---------------- 签到轨迹用的距离计算 ---------------- */
/*
 * 不引第三方库：只有两三个函数，装一个地图库不值当。
 * 精度：haversine 把地球当正球，1 公里内误差在米级，用于核对出勤足够，
 * 不要拿它做导航或工程放样。
 */

const EARTH_R = 6371008.8

/** 两点间球面距离（米） */
export function distanceMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const lat1 = toRad(a.lat)
  const lat2 = toRad(b.lat)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2
  return Math.round(2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(h))))
}

/** 轨迹总里程（米）：相邻点累加 */
export function trailDistance(points: Array<{ lat: number; lng: number }>): number {
  let total = 0
  for (let i = 1; i < points.length; i++) {
    const p = points[i]
    const q = points[i - 1]
    if (!p || !q) continue
    total += distanceMeters(q, p)
  }
  return total
}

/** 公里显示：不足 1 公里显示米 */
export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) return '0 米'
  if (meters < 1000) return `${Math.round(meters)} 米`
  return `${(meters / 1000).toFixed(2)} 公里`
}

/** 高德导航链接（手机点开即可；走 uri 协议，无需 key） */
export function amapRouteUrl(points: Array<{ lat: number; lng: number; name?: string }>): string {
  if (points.length < 2) return ''
  const p = (x: { lat: number; lng: number; name?: string }) =>
    `${x.lng.toFixed(6)},${x.lat.toFixed(6)},${encodeURIComponent(x.name ?? '打卡点')}`
  const from = points[0]
  const to = points[points.length - 1]
  if (!from || !to) return ''
  return `https://uri.amap.com/navigation?from=${p(from)}&to=${p(to)}&mode=car&coordinate=gaode&callnative=0`
}
