import { defineStore } from 'pinia'
import { ref } from 'vue'
import { db } from '@/database'
import type { AppSettings } from '@/models'
import type { Role } from '@/constants/permissions'

export const DEFAULT_SETTINGS: AppSettings = {
  id: 'app',
  orgName: '哈尔滨鑫海智能科技有限公司',
  theme: 'system',
  currentProjectId: '',
  sidebarCollapsed: false,
  density: 'comfortable',
  seededVersion: 1,
  currentRole: 'owner',
}

/** 设置领域：全局配置 + 持久化 */
export const useSettingsStore = defineStore('settings', () => {
  const settings = ref<AppSettings>({ ...DEFAULT_SETTINGS })

  async function persist() {
    await db.settings.put({ ...settings.value })
  }
  async function setCurrentProject(id: string) {
    settings.value.currentProjectId = id
    await persist()
  }
  async function setTheme(theme: AppSettings['theme']) {
    settings.value.theme = theme
    await persist()
  }
  async function toggleSidebar(force?: boolean) {
    settings.value.sidebarCollapsed = force ?? !settings.value.sidebarCollapsed
    await persist()
  }
  async function setRole(role: Role) {
    settings.value.currentRole = role
    await persist()
  }
  async function setOperatorName(name: string) {
    settings.value.operatorName = name
    await persist()
  }

  return { settings, persist, setCurrentProject, setTheme, toggleSidebar, setRole, setOperatorName }
})
