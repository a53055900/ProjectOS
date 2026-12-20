import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

/* 测试跑在 node 环境，没有 sessionStorage；这里给一个内存实现，
   让 settings 里「窗口级选择」那条真实路径（含 key 计算）也被覆盖到。 */
if (typeof (globalThis as { sessionStorage?: unknown }).sessionStorage === 'undefined') {
  const mem = new Map<string, string>()
  ;(globalThis as { sessionStorage?: unknown }).sessionStorage = {
    getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
    setItem: (k: string, v: string) => { mem.set(k, String(v)) },
    removeItem: (k: string) => { mem.delete(k) },
    clear: () => { mem.clear() },
    key: (i: number) => [...mem.keys()][i] ?? null,
    get length() { return mem.size },
  }
}

/**
 * 回归：切换当前项目必须让 currentProject 立刻跟着变。
 *
 * 曾经的线上 bug：currentProject 第一优先读 sessionStorage（非响应式），
 * 只要本窗口选过一次就提前 return，不再依赖 settings.currentProjectId，
 * 于是「第二次及以后」切换项目时 toast 提示成功、工作台详情纹丝不动。
 * 这组用例用「连切两次」把该退化锁死。
 */
vi.mock('@/data/serverSession', () => ({
  getStoredServerSession: () => ({ username: 'tester', workspaceId: null, role: 'owner' }),
}))
vi.mock('@/services/base', () => ({
  createRepository: () => ({ get: async () => undefined, update: async () => undefined, put: async () => undefined }),
}))
vi.mock('@/database', () => ({ db: { settings: {} } }))
vi.mock('@/services/projectService', () => ({
  projectService: {
    list: async () => [
      { id: 'p1', name: '项目一', status: 'building' },
      { id: 'p2', name: '项目二', status: 'building' },
      { id: 'p3', name: '项目三', status: 'building' },
    ],
  },
}))

const { useSettingsStore } = await import('./settings')
const { useProjectsStore } = await import('./projects')

describe('currentProject 随切换实时更新', () => {
  beforeEach(async () => {
    sessionStorage.clear()
    setActivePinia(createPinia())
    await useProjectsStore().reloadProjects()
  })

  it('连切三次都取到新的项目（不是首次求值时的缓存）', async () => {
    const settings = useSettingsStore()
    const projects = useProjectsStore()
    // 先求值一次，模拟用户已经进过工作台（computed 已建立依赖）
    expect(projects.currentProject?.id).toBe('p1')

    await settings.setCurrentProject('p2')
    expect(projects.currentProject?.id).toBe('p2')

    await settings.setCurrentProject('p3')
    expect(projects.currentProject?.id).toBe('p3')

    await settings.setCurrentProject('p1')
    expect(projects.currentProject?.id).toBe('p1')
  })

  it('切到列表里不存在的项目时，回落到可用的真实项目而不是空白', async () => {
    const settings = useSettingsStore()
    const projects = useProjectsStore()
    await settings.setCurrentProject('ghost')
    expect(projects.currentProject?.id).toBe('p1')
  })
})