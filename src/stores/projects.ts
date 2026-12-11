import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { projectService } from '@/services/projectService'
import { useSettingsStore } from './settings'
import type { Project } from '@/models'

/** 项目领域：项目列表 + 当前项目派生 */
export const useProjectsStore = defineStore('projects', () => {
  const projects = ref<Project[]>([])
  const settings = useSettingsStore()

  const currentProject = computed<Project | undefined>(
    () => projects.value.find((p) => p.id === settings.settings.currentProjectId) ?? projects.value[0],
  )

  async function reloadProjects() {
    projects.value = await projectService.list()
    if (!projects.value.some((p) => p.id === settings.settings.currentProjectId)) {
      settings.settings.currentProjectId = projects.value[0]?.id ?? ''
      await settings.persist()
    }
  }

  return { projects, currentProject, reloadProjects }
})
