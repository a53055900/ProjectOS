/**
 * 迁移链路缺陷 A（P0）回归测试：
 * 服务端 buildPlan() 返回 plan[].tables[] 元素为对象 {resource, table, local}，
 * 前端执行器曾把元素当表名字符串用导致 TypeError、一个 batch 都发不出。
 * 修复后应按 .table 取表名并正常分批上传（同时兼容字符串形态）。
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { MigrationReport } from './migrationService'

// node 环境无 localStorage，提供最小实现（jobId 持久化用）
const store = new Map<string, string>()
;(globalThis as unknown as Record<string, unknown>).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
}

type FetchCall = { url: string; init: RequestInit }
let calls: FetchCall[] = []

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
  calls.push({ url, init })
  if (url.includes('/migration/prepare')) {
    return jsonResponse(
      {
        jobId: 'test-job',
        // 与服务端 buildPlan 一致：元素是 {resource, table, local} 对象
        plan: [
          { tier: 'T0', tables: ['settings'] }, // 兼容字符串形态
          {
            tier: 'T1',
            tables: [
              { resource: 'projects', table: 'projects', local: 3 },
              { resource: 'employees', table: 'employees', local: 2 },
            ],
          },
        ],
      },
      201,
    )
  }
  if (url.includes('/migration/batch')) return jsonResponse({ ok: true }, 201)
  if (url.includes('/migration/verify')) {
    // 真实服务端把 verify 响应包在 { data: ... } 里（prepare/batch 均平铺），
    // 回归缺陷：前端必须解包，否则 rep.passed 恒为 undefined
    const rep: MigrationReport = {
      passed: true,
      checks: [],
      localCounts: {},
      serverCounts: {},
    }
    return jsonResponse({ data: rep })
  }
  return jsonResponse({ items: [], total: 0 })
}))

import { runMigration } from './migrationService'
import { table } from '@/database/db'

describe('迁移执行器 · plan 表项为对象（缺陷 A 回归）', () => {
  beforeEach(async () => {
    calls = []
    store.clear()
    // 预置 jobId，使 batchId 断言可预测（runMigration 使用本地生成的 jobId）
    store.set('projectos.migration.jobId', 'test-job')
    await Promise.all(
      (['projects', 'employees', 'tasks'] as const).map((t) => table(t).clear()),
    )
    await table('projects').bulkAdd([
      { id: 'p1', name: '项目一' },
      { id: 'p2', name: '项目二' },
      { id: 'p3', name: '项目三' },
    ] as never)
    await table('employees').bulkAdd([
      { id: 'e1', name: '张三' },
      { id: 'e2', name: '李四' },
    ] as never)
  })

  it('对象形态表项按 .table 取表名，分批上传全部发出', async () => {
    const events: string[] = []
    const rep = await runMigration((p) => events.push(p.phase))

    // 全流程走完，没有在第一步抛 TypeError
    expect(events[events.length - 1]).toBe('done')
    expect(rep.passed).toBe(true)

    const batches = calls
      .filter((c) => c.url.includes('/migration/batch'))
      .map((c) => JSON.parse(String(c.init.body)))
    expect(batches.length).toBe(2)

    const proj = batches.find((b) => b.table === 'projects')
    expect(proj, 'projects 批次应按对象表项的 table 字段发出').toBeTruthy()
    expect(proj.batchId).toBe('test-job:projects:0')
    expect(proj.records.map((r: { id: string }) => r.id).sort()).toEqual(['p1', 'p2', 'p3'])

    const emp = batches.find((b) => b.table === 'employees')
    expect(emp, 'employees 批次应发出').toBeTruthy()
    expect(emp.batchId).toBe('test-job:employees:0')
    expect(emp.records.length).toBe(2)

    // 字符串形态表项（settings）也能被读取，空表不产生批次、不报错
    expect(batches.some((b) => b.table === 'settings')).toBe(false)
  })

  it('verify 被调用且 jobId 在通过后清除', async () => {
    await runMigration(() => {})
    expect(calls.some((c) => c.url.includes('/migration/verify'))).toBe(true)
    expect(store.get('projectos.migration.jobId')).toBeUndefined()
  })
})
