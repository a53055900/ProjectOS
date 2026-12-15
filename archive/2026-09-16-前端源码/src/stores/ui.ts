import { defineStore } from 'pinia'
import { ref } from 'vue'

/** UI 领域：就绪态 + 移动端抽屉 + 搜索面板 */
export const useUiStore = defineStore('ui', () => {
  const ready = ref(false)
  const sidebarOpen = ref(false) // 移动端抽屉 / 平板折叠
  const searchOpen = ref(false)

  function toggleMobileSidebar(force?: boolean) {
    sidebarOpen.value = force ?? !sidebarOpen.value
  }
  function openSearch(force = true) {
    searchOpen.value = force
  }

  return { ready, sidebarOpen, searchOpen, toggleMobileSidebar, openSearch }
})
