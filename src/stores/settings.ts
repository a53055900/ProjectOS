import { defineStore } from 'pinia'
import { ref } from 'vue'
import { db } from '@/database'
import { createRepository } from '@/services/base'
import type { AppSettings } from '@/models'
import type { Role } from '@/constants/permissions'
import { getStoredServerSession } from '@/data/serverSession'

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
  /**
   * 服务端 settings 表是 key/value 结构（id + key + value），前端配置对象必须整体塞进 value。
   * 历史上这里直接把扁平对象当记录写入，服务端只认得 value 列，于是每次初始化都把 value 写成 NULL，
   * 手机端读不到配置、PATCH 还偶发空 body 400，最终表现为「一直没有数据 / 一直刷新」。
   */
  type SettingsRow = { id: string; key?: string; value?: AppSettings; createdAt: string; updatedAt: string }
  const repository = createRepository<SettingsRow>(db.settings as unknown as import('dexie').Table<SettingsRow, string>, 'set')

  async function load(): Promise<AppSettings | undefined> {
    const row = await repository.get('app')
    const cached = row?.value
    return cached && typeof cached === 'object' ? (cached as AppSettings) : undefined
  }

  /**
   * 上一次成功落库的配置快照。切页会触发多次 persist（当前项目 + 侧栏 + 主题），
   * 内容没变就没必要再写一次库——线上实测每次切页会打 2~3 个 PATCH。
   */
  let lastPersisted = ''

  async function persist() {
    // 员工端的界面筛选、当前项目等状态只属于本次会话；
    // 不向服务端 settings 写入，避免把员工误当成管理员修改系统配置。
    if (getStoredServerSession()?.role === 'worker') return
    // 配置写失败不能拖垮启动流程：本机内存里的设置继续生效，下次操作再重试
    try {
      const snapshot = JSON.stringify(settings.value)
      if (snapshot === lastPersisted) return
      const existing = await repository.get('app')
      const payload = { id: 'app', key: 'app', value: { ...settings.value } }
      if (existing) await repository.update('app', payload as never)
      else await repository.create(payload as never)
      lastPersisted = snapshot
    } catch (e) {
      console.warn('[settings] 配置同步失败，先按本机配置运行', e)
    }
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
    if (getStoredServerSession()?.role === 'worker') return
    settings.value.currentRole = role
    await persist()
  }
  async function setOperatorName(name: string) {
    settings.value.operatorName = name
    await persist()
  }

  return { settings, load, persist, setCurrentProject, setTheme, toggleSidebar, setRole, setOperatorName }
})
