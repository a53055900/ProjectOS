import { onMounted, ref, type Ref } from 'vue'
import { db } from '@/database'
import type { Employee, Project } from '@/models'

/**
 * 全局字典：员工 / 项目的 id → 名称映射。
 * 页面组件通过它取展示名，避免在每个页面重复加载基础数据。
 */
const employees: Ref<Employee[]> = ref([])
const projects: Ref<Project[]> = ref([])
let loaded = false

export function useLookups() {
  async function load(force = false) {
    if (loaded && !force) return
    const [e, p] = await Promise.all([db.employees.toArray(), db.projects.toArray()])
    employees.value = e
    projects.value = p
    loaded = true
  }

  function refreshEmployees() {
    return load(true)
  }

  onMounted(() => void load())

  function empName(id?: string): string {
    if (!id) return '—'
    return employees.value.find((e) => e.id === id)?.name ?? '—'
  }
  function empOf(id?: string): Employee | undefined {
    return employees.value.find((e) => e.id === id)
  }
  function projName(id?: string): string {
    if (!id) return '—'
    return projects.value.find((p) => p.id === id)?.name ?? '—'
  }
  function projOf(id?: string): Project | undefined {
    return projects.value.find((p) => p.id === id)
  }

  const empOptions = () => employees.value.map((e) => ({ value: e.id, label: e.name }))
  const projOptions = () => projects.value.map((p) => ({ value: p.id, label: p.name }))

  return { employees, projects, load, refreshEmployees, empName, empOf, projName, projOf, empOptions, projOptions }
}
