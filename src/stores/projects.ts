import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { projectService } from '@/services/projectService'
import { useSettingsStore } from './settings'
import { isDemoId } from '@/utils/demoData'
import type { Project } from '@/models'

/** 项目领域：项目列表 + 当前项目派生 */
export const useProjectsStore = defineStore('projects', () => {
  const projects = ref<Project[]>([])
  const settings = useSettingsStore()

  /**
   * 「当前项目」的判定顺序：
   *  1. 本窗口亲手选过的项目（sessionStorage：窗口级状态，多窗口互不干扰）
   *  2. settings 里的当前项目（真实项目）
   *  3. 最近更新的真实项目（跳过 demo- 演示项目）
   *  4. settings 里的当前项目（只剩演示项目时也只能用它）
   *  5. 列表第一条
   *
   * 第 1 条是实打实修 bug 的：启动期的异步设置加载会把用户刚切好的项目顶回旧值
   * （线上现象：新建完项目回工作台，当前项目还是演示项目），
   * 而窗口级选择只由用户动作写入，不会被这类异步流程改动，所以它更可靠。
   *
   * ⚠️ 第 1 条必须读 settings.windowSelection（ref 镜像），不能直接读 sessionStorage：
   * 一旦这里提前 return，就再也不会读 settings.currentProjectId，
   * computed 也就不会随「切换项目」失效 —— 表现就是 toast 说切换成功、页面纹丝不动。
   */
  const currentProject = computed<Project | undefined>(() => {
    const sel = settings.windowSelection
    if (sel) {
      const picked = projects.value.find((p) => p.id === sel)
      if (picked) return picked
    }
    const bySettings = projects.value.find((p) => p.id === settings.settings.currentProjectId)
    if (bySettings && !isDemoId(bySettings.id)) return bySettings
    const firstReal = projects.value.find((p) => !isDemoId(p.id))
    return firstReal ?? bySettings ?? projects.value[0]
  })

  async function reloadProjects() {
    projects.value = await projectService.list()
    if (!projects.value.some((p) => p.id === settings.settings.currentProjectId)) {
      await settings.setCurrentProject(
        (projects.value.find((p) => !isDemoId(p.id)) ?? projects.value[0])?.id ?? '',
      )
    }
  }

  return { projects, currentProject, reloadProjects }
})