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

describe('延期日期校验与作废回退（本轮修复）', () => {
  beforeEach(async () => {
    await db.projects.clear()
    await db.delays.clear()
  })

  it('延期至早于/等于原计划：直接拒绝，不再静默算 0 天', async () => {
    const p = await projectService.create(makeProject({ endDate: '2027-03-16' }))
    await expect(delayService.create(makeDelay(p.id, { planEndDate: '2027-03-16', expectEndDate: '2026-12-30', days: 0 })))
      .rejects.toThrow(/必须晚于/)
    await expect(delayService.create(makeDelay(p.id, { planEndDate: '2027-03-16', expectEndDate: '2027-03-16', days: 0 })))
      .rejects.toThrow(/必须晚于/)
    expect(await db.delays.count()).toBe(0)
  })

  it('天数按自然日差重算，不以传进来的 days 为准', async () => {
    const p = await projectService.create(makeProject({ endDate: '2027-03-16' }))
    const d = await delayService.create(makeDelay(p.id, { planEndDate: '2027-03-16', expectEndDate: '2027-03-30', days: 0 }))
    expect(d.days).toBe(14)
  })

  it('审批只往后延：更早的延期单不会把计划提前，仅留痕', async () => {
    const p = await projectService.create(makeProject({ endDate: '2026-06-01' }))
    // 先合法延到 2026-07-01
    const later = await delayService.create(makeDelay(p.id, { planEndDate: '2026-06-01', expectEndDate: '2026-07-01' }))
    await delayService.approve(later.id, '经理')
    expect((await db.projects.get(p.id))?.endDate).toBe('2026-07-01')
    // 再造一条「早于当前计划」的历史单，直接改成 approved 触发规则
    const early = await delayService.create(makeDelay(p.id, { planEndDate: '2026-05-01', expectEndDate: '2026-06-10' }))
    await delayService.approve(early.id, '经理')
    expect((await db.projects.get(p.id))?.endDate).toBe('2026-07-01')
  })

  it('审批通过后阶段日期跟着平移', async () => {
    const p = await projectService.create(makeProject({ endDate: '2026-06-01' }))
    const before = (await db.projects.get(p.id))!.phases
    const d = await delayService.create(makeDelay(p.id, { planEndDate: '2026-06-01', expectEndDate: '2026-06-21' }))
    await delayService.approve(d.id, '经理')
    const after = (await db.projects.get(p.id))!
    expect(after.endDate).toBe('2026-06-21')
    const lastBefore = [...before].sort((a, b) => (a.end > b.end ? -1 : 1))[0]
    const lastAfter = [...after.phases].sort((a, b) => (a.end > b.end ? -1 : 1))[0]
    expect(lastAfter.end > lastBefore.end).toBe(true)
  })

  it('作废已批准延期：项目日期回退到原计划', async () => {
    const p = await projectService.create(makeProject({ endDate: '2026-06-01' }))
    const d = await delayService.create(makeDelay(p.id, { planEndDate: '2026-06-01', expectEndDate: '2026-06-21' }))
    await delayService.approve(d.id, '经理')
    expect((await db.projects.get(p.id))?.endDate).toBe('2026-06-21')
    await delayService.revoke(d.id, '日期填错')
    expect((await db.projects.get(p.id))?.endDate).toBe('2026-06-01')
    const d2 = await delayService.get(d.id)
    expect(d2?.status).toBe('revoked')
    expect(d2?.revokeNote).toBe('日期填错')
  })
})

describe('作废回退：阶段没跟着顺延过的老数据不被二次带偏', () => {
  beforeEach(async () => {
    await db.projects.clear()
    await db.delays.clear()
  })

  it('阶段结束日与当前项目结束日对不上时，只回退项目日期、不动阶段', async () => {
    const p = await projectService.create(makeProject({ endDate: '2026-06-01' }))
    // 人为制造「历史坏数据」：项目结束日被改早，阶段还停在原计划
    const cur = (await db.projects.get(p.id))!
    await db.projects.put({ ...cur, endDate: '2026-05-01' })
    const d = await delayService.create(makeDelay(p.id, { planEndDate: '2026-05-01', expectEndDate: '2026-05-20' }))
    await delayService.approve(d.id, '经理')
    // 这里阶段跟项目结束日对不上（阶段尾 2026-06-01），作废时不应平移阶段
    const beforePhases = (await db.projects.get(p.id))!.phases.map((x) => `${x.start}~${x.end}`)
    await delayService.revoke(d.id, '回退')
    const after = (await db.projects.get(p.id))!
    expect(after.endDate).toBe('2026-05-01')
    expect(after.phases.map((x) => `${x.start}~${x.end}`)).toEqual(beforePhases)
  })
})
