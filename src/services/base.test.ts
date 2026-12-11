import { describe, it, expect, beforeEach } from 'vitest'
import Dexie from 'dexie'
import { createRepository } from './base'

const db = new Dexie('base-test')
db.version(1).stores({ items: 'id,createdAt' })
const repo = createRepository<{ id: string; createdAt: string; updatedAt: string; name: string; n?: number }>(
  db.table('items'),
  'it',
)

function item(name: string, n = 0) {
  return { name, n }
}

describe('createRepository CRUD（数据层核心）', () => {
  beforeEach(async () => {
    await repo.clear()
  })

  it('create 写入并返回带 id 与时间戳的记录', async () => {
    const r = await repo.create(item('a'))
    expect(r.id.startsWith('it_')).toBe(true)
    expect(r.createdAt).toBeTruthy()
    const got = await repo.get(r.id)
    expect(got?.name).toBe('a')
  })

  it('update 合并补丁并更新 updatedAt', async () => {
    const r = await repo.create(item('b'))
    const before = r.updatedAt
    await new Promise((res) => setTimeout(res, 2))
    await repo.update(r.id, { name: 'b2' })
    const got = await repo.get(r.id)
    expect(got?.name).toBe('b2')
    expect(got?.updatedAt >= before).toBe(true)
  })

  it('list 返回全部', async () => {
    await repo.clear()
    await repo.bulkCreate([item('c1'), item('c2')])
    expect((await repo.list()).length).toBe(2)
  })

  it('remove 删除单条', async () => {
    const r = await repo.create(item('d'))
    await repo.remove(r.id)
    expect(await repo.get(r.id)).toBeUndefined()
  })

  it('bulkRemove 批量删除', async () => {
    const a = await repo.create(item('e1'))
    const b = await repo.create(item('e2'))
    await repo.bulkRemove([a.id, b.id])
    expect(await repo.list()).toHaveLength(0)
  })

  it('count 计数', async () => {
    await repo.clear()
    await repo.bulkCreate([item('f1'), item('f2'), item('f3')])
    expect(await repo.count()).toBe(3)
  })

  it('clear 清空表', async () => {
    await repo.clear()
    expect(await repo.list()).toHaveLength(0)
  })
})
