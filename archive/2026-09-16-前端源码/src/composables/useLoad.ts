import { ref } from 'vue'

/**
 * 统一视图加载封装：loading / error / 重试。
 * 替代各视图里散落的 `loading.value = true ... loading.value = false`，
 * 保证 IndexedDB 偶发错误时不会永久停在读条，并能重试。
 */
export function useLoad(fn: () => Promise<void> | void) {
  const loading = ref(false)
  const error = ref<string | null>(null)

  async function run() {
    loading.value = true
    error.value = null
    try {
      await fn()
    } catch (e) {
      error.value = e instanceof Error ? e.message : String(e)
    } finally {
      loading.value = false
    }
  }

  return { loading, error, run, retry: run }
}
