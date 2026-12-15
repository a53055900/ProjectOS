import { describe, it, expect, beforeEach } from 'vitest'
import { projectService } from './projectService'
import { db } from '@/database'
import type { Project } from '@/models'

function makeProject(over: Partial<Project> = {}): Parameters<typeof projectService.create>[0] {
  return {
    name: '测试项目',
    code: 'PRJ-TEST',
    customer: '某厂区',
    contractor: '鑫海',
    ownerId: 'e1',
    contactIds: [],
    category: 'monitor',
    status: 'building',
    progress: 0,
    startDate: '2026-01-01',
    endDate: '2026-03-01',
    contractAmount: 100_000,
    address: '哈尔滨',
    hourRate: 50,
    ...over,
  } as Parameters<typeof projectService.create>[0]
}

describe('projectService 软删除（P1-3 回归）', () => {
  beforeEach(async () => {
    await db.projects.clear()
  })

  it('create 返回带 id/时间戳的记录并进入活动列表', async () => {
    const p = await projectService.create(makeProject())
    expect(p.id).toBeTruthy()
    expect(p.createdAt).toBeTruthy()
    const list = await projectService.list()
    expect(list.find((x) => x.id === p.id)).toBeTruthy()
  })

  it('removeProject 软删除：活动列表排除、归档列表包含、库内保留 deletedAt', async () => {
    const p = await projectService.create(makeProject())
    await projectService.removeProject(p.id)
    expect(await projectService.list().then((l) => l.find((x) => x.id === p.id))).toBeFalsy()
    expect(await projectService.listArchived().then((l) => l.find((x) => x.id === p.id))).toBeTruthy()
    const stored = await db.projects.get(p.id)
    expect(stored?.deletedAt).toBeTruthy()
  })

  it('restoreProject 恢复后重新进入活动列表', async () => {
    const p = await projectService.create(makeProject())
    await projectService.removeProject(p.id)
    await projectService.restoreProject(p.id)
    expect(await projectService.list().then((l) => l.find((x) => x.id === p.id))).toBeTruthy()
  })

  it('isDelayed：计划结束已过且未完成 → true', async () => {
    const p = await projectService.create(makeProject({ endDate: '2020-01-01', status: 'building' }))
    expect(projectService.isDelayed(p)).toBe(true)
  })

  it('isDelayed：已完成项目 → false', async () => {
    const p = await projectService.create(makeProject({ status: 'completed' }))
    expect(projectService.isDelayed(p)).toBe(false)
  })
})
