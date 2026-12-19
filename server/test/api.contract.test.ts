/**
 * 接口契约测试（架构设计 4.9 + 交付要求 1）
 *
 * 契约测试的目标：后端加字段而前端类型没跟上、前端删字段而服务端还在返回，
 * 这两类漂移都要在 CI 里被拦住。因此这里对**注册表里的每一张表**自动跑一遍
 * 通用端点模板，而不是手写 N 组用例（N = 注册表张数）。
 */
import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../src/app.js'
import { TABLES, TABLE_BY_NAME } from '../src/db/registry.js'
import { db } from '../src/db/index.js'

let app: FastifyInstance

beforeAll(async () => {
  app = await buildApp()
  await app.ready()
})
afterAll(async () => {
  await app.close()
})

const j = (r: { body: string }) => JSON.parse(r.body) as Record<string, never>

describe('① 表注册表与 schema 同源', () => {
  it('注册表张数自洽，且在 SQLite 中实际建出', () => {
    // 用注册表自身长度做基准：新增业务表（如 stockDocs / stockTx）不该让契约测试变红
    expect(TABLES.length).toBeGreaterThanOrEqual(33)
    const created = (
      db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
    ).map((r) => r.name)
    for (const t of TABLES) expect(created).toContain(t.name)
  })

  it('每张表都有唯一 resource 路径，且为 kebab-case', () => {
    const seen = new Set<string>()
    for (const t of TABLES) {
      expect(seen.has(t.resource)).toBe(false)
      seen.add(t.resource)
      expect(t.resource).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    }
  })

  it('Dexie 多值索引迁移为关联表（架构设计 3.6）', () => {
    for (const t of ['employee_project', 'contact_project']) {
      const cols = db.prepare('SELECT name FROM pragma_table_info(?)').all(t) as { name: string }[]
      expect(cols.map((c) => c.name).sort()).toEqual(['employee_id', 'project_id'].includes('employee_id') && t === 'employee_project' ? ['employee_id', 'project_id'] : ['contact_id', 'project_id'])
    }
  })
})

describe('② 通用端点模板 · 全表逐一验证', () => {
  it('每张表都能 list / create / get / patch / soft-delete / restore', async () => {
    for (const t of TABLES) {
      // 审计日志是只追加的系统表（P0），不参与通用 CRUD 往返，
      // 它的只读约束由下方独立用例覆盖。
      if (t.resource === 'audit-logs') continue
      const id = `T-${t.resource}-1`
      const payload = {
        id,
        createdAt: '2026-01-01T00:00:00+08:00',
        updatedAt: '2026-01-01T00:00:00+08:00',
        ...(t.resource === 'employees' ? { name: '测试员工', code: id } : {}),
        ...(t.resource === 'reports' ? { projectId: 'T-projects-1' } : {}),
      }

      const list = await app.inject({ method: 'GET', url: `/api/v1/${t.resource}?limit=5` })
      expect(list.statusCode, `${t.resource} list`).toBe(200)
      expect(Array.isArray(j(list).items), `${t.resource} list.items`).toBe(true)

      const created = await app.inject({ method: 'POST', url: `/api/v1/${t.resource}`, payload })
      expect(created.statusCode, `${t.resource} create: ${created.body.slice(0, 160)}`).toBe(201)
      expect(j(created).id).toBe(id)

      if (t.resource === 'blobs') {
        // GET /api/v1/blobs/:id 返回的是文件流（4.7），空记录无实体时 404 属预期
        const meta0 = await app.inject({ method: 'GET', url: `/api/v1/blobs/${id}/meta` })
        expect(meta0.statusCode, 'blobs meta 空记录').toBe(200)
        expect(j(meta0).id).toBe(id)
      } else {
        const got = await app.inject({ method: 'GET', url: `/api/v1/${t.resource}/${id}` })
        expect(got.statusCode).toBe(200)
        expect(j(got).id).toBe(id)
      }

      const patched = await app.inject({
        method: 'PATCH',
        url: `/api/v1/${t.resource}/${id}`,
        payload: { updatedAt: '2026-02-02T00:00:00+08:00' },
      })
      expect(patched.statusCode, `${t.resource} patch: ${patched.body.slice(0, 200)}`).toBe(200)

      // blobs 走 4.7 的专属 DELETE（引用计数为零即物理删除），不参与软删除往返
      if (t.resource === 'blobs') {
        const meta = await app.inject({ method: 'GET', url: `/api/v1/blobs/${id}/meta` })
        expect(meta.statusCode, 'blobs meta').toBe(200)
        const removed = await app.inject({ method: 'DELETE', url: `/api/v1/blobs/${id}` })
        expect(removed.statusCode).toBe(200)
        expect(j(removed).physical).toBe(true)
        continue
      }
      const del = await app.inject({ method: 'DELETE', url: `/api/v1/${t.resource}/${id}` })
      expect(del.statusCode).toBe(200)

      // 软删除后默认列表不可见
      const after = await app.inject({ method: 'GET', url: `/api/v1/${t.resource}?limit=1000` })
      const ids = j(after).items.map((i: { id: string }) => i.id)
      expect(ids, `${t.resource} 软删除后应不可见`).not.toContain(id)

      const restored = await app.inject({ method: 'POST', url: `/api/v1/${t.resource}/${id}/restore` })
      expect(restored.statusCode).toBe(200)
      const back = await app.inject({ method: 'GET', url: `/api/v1/${t.resource}?limit=1000` })
      expect(j(back).items.map((i: { id: string }) => i.id)).toContain(id)
    }
  })
})

describe('②-1 审计日志只追加（P0）', () => {
  it('不能通过 API 新增 / 修改 / 删除审计日志', async () => {
    const id = 'T-audit-logs-1'
    const created = await app.inject({ method: 'POST', url: '/api/v1/audit-logs', payload: { id, entity: 'projects', entityId: 'x', action: 'create', at: new Date().toISOString() } })
    expect(created.statusCode, '审计表不允许客户端写入').toBe(405)
    const patched = await app.inject({ method: 'PATCH', url: `/api/v1/audit-logs/${id}`, payload: { action: 'delete' } })
    expect(patched.statusCode, '审计表不允许修改').toBe(405)
    const removed = await app.inject({ method: 'DELETE', url: `/api/v1/audit-logs/${id}` })
    expect(removed.statusCode, '审计表不允许删除').toBe(405)
  })
})

describe('③ 字段无损往返（MIG-04 的服务端半边）', () => {
  it('string / number / bool / array / object / null 全类型往返一致', async () => {
    const now = '2026-03-03T10:00:00+08:00'
    const project = {
      id: 'P-ROUNDTRIP',
      createdAt: now,
      updatedAt: now,
      code: 'PRJ-2026-001',
      name: '弱电改造一期',
      status: 'building',
      progress: 42.5,
      contractAmount: 1234567.89,
      phases: [
        { id: 'ph1', name: '采购', weight: 30, tasks: ['t1', 't2'] },
        { id: 'ph2', name: '安装', weight: 70 },
      ],
      tags: ['弱电', '改造'],
      tags: ['弱电', '改造'],
      optional: null,
    }
    const created = await app.inject({ method: 'POST', url: '/api/v1/projects', payload: project })
    expect(created.statusCode, created.body.slice(0, 200)).toBe(201)

    const got = j(await app.inject({ method: 'GET', url: '/api/v1/projects/P-ROUNDTRIP' }))
    for (const k of Object.keys(project)) {
      if (k === 'optional') continue // null 列回读时省略键，见下条
      expect(got[k], `字段 ${k}`).toEqual(project[k])
    }
    // SQLite NULL 回读为 undefined（键省略），前端按 undefined 处理空值
    expect('optional' in got).toBe(false)
    expect(got.progress).toBeCloseTo(42.5, 6)

    // bool 列：false 不能被当成「空」丢掉（INTEGER 0/1 往返）
    for (const milestone of [true, false]) {
      await app.inject({
        method: 'POST',
        url: '/api/v1/tasks',
        payload: { id: `RT-BOOL-${milestone}`, createdAt: now, updatedAt: now, milestone },
      })
      const t = j(await app.inject({ method: 'GET', url: `/api/v1/tasks/RT-BOOL-${milestone}` }))
      expect(t.milestone, `bool ${milestone}`).toBe(milestone)
    }
  })

  it('多值字段同步写入关联表，可按 projectId 反查', async () => {
    const now = '2026-03-04T10:00:00+08:00'
    await app.inject({
      method: 'POST',
      url: '/api/v1/employees',
      payload: { id: 'E-1', createdAt: now, updatedAt: now, code: 'E001', name: '李四', projectIds: ['P-A', 'P-B'] },
    })
    const row = db.prepare('SELECT employee_id, project_id FROM employee_project WHERE employee_id = ?').all('E-1') as {
      employee_id: string
      project_id: string
    }[]
    expect(row.map((r) => r.project_id).sort()).toEqual(['P-A', 'P-B'])

    // 重复 upsert 不得产生重复关联行
    await app.inject({
      method: 'POST',
      url: '/api/v1/employees',
      payload: { id: 'E-1', createdAt: now, updatedAt: now, code: 'E001', name: '李四', projectIds: ['P-A', 'P-B'] },
    })
    const again = db.prepare('SELECT COUNT(*) AS c FROM employee_project WHERE employee_id = ?').get('E-1') as { c: number }
    expect(Number(again.c)).toBe(2)
  })
})

describe('④ 错误包络与错误码表（架构设计 4.1）', () => {
  it('未知资源 → 404 NOT_FOUND，包络含 code/message/requestId', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/v1/does-not-exist' })
    expect(r.statusCode).toBe(404)
    const e = (j(r) as { error: Record<string, unknown> }).error
    expect(e.code).toBe('NOT_FOUND')
    expect(typeof e.message).toBe('string')
    expect(typeof e.requestId).toBe('string')
  })

  it('不存在的记录 → 404', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/v1/projects/NOPE' })
    expect(r.statusCode).toBe(404)
  })

  it('缺少 id → 400 VALIDATION_FAILED', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/v1/projects', payload: { name: 'x' } })
    expect(r.statusCode).toBe(400)
    expect((j(r) as { error: { code: string } }).error.code).toBe('VALIDATION_FAILED')
  })

  it('非法游标 → 400 BAD_QUERY', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/v1/projects?cursor=!!!not-base64!!!' })
    expect(r.statusCode).toBe(400)
  })

  it('超限批次 → 413 PAYLOAD_TOO_LARGE', async () => {
    const records = Array.from({ length: 2001 }, (_, i) => ({ id: `B-${i}` }))
    const r = await app.inject({ method: 'POST', url: '/api/v1/tasks/batch', payload: { records } })
    expect(r.statusCode).toBe(413)
    expect((j(r) as { error: { code: string } }).error.code).toBe('PAYLOAD_TOO_LARGE')
  })
})

describe('⑤ 游标分页 / 排序 / 过滤白名单', () => {
  beforeAll(async () => {
    // 清掉 ② 的 T- 前缀夹具，保证本组断言只看到自己造的 25 条
    for (const d of TABLE_BY_NAME.keys()) db.prepare(`DELETE FROM "${d}" WHERE id LIKE 'T-%'`).run()
    const base = '2026-04-'
    for (let i = 0; i < 25; i++) {
      await app.inject({
        method: 'POST',
        url: '/api/v1/customers',
        payload: {
          id: `C-${String(i).padStart(2, '0')}`,
          createdAt: `${base}01T00:00:00+08:00`,
          updatedAt: `${base}${String(i + 1).padStart(2, '0')}T00:00:00+08:00`,
          name: `客户${i}`,
          industry: i % 2 === 0 ? 'A' : 'B',
        },
      })
    }
  })

  it('limit + nextCursor 翻页可完整取到全部记录且无重复', async () => {
    const seen: string[] = []
    let cursor: string | undefined
    for (let page = 0; page < 10; page++) {
      const url: string = `/api/v1/customers?limit=7${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
      const body = j(await app.inject({ method: 'GET', url }))
      seen.push(...body.items.map((i: { id: string }) => i.id))
      cursor = body.nextCursor as string | undefined
      if (!cursor) break
    }
    expect(seen.length).toBe(25)
    expect(new Set(seen).size).toBe(25)
  })

  it('count=1 返回 total', async () => {
    const body = j(await app.inject({ method: 'GET', url: '/api/v1/customers?limit=1&count=1' }))
    expect(body.total).toBe(25)
  })

  it('sort 生效且未知排序字段被忽略而非全表注入', async () => {
    const asc = j(await app.inject({ method: 'GET', url: '/api/v1/customers?sort=name&limit=1000' }))
    const names = asc.items.map((i: { name: string }) => i.name)
    expect([...names].sort()).toEqual(names)
    const bad = await app.inject({ method: 'GET', url: '/api/v1/customers?sort=%22%3BDROP%20TABLE%20projects--' })
    expect(bad.statusCode).toBe(200)
  })

  it('等值过滤生效', async () => {
    const body = j(await app.inject({ method: 'GET', url: '/api/v1/customers?industry=A&limit=1000' }))
    expect(body.items.length).toBeGreaterThan(0)
    expect(body.items.every((i: { industry: string }) => i.industry === 'A')).toBe(true)
    // 非白名单字段被忽略而不是拼进 SQL
    const ignored = await app.inject({ method: 'GET', url: '/api/v1/customers?notAField=1&limit=1000' })
    expect(ignored.statusCode).toBe(200)
    expect((j(ignored).items as unknown[]).length).toBe(25)
  })
})

describe('⑥ 乐观锁与幂等键', () => {
  it('If-Match 不匹配 → 409 VERSION_CONFLICT 并附服务端当前版本', async () => {
    await app.inject({ method: 'POST', url: '/api/v1/tickets', payload: { id: 'TK-1', updatedAt: '2026-05-01T00:00:00+08:00', createdAt: '2026-05-01T00:00:00+08:00' } })
    const r = await app.inject({
      method: 'PATCH',
      url: '/api/v1/tickets/TK-1',
      headers: { 'if-match': '"1999-01-01T00:00:00+08:00"' },
      payload: { title: '改了' },
    })
    expect(r.statusCode).toBe(409)
    const e = (j(r) as { error: { code: string; details: { serverUpdatedAt: string } } }).error
    expect(e.code).toBe('VERSION_CONFLICT')
    expect(e.details.serverUpdatedAt).toBe('2026-05-01T00:00:00+08:00')
  })

  it('If-Match 匹配 → 成功写入', async () => {
    const r = await app.inject({
      method: 'PATCH',
      url: '/api/v1/tickets/TK-1',
      headers: { 'if-match': '"2026-05-01T00:00:00+08:00"' },
      payload: { title: '通过' },
    })
    expect(r.statusCode).toBe(200)
  })

  it('If-Match 不匹配时删除同样被拒', async () => {
    const r = await app.inject({
      method: 'DELETE',
      url: '/api/v1/tickets/TK-1',
      headers: { 'if-match': '"2000-01-01T00:00:00+08:00"' },
    })
    expect(r.statusCode).toBe(409)
  })

  it('同一 Idempotency-Key 重复 POST 回放首次响应', async () => {
    const key = 'idem-test-001'
    const payload = { id: 'CONTACTS-IDEM', createdAt: '2026-06-01T00:00:00+08:00', updatedAt: '2026-06-01T00:00:00+08:00' }
    const a = await app.inject({ method: 'POST', url: '/api/v1/contacts', headers: { 'idempotency-key': key }, payload })
    const b = await app.inject({ method: 'POST', url: '/api/v1/contacts', headers: { 'idempotency-key': key }, payload })
    expect(a.statusCode).toBe(201)
    expect(b.statusCode).toBe(201)
    expect(j(b)).toEqual(j(a))
  })

  it('If-None-Match: * 对已存在记录返回 409，不产生重复', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/v1/contacts',
      headers: { 'if-none-match': '*' },
      payload: { id: 'CONTACTS-IDEM', createdAt: '2026-06-01T00:00:00+08:00', updatedAt: '2026-06-01T00:00:00+08:00' },
    })
    expect(r.statusCode).toBe(409)
  })
})

describe('⑦ 批量 upsert：逐条失败不中断整批', () => {
  it('混合合法/非法记录，返回 succeeded + failed + failures 明细', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/v1/tasks/batch',
      payload: {
        records: [
          { id: 'BT-1', createdAt: '2026-07-01T00:00:00+08:00', updatedAt: '2026-07-01T00:00:00+08:00', name: '合法' },
          { name: '缺 id' } as never,
          { id: 'BT-3', createdAt: '2026-07-01T00:00:00+08:00', updatedAt: '2026-07-01T00:00:00+08:00', name: '合法2' },
        ],
      },
    })
    expect(r.statusCode).toBe(200)
    const body = j(r) as unknown as { succeeded: number; failed: number; failures: { index: number }[] }
    expect(body.succeeded).toBe(2)
    expect(body.failed).toBe(1)
    expect(body.failures[0]?.index).toBe(1)
  })

  it('同批重复提交（幂等闸②）不产生重复行', async () => {
    const payload = { records: [{ id: 'BT-IDEM', createdAt: '2026-07-02T00:00:00+08:00', updatedAt: '2026-07-02T00:00:00+08:00' }] }
    await app.inject({ method: 'POST', url: '/api/v1/tasks/batch', headers: { 'idempotency-key': 'batch-idem-1' }, payload })
    await app.inject({ method: 'POST', url: '/api/v1/tasks/batch', headers: { 'idempotency-key': 'batch-idem-1' }, payload })
    const c = db.prepare('SELECT COUNT(*) AS c FROM tasks WHERE id = ?').get('BT-IDEM') as { c: number }
    expect(Number(c.c)).toBe(1)
  })

  it('二次提交不同内容按 upsert 覆盖而非新增', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/v1/tasks/batch',
      payload: { records: [{ id: 'BT-UPSERT', name: 'v1', createdAt: '2026-07-03T00:00:00+08:00', updatedAt: '2026-07-03T00:00:00+08:00' }] },
    })
    await app.inject({
      method: 'POST',
      url: '/api/v1/tasks/batch',
      payload: { records: [{ id: 'BT-UPSERT', name: 'v2', createdAt: '2026-07-03T00:00:00+08:00', updatedAt: '2026-07-04T00:00:00+08:00' }] },
    })
    const c = db.prepare('SELECT COUNT(*) AS c FROM tasks WHERE id = ?').get('BT-UPSERT') as { c: number }
    const row = db.prepare('SELECT name FROM tasks WHERE id = ?').get('BT-UPSERT') as { name: string }
    expect(Number(c.c)).toBe(1)
    expect(row.name).toBe('v2')
  })
})

describe('⑧ 迁移接口：三道幂等闸 + 六项校验', () => {
  const jobId = 'job-contract-test'

  it('prepare 返回服务端存量与分档计划', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/v1/migration/prepare', payload: { jobId, localCounts: { projects: 3, tasks: 5 } } })
    expect(r.statusCode).toBe(201)
    const body = j(r) as unknown as { jobId: string; plan: { tier: string }[] }
    expect(body.jobId).toBe(jobId)
    expect(body.plan.map((p) => p.tier)).toEqual(['T0', 'T1', 'T2', 'T3', 'T4', 'T5'])
  })

  it('batch 写 checkpoint，同 batchId 重复提交回放（幂等闸②③）', async () => {
    const payload = { jobId, batchId: 'b-1', table: 'projects', records: [{ id: 'MIG-P1', name: '迁移项目', createdAt: '2026-08-01T00:00:00+08:00', updatedAt: '2026-08-01T00:00:00+08:00' }] }
    const a = await app.inject({ method: 'POST', url: '/api/v1/migration/batch', payload })
    const b = await app.inject({ method: 'POST', url: '/api/v1/migration/batch', payload })
    expect(a.statusCode).toBe(200)
    expect((j(b) as unknown as { replayed: boolean }).replayed).toBe(true)

    const cp = db.prepare('SELECT COUNT(*) AS c FROM _migration_checkpoint WHERE jobId = ?').get(jobId) as { c: number }
    expect(Number(cp.c)).toBe(1)
  })

  it('status 返回进度、幂等键与失败清单', async () => {
    const r = await app.inject({ method: 'GET', url: `/api/v1/migration/status/${jobId}` })
    expect(r.statusCode).toBe(200)
    const body = j(r) as unknown as { checkpoints: { batchId: string }[]; serverCounts: Record<string, number> }
    expect(body.checkpoints[0]?.batchId).toBe('b-1')
    expect(Object.keys(body.serverCounts).length).toBe(TABLES.length)
  })

  it('verify 执行六项校验并在计数一致时通过', async () => {
    // 传入服务端真实计数，模拟「迁移后本地与服务端一致」的成功场景
    const localCounts: Record<string, number> = {}
    for (const t of TABLES) {
      const c = db.prepare(`SELECT COUNT(*) AS c FROM "${t.name}" WHERE "deletedAt" IS NULL`).get() as { c: number }
      if (Number(c.c) > 0) localCounts[t.resource] = Number(c.c)
    }
    const r = await app.inject({
      method: 'POST',
      url: '/api/v1/migration/verify',
      payload: {
        jobId,
        localCounts,
        sampleIds: { projects: ['MIG-P1'] },
        localSample: { projects: { 'MIG-P1': { id: 'MIG-P1', name: '迁移项目' } } },
      },
    })
    expect(r.statusCode).toBe(200)
    const body = j(r) as unknown as { data: { checks: { id: number; name: string; passed: boolean }[]; passed: boolean } }
    expect(body.data.checks.length).toBe(6)
    expect(body.data.checks.map((c) => c.id)).toEqual([1, 2, 3, 4, 5, 6])
    expect(body.data.passed).toBe(true)
    const saved = db.prepare('SELECT COUNT(*) AS c FROM _migration_report').get() as { c: number }
    expect(Number(saved.c)).toBeGreaterThan(0)
  })

  it('verify 在计数不一致时以 422 返回且报告标记未通过', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/v1/migration/verify',
      payload: { jobId, localCounts: { projects: 99999 } },
    })
    expect(r.statusCode).toBe(422)
    const body = j(r) as unknown as { data: { passed: boolean } }
    expect(body.data.passed).toBe(false)
  })

  it('snapshot 落盘迁移前快照', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/v1/migration/snapshot' })
    expect(r.statusCode).toBe(201)
    const p = (j(r) as unknown as { snapshot: string }).snapshot
    expect(fs.existsSync(p)).toBe(true)
  })
})

describe('⑨ 文件接口：内容寻址 + 去重 + 引用计数', () => {
  const bytes = Buffer.from('hello projectos')
  let blobId = ''

  function multipart(body: Buffer, filename: string, type: string) {
    const boundary = '----projectosTest'
    return {
      payload: Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`),
        body,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    }
  }

  it('上传返回 id/sha256/size', async () => {
    const { payload, headers } = multipart(bytes, 'a.txt', 'text/plain')
    const r = await app.inject({ method: 'POST', url: '/api/v1/blobs/upload', payload, headers })
    expect(r.statusCode, r.body.slice(0, 200)).toBe(201)
    const body = j(r) as unknown as { id: string; sha256: string; size: number; deduplicated: boolean }
    blobId = body.id
    expect(body.size).toBe(bytes.length)
    expect(body.deduplicated).toBe(false)
    expect(body.sha256).toMatch(/^[0-9a-f]{64}$/)
  })

  it('同内容重传被去重，不产生第二条记录', async () => {
    const { payload, headers } = multipart(bytes, 'a-copy.txt', 'text/plain')
    const r = await app.inject({ method: 'POST', url: '/api/v1/blobs/upload', payload, headers })
    expect(r.statusCode).toBe(200)
    const body = j(r) as unknown as { id: string; deduplicated: boolean }
    expect(body.deduplicated).toBe(true)
    expect(body.id).toBe(blobId)
    // 按 sha 计数：② 的通用端点循环也在 blobs 里留了夹具，不能用全表 COUNT
    const meta = j(await app.inject({ method: 'GET', url: `/api/v1/blobs/${blobId}/meta` })) as unknown as { sha256: string }
    const c = db.prepare('SELECT COUNT(*) AS c FROM blobs WHERE sha256 = ?').get(meta.sha256) as { c: number }
    expect(Number(c.c)).toBe(1)
  })

  it('meta 可读，文件流可取回且内容一致', async () => {
    const meta = j(await app.inject({ method: 'GET', url: `/api/v1/blobs/${blobId}/meta` }))
    expect(meta.size).toBe(bytes.length)
    const stream = await app.inject({ method: 'GET', url: `/api/v1/blobs/${blobId}` })
    expect(stream.statusCode).toBe(200)
    expect(stream.rawPayload.toString()).toBe(bytes.toString())
  })

  it('被 photos 引用时删除只置孤儿，不物理删文件', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/v1/photos',
      payload: { id: 'PH-1', fileId: blobId, createdAt: '2026-09-01T00:00:00+08:00', updatedAt: '2026-09-01T00:00:00+08:00' },
    })
    const r = j(await app.inject({ method: 'DELETE', url: `/api/v1/blobs/${blobId}` }))
    expect(r.physical).toBe(false)
    expect(r.refs).toBe(1)
    expect(fs.existsSync(String((db.prepare('SELECT path FROM blobs WHERE id = ?').get(blobId) as { path: string }).path))).toBe(true)
  })
})

describe('⑩ 聚合接口复用前端 metrics（架构设计 4.6）', () => {
  it('dashboard / charts / todos / alerts / evm 均返回 { data, meta }', async () => {
    for (const path of [
      '/api/v1/aggregates/dashboard',
      '/api/v1/aggregates/reports-center',
      '/api/v1/aggregates/charts',
      '/api/v1/aggregates/todos',
      '/api/v1/aggregates/alerts',
      '/api/v1/aggregates/costs/evm',
    ]) {
      const r = await app.inject({ method: 'GET', url: path })
      expect(r.statusCode, `${path}: ${r.body.slice(0, 200)}`).toBe(200)
      const body = j(r) as unknown as { data: unknown; meta: { computedAt: string; sourceVersion: string } }
      expect(body.data, path).toBeDefined()
      expect(typeof body.meta.computedAt).toBe('string')
      expect('sourceVersion' in body.meta).toBe(true)
    }
  })

  it('dashboard 的 projectStats 与前端 metrics 口径一致', async () => {
    const body = j(await app.inject({ method: 'GET', url: '/api/v1/aggregates/dashboard' }))
    const stats = (body.data as { projectStats: { total: number } }).projectStats
    const serverCount = (db.prepare('SELECT COUNT(*) AS c FROM projects WHERE "deletedAt" IS NULL').get() as { c: number }).c
    expect(stats.total).toBe(Number(serverCount))
  })

  it('todos 从 tasks 派生（Dexie 中本无该表）', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/v1/tasks',
      payload: { id: 'TODO-1', name: '未完成任务', status: 'doing', dueDate: '2020-01-01', createdAt: '2026-09-02T00:00:00+08:00', updatedAt: '2026-09-02T00:00:00+08:00' },
    })
    const body = j(await app.inject({ method: 'GET', url: '/api/v1/aggregates/todos' }))
    const items = (body.data as { items: { id: string; overdue: boolean }[] }).items
    const hit = items.find((i) => i.id === 'TODO-1')
    expect(hit).toBeDefined()
    expect(hit?.overdue).toBe(true)
  })
})

describe('⑪ 管理接口', () => {
  it('status 覆盖全表计数并给出全库 max(updatedAt)', async () => {
    const body = j(await app.inject({ method: 'GET', url: '/api/v1/admin/status' }))
    const d = body.data as unknown as { recordCounts: Record<string, number>; maxUpdatedAt: string | null; tableCount: number }
    expect(d.tableCount).toBe(TABLES.length)
    expect(Object.keys(d.recordCounts).length).toBe(TABLES.length)
    expect(d.maxUpdatedAt).toBeTruthy()
  })

  it('backup 生成可读的 SQLite 快照（只回文件名，不泄路径）', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/v1/admin/backup' })
    expect(r.statusCode).toBe(201)
    const file = (j(r) as unknown as { file: string; size: number }).file
    // P2-4 修复：响应只含文件名，不再外泄备份目录绝对路径
    expect(file).not.toContain('/')
    expect(r.body).not.toContain('/tmp/')
    const full = path.join(process.env.PROJECTOS_DATA_DIR ?? '', 'backups', 'legacy', file)
    expect(fs.existsSync(full)).toBe(true)
    expect(fs.statSync(full).size).toBeGreaterThan(0)
  })

  it('health 报告数据库可读与 WAL 模式', async () => {
    const body = j(await app.inject({ method: 'GET', url: '/api/v1/admin/health' }))
    expect(body.status).toBe('ok')
    expect((body.database as { readable: boolean }).readable).toBe(true)
    expect(String((body.database as { journalMode: string }).journalMode).toLowerCase()).toBe('wal')
  })
})

describe('⑫ 注册表与实体字段的一致性护栏', () => {
  it('每张表声明的列都真实存在于 SQLite 表中（防止加列忘改注册表）', () => {
    for (const t of TABLES) {
      const cols = (db.prepare('SELECT name FROM pragma_table_info(?)').all(t.name) as { name: string }[]).map((c) => c.name)
      for (const c of t.cols) expect(cols, `${t.name}.${c.name}`).toContain(c.name)
      expect(cols).toContain('id')
      expect(cols).toContain('deletedAt')
      expect(cols).toContain('createdAt')
      expect(cols).toContain('updatedAt')
    }
  })

  it('索引声明的列都真实存在（防止建索引语句引用不存在的列）', () => {
    for (const t of TABLES) {
      const cols = new Set((db.prepare('SELECT name FROM pragma_table_info(?)').all(t.name) as { name: string }[]).map((c) => c.name))
      for (const idx of t.indexes ?? []) for (const c of idx) expect(cols.has(c), `${t.name} 索引列 ${c}`).toBe(true)
    }
  })

  it('分档 T0–T5 覆盖全部表', () => {
    const byTier = new Map<string, number>()
    for (const t of TABLES) byTier.set(t.tier, (byTier.get(t.tier) ?? 0) + 1)
    expect([...byTier.values()].reduce((a, b) => a + b, 0)).toBe(TABLES.length)
    expect([...byTier.keys()].sort()).toEqual(['T0', 'T1', 'T2', 'T3', 'T4', 'T5'])
  })
})
