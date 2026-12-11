import { describe, it, expect, beforeEach } from 'vitest'
import { delayService } from './delayService'
import { projectService } from './projectService'
import { db } from '@/database'
import type { Project, ProjectDelay } from '@/models'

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

function makeDelay(projectId: string, over: Partial<ProjectDelay> = {}): Parameters<typeof delayService.create>[0] {
  return {
    projectId,
    planEndDate: '2026-03-01',
    expectEndDate: '2026-03-15',
    days: 14,
    reason: 'client',
    responsible: 'client',
    status: 'pending',
    attachmentIds: [],
    ...over,
  } as Parameters<typeof delayService.create>[0]
}

describe('delayService 审批回写（P1-2 回归）', () => {
  beforeEach(async () => {
    await db.projects.clear()
    await db.delays.clear()
  })

  it('approve 后项目 endDate 顺延至 expectEndDate', async () => {
    const p = await projectService.create(makeProject({ endDate: '2026-03-01' }))
    const d = await delayService.create(makeDelay(p.id))
    await delayService.approve(d.id, '经理')
    const after = await db.projects.get(p.id)
    expect(after?.endDate).toBe('2026-03-15')
    const d2 = await delayService.get(d.id)
    expect(d2?.status).toBe('approved')
    expect(d2?.approver).toBe('经理')
  })

  it('reject 不回写 endDate', async () => {
    const p = await projectService.create(makeProject({ endDate: '2026-03-01' }))
    const d = await delayService.create(makeDelay(p.id))
    await delayService.reject(d.id, '经理')
    const after = await db.projects.get(p.id)
    expect(after?.endDate).toBe('2026-03-01')
  })

  it('summary 统计待审批与顺延天数', async () => {
    const p = await projectService.create(makeProject())
    await delayService.create(makeDelay(p.id, { status: 'approved' }))
    await delayService.create(
      makeDelay(p.id, { status: 'pending', expectEndDate: '2026-04-01', days: 31 }),
    )
    const s = await delayService.summary(p.id)
    expect(s.count).toBe(2)
    expect(s.pending).toBe(1)
    expect(s.approvedDays).toBe(14)
  })
})
