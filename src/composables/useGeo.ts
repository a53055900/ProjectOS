import { ref } from 'vue'

export interface GeoState {
  lat: number
  lng: number
  accuracy: number
  address: string
}

const NOMINATIM = 'https://nominatim.openstreetmap.org/reverse'
const BDC = 'https://api.bigdatacloud.net/data/reverse-geocode-client'

/** 逆地理：先用免 key 的 BigDataCloud（国内可达），再试 Nominatim，都失败退化成坐标文本 */
async function reverse(lat: number, lng: number): Promise<string> {
  const byBdc = await bdcReverse(lat, lng)
  if (byBdc) return byBdc
  try {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 4500)
    const url = `${NOMINATIM}?format=jsonv2&accept-language=zh-CN&zoom=18&lat=${lat}&lon=${lng}`
    const res = await fetch(url, { signal: ctrl.signal })
    clearTimeout(timer)
    if (!res.ok) return ''
    const data = (await res.json()) as { display_name?: string }
    const name = (data.display_name ?? '').replace(/^中国[，,]?/, '').replace(/\s+/g, '')
    return name.slice(0, 80)
  } catch {
    return ''
  }
}

async function bdcReverse(lat: number, lng: number): Promise<string> {
  try {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 4500)
    const res = await fetch(`${BDC}?latitude=${lat}&longitude=${lng}&localityLanguage=zh`, { signal: ctrl.signal })
    clearTimeout(timer)
    if (!res.ok) return ''
    const d = (await res.json()) as {
      principalSubdivision?: string
      city?: string
      locality?: string
      localityInfo?: { administrative?: { name?: string; order?: number }[] }
    }
    const parts = [d.principalSubdivision, d.city, d.locality]
      .map((x) => (x ?? '').replace(/(省|市|区|县)$/, (m) => m))
      .filter(Boolean)
    // 省市区可能重复（如「绥化市/绥化市」），去重后再拼
    const seen = new Set<string>()
    const uniq = parts.filter((x) => (seen.has(x) ? false : (seen.add(x), true)))
    const text = uniq.join('')
    return text ? text.slice(0, 80) : ''
  } catch {
    return ''
  }
}

/** 定位：高精度、单次、带超时；失败给出可读原因 */
export function useGeo() {
  const loading = ref(false)
  const data = ref<GeoState | null>(null)
  const error = ref('')
  /** 同一时刻只发一次定位请求：正在定位时再点，复用同一个 Promise */
  let inflight: Promise<GeoState | null> | null = null

  function locate(): Promise<GeoState | null> {
    if (inflight) return inflight
    inflight = run()
    void inflight.finally(() => {
      inflight = null
    })
    return inflight
  }

  async function run(): Promise<GeoState | null> {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      error.value = '当前浏览器不支持定位，请用手机浏览器或微信打开'
      return null
    }
    loading.value = true
    error.value = ''
    try {
      const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 12000,
          maximumAge: 0,
        })
      })
      const lat = Number(pos.coords.latitude.toFixed(6))
      const lng = Number(pos.coords.longitude.toFixed(6))
      const acc = Math.round(pos.coords.accuracy || 0)
      const text = await reverse(lat, lng)
      data.value = { lat, lng, accuracy: acc, address: text || `纬度 ${lat}，经度 ${lng}` }
      return data.value
    } catch (e) {
      const code = (e as GeolocationPositionError)?.code
      // 手机/平板上"地址栏左侧允许"这种说法不适用，得指向系统权限
      const isPhone =
        typeof navigator !== 'undefined' &&
        (/Android|iPhone|iPad|iPod|Mobile|HarmonyOS/i.test(navigator.userAgent) ||
          (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && window.innerWidth <= 820))
      error.value =
        code === 1
          ? isPhone
            ? '定位权限被拒绝：请在手机「设置 → 浏览器 → 位置」中允许使用位置，回到本页点「重新定位」'
            : '定位权限被拒绝，请在浏览器地址栏左侧允许「位置」后重试'
          : code === 2
            ? '暂时取不到位置（信号弱或在室内），请到空旷处重试'
            : code === 3
              ? '定位超时，请重试'
              : '定位失败，请重试'
      return null
    } finally {
      loading.value = false
    }
  }

  return { loading, data, error, locate }
}
