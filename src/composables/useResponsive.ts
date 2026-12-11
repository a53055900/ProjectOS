import { onMounted, onUnmounted, ref, type Ref } from 'vue'

export type Breakpoint = 'mobile' | 'tablet' | 'desktop' | 'wide'

function detect(w: number): Breakpoint {
  if (w < 768) return 'mobile'
  if (w < 1024) return 'tablet'
  if (w < 1600) return 'desktop'
  return 'wide'
}

const width = ref(typeof window === 'undefined' ? 1440 : window.innerWidth)
const bp = ref<Breakpoint>(detect(width.value))
let listeners = 0
let handler: (() => void) | null = null

function ensure() {
  if (typeof window === 'undefined') return
  listeners += 1
  // 在组件挂载时重新同步一次，避免模块加载时 window.innerWidth 与真实尺寸不一致
  width.value = window.innerWidth
  bp.value = detect(window.innerWidth)
  if (!handler) {
    handler = () => {
      width.value = window.innerWidth
      bp.value = detect(window.innerWidth)
    }
    window.addEventListener('resize', handler, { passive: true })
    window.addEventListener('orientationchange', handler)
  }
}

function release() {
  listeners = Math.max(0, listeners - 1)
  if (listeners === 0 && handler && typeof window !== 'undefined') {
    window.removeEventListener('resize', handler)
    window.removeEventListener('orientationchange', handler)
    handler = null
  }
}

/** 响应式断点：mobile(<768) / tablet(<1024) / desktop(<1600) / wide */
export function useResponsive() {
  onMounted(ensure)
  onUnmounted(release)
  return {
    width,
    bp,
    isMobile: () => bp.value === 'mobile',
    isTablet: () => bp.value === 'tablet',
    isDesktop: () => bp.value === 'desktop' || bp.value === 'wide',
  }
}

/** 非组件场景（如 store / service）可用的当前断点 */
export function currentBreakpoint(): Breakpoint {
  return bp.value
}

export function useMediaQuery(query: string): Ref<boolean> {
  const matches = ref(false)
  let mql: MediaQueryList | null = null
  const onChange = (e: MediaQueryListEvent) => (matches.value = e.matches)
  onMounted(() => {
    if (typeof window === 'undefined') return
    mql = window.matchMedia(query)
    matches.value = mql.matches
    mql.addEventListener('change', onChange)
  })
  onUnmounted(() => {
    mql?.removeEventListener('change', onChange)
  })
  return matches
}
