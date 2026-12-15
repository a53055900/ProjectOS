import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/database'
import type { Project } from '@/models'
import { projectService } from './projectService'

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

describe('projectService active project boundary', () => {
  beforeEach(async () => {
    await db.projects.clear()
  })

  it('does not return archived projects from status queries', async () => {
    const active = await projectService.create(makeProject())
    const archived = await projectService.create(makeProject({ name: '已归档项目' }))
    await projectService.removeProject(archived.id)

    const projects = await projectService.byStatus('building')

    expect(projects.map((project) => project.id)).toEqual([active.id])
  })
})
