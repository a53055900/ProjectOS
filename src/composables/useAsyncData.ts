import { ref, onMounted, watch, type Ref } from 'vue'
import { useToast } from './useToast'

/**
 * 统一的数据加载封装：负责 loading / 错误处理 / 依赖变化时重载。
 * 页面组件通过它取数，避免在每个组件里重复写 try / finally。
 */
export function useAsyncData<T>(
  loader: () => Promise<T>,
  options: { immediate?: boolean; initial?: T; watchSources?: Ref<unknown>[] } = {},
) {
  const { immediate = true, initial = undefined as unknown as T } = options
  const data = ref<T>(initial) as Ref<T>
  const loading = ref(false)
  const error = ref<Error | null>(null)

  async function reload() {
    loading.value = true
    error.value = null
    try {
      data.value = await loader()
    } catch (e) {
      error.value = e as Error
      // 数据加载失败必须让用户可见，而不是静默 console.error（R3）
      useToast().error((e as Error).message || '数据加载失败，请重试')
    } finally {
      loading.value = false
    }
  }

  onMounted(() => {
    if (immediate) void reload()
  })

  if (options.watchSources?.length) {
    watch(options.watchSources, () => void reload())
  }

  return { data, loading, error, reload }
}
