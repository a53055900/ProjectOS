/**
 * Dexie 兼容桥（架构设计 4.6）
 *
 * 需求 DATA-08 与架构设计 4.6 要求「聚合必须复用 metrics/ 下的纯计算逻辑，
 * 而不是���服务端重写一遍」，并且明确后端以路径别名引用前端的
 * `src/metrics/`、`src/utils/`、`src/constants/`。
 *
 * 实测：`src/utils/index.ts` 与 `src/constants/` 确实是纯模块（只依赖 dayjs），
 * 可以直接被服务端 tsx 编译执行；但 `src/metrics/` 下多数模块通过
 * `import { db } from '@/database'` 直接读 IndexedDB。
 *
 * 核对后确认它们对 Dexie 的依赖面极窄，仅三类调用：
 *   db.<table>.toArray()
 *   db.<table>.get(id)
 *   db.<table>.where(field).equals(value).toArray()
 *
 * 因此这里用 SQLite 实现一个只覆盖上述三类的最小 shim，并在 tsconfig 中把
 * `@/database` 指向本文件——前端 metrics 源码一行不改，即可原样跑在服务端，
 * 满足「前后端同一份 metrics 代码、口径不会分叉」的硬要求。
 */
import { TABLE_BY_NAME } from '../db/registry.js'
import { rowToEntity, defOf, type Entity } from '../db/serialize.js'
import type Database from 'better-sqlite3'
import { AsyncLocalStorage } from 'node:async_hooks'

const databaseContext = new AsyncLocalStorage<Database.Database>()
export function runWithDatabase<T>(database: Database.Database, fn: () => T): T {
  return databaseContext.run(database, fn)
}
function currentDatabase(): Database.Database {
  const database = databaseContext.getStore()
  if (!database) throw new Error('[bridge] workspace database context is required')
  return database
}

function quote(name: string): string {
  return `"${name.replace(/"/g, '""')}"`
}

function all(database: Database.Database, def: NonNullable<ReturnType<typeof defOf>>): Entity[] {
  const rows = database.prepare(`SELECT * FROM ${quote(def.name)} WHERE "deletedAt" IS NULL`).all() as Record<string, unknown>[]
  return rows.map((r) => rowToEntity(def, r))
}

function byId(database: Database.Database, def: NonNullable<ReturnType<typeof defOf>>, id: string): Entity | undefined {
  const row = database.prepare(`SELECT * FROM ${quote(def.name)} WHERE id = ? AND "deletedAt" IS NULL`).get(id) as
    | Record<string, unknown>
    | undefined
  return row ? rowToEntity(def, row) : undefined
}

function equalTo(database: Database.Database, def: NonNullable<ReturnType<typeof defOf>>, field: string, value: unknown): Entity[] {
  const rows = database
    .prepare(`SELECT * FROM ${quote(def.name)} WHERE ${quote(field)} = ? AND "deletedAt" IS NULL`)
    .all(String(value)) as Record<string, unknown>[]
  return rows.map((r) => rowToEntity(def, r))
}

/** 单表只读视图，方法签名刻意与 Dexie 对齐 */
function tableView(name: string) {
  const def = defOf(name) ?? TABLE_BY_NAME.get(name)
  if (!def) throw new Error(`[bridge] 未注册的表：${name}`)
  return {
    /** 前端 runtime 用 `table.name` 反查资源名，bridge 必须暴露同名属性（r207） */
    name,
    toArray: async () => all(currentDatabase(), def),
    get: async (id: string) => byId(currentDatabase(), def, id),
    count: async () => all(currentDatabase(), def).length,
    /**
     * Dexie 的 `where(f).equals(v)` 返回 Collection，调用方还会接 `.toArray()`；
     * 也有的地方直接 `await db.t.where(f).equals(v)`。所以这里返回一个
     * 「既是 thenable 又带 toArray」的对象，两种写法都能跑（r207 修复）。
     */
    where: (field: string) => ({
      equals: (v: unknown) => {
        const promise = equalTo(currentDatabase(), def, field, v)
        return Object.assign(promise, { toArray: () => promise })
      },
    }),
    /** 写路径：automation 引擎的自动成本入账会用到，服务端同样落到 SQLite */
    put: async (entity: Entity) => {
      const { entityToRow } = await import('../db/serialize.js')
      const database = currentDatabase()
      const row = entityToRow(def, entity)
      const cols = Object.keys(row)
      database.prepare(
        `INSERT INTO ${quote(def.name)} (${cols.map(quote).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})
         ON CONFLICT(id) DO UPDATE SET ${cols.filter((c) => c !== 'id').map((c) => `${quote(c)} = excluded.${quote(c)}`).join(', ')}`,
      ).run(...cols.map((c) => (row as Record<string, unknown>)[c]))
      return String(entity.id)
    },
    delete: async (id: string) => {
      currentDatabase().prepare(`UPDATE ${quote(def.name)} SET "deletedAt" = ? WHERE id = ?`).run(new Date().toISOString(), id)
    },
    filter: (fn: (e: Entity) => boolean) => ({ toArray: async () => all(currentDatabase(), def).filter(fn) }),
  }
}

/**
 * 以 Proxy 暴露 33 张表，属性名即 store 名；这样 metrics 里 `db.projects` 这种
 * 静态属性访问能原样工作，新增表无需改动本文件。
 */
/**
 * 标记「当前进程是服务端 bridge 环境」。
 * 前端 runtime 据此把数据源切成 local（SQLite 直读），
 * 否则服务端会走 remote 分支，对着自己发 HTTP（r207）。
 */
;(globalThis as unknown as { __PROJECTOS_BRIDGE__?: boolean }).__PROJECTOS_BRIDGE__ = true

export const db = new Proxy({} as Record<string, ReturnType<typeof tableView>>, {
  get(_t, prop: string) {
    if (prop === 'table') return tableView
    if (typeof prop !== 'string') return undefined
    if (!defOf(prop)) throw new Error(`[bridge] 未注册的表：${prop}`)
    return tableView(prop)
  },
  has(_t, prop: string) {
    return typeof prop === 'string' && !!defOf(prop)
  },
})

/** 架构设计中 TABLE_NAMES 的服务端对应物（迁移进度上报用） */
export const TABLE_NAMES = [...TABLE_BY_NAME.keys()]
