import { computed } from 'vue'
import { defineStore } from 'pinia'
import { DEFAULT_SETTINGS, useSettingsStore } from './settings'
import { useProjectsStore } from './projects'
import { useUiStore } from './ui'
import { getStoredServerSession } from '@/data/serverSession'
import { isDemoId } from '@/utils/demoData'

/**
 * 聚合 store（门面）：对外保持 useAppStore() 原有 API 不变，
 * 内部按领域拆分为 settings / projects / ui 三个独立 store，
 * 便于维护、按需加载与单元测试。
 */
export const useAppStore = defineStore('app', () => {
  const settings = useSettingsStore()
  const projects = useProjectsStore()
  const ui = useUiStore()

  async function init() {
    const loaded = await settings.load()
    settings.settings = loaded ? { ...DEFAULT_SETTINGS, ...loaded } : { ...DEFAULT_SETTINGS }
    const serverSession = getStoredServerSession()
    let picked: string | null = null
    if (serverSession) {
      // 服务端身份是权限真源；员工不能通过本地角色切换器提升权限。
      settings.settings.currentRole = serverSession.role === 'worker' ? 'worker' : 'owner'
      if (serverSession.role === 'worker') settings.settings.operatorName = serverSession.username
      // 启动时只应用个人选择，多窗口加载不得回写公司的共享设置。
      picked = settings.readSelection()
      settings.restoreSelection()
      if (picked) settings.settings.currentProjectId = picked
    }
    await projects.reloadProjects()
    const list = projects.projects
    const firstReal = list.find((p) => !isDemoId(p.id))?.id
    /* 这里必须重新读一次本窗口的选择：startup 的 settings.load() / 列表请求都是网络等待，
       期间用户可能已经「新建项目并切过去」，再拿上面那次快照赋值会把新项目顶回旧值
       （线上现象：建完项目回工作台，当前项目还是演示项目）。 */
    const pickedNow = settings.readSelection() ?? picked
    const desired = pickedNow ?? settings.settings.currentProjectId
    if (list.some((p) => p.id === desired)) {
      settings.settings.currentProjectId = desired
    } else {
      // 指向的项目已删 / 从来没选过：落到最近更新的真实项目
      settings.settings.currentProjectId = firstReal ?? list[0]?.id ?? ''
    }
    if (!pickedNow && isDemoId(settings.settings.currentProjectId) && firstReal) {
      // 停在服务端存的「上一次演示项目」且本窗口没亲手选过：
      // 演示数据不计入统计，拿它当默认项目会让人误以为「新建的项目不见了」。
      settings.settings.currentProjectId = firstReal
    }
    // 把「本窗口亲手选的项目」同步进响应式镜像，currentProject 才能随之后的选择变化重算
    settings.syncWindowSelection(pickedNow)
    ui.ready = true
  }

  // ⚠️ 子 store 的属性经 Pinia store 代理读取时已被「解包为当前值」，
  // 直接 `projects: projects.projects` 只是拿到当时的数组快照，
  // 之后子 store 整体替换 `.value`（如 reloadProjects 重新赋值数组）门面不会跟着变，
  // 导致 app.projects 恒为空、app.currentProject 恒为 undefined（项目管理 0 条 / 工作台「暂无项目」）。
  // 统一用 computed 包一层：对外 API 不变，且保持响应式。
  return {
    settings: computed(() => settings.settings),
    projects: computed(() => projects.projects),
    ready: computed(() => ui.ready),
    sidebarOpen: computed(() => ui.sidebarOpen),
    searchOpen: computed(() => ui.searchOpen),
    currentProject: computed(() => projects.currentProject),
    init,
    reloadProjects: projects.reloadProjects,
    persist: settings.persist,
    setCurrentProject: settings.setCurrentProject,
    setTheme: settings.setTheme,
    setRole: settings.setRole,
    setOperatorName: settings.setOperatorName,
    toggleSidebar: settings.toggleSidebar,
    toggleMobileSidebar: ui.toggleMobileSidebar,
    openSearch: ui.openSearch,
  }
})
