import { createRemoteDataSource } from './remote'
import { tableResource } from './table-map'
import type { BaseEntity } from '@/models'

type Row = BaseEntity & Record<string, unknown>
type Predicate<T> = (row: T) => boolean

class RemoteQuery<T extends Row> {
  constructor(private readonly table: RemoteTable<T>, private readonly field: string, private readonly filters: Record<string, unknown>, private readonly predicate: Predicate<T>) {}
  equals(value: unknown) { return new RemoteQuery(this.table, this.field, { ...this.filters, [this.field]: value }, (row) => this.predicate(row) && row[this.field] === value) }
  anyOf(values: unknown[]) { return new RemoteQuery(this.table, this.field, { ...this.filters, [`${this.field}.in`]: values.join(',') }, (row) => this.predicate(row) && values.includes(row[this.field])) }
  toArray() { return this.table.toArray(this.predicate, this.filters) }
  async first() { return (await this.toArray())[0] }
}

export class RemoteTable<T extends Row> {
  private readonly source
  constructor(readonly name: string, prefix: string) {
    this.source = createRemoteDataSource<T>(tableResource(name), prefix)
  }
  where(field: string) { return new RemoteQuery(this, field, {}, () => true) }
  filter(predicate: Predicate<T>) { return new RemoteQuery(this, '', {}, predicate) }
  orderBy(_field: string) { return new RemoteQuery(this, '', {}, () => true) }
  async toArray(predicate?: Predicate<T>, filter?: Record<string, unknown>) {
    const rows: T[] = []
    let cursor: string | undefined
    do {
      const page = await this.source.list({ limit: 1000, cursor, filter })
      rows.push(...page.items)
      cursor = page.nextCursor
    } while (cursor)
    return predicate ? rows.filter(predicate) : rows
  }
  get(id: string) { return this.source.get(id) }
  async put(row: T) {
    const existing = await this.source.get(String(row.id))
    return existing ? this.source.update(String(row.id), row) : this.source.create(row)
  }
  bulkAdd(rows: T[]) { return this.source.bulkCreate(rows) }
  add(row: T) { return this.source.create(row) }
  update(id: string, patch: Partial<T>) { return this.source.update(id, patch) }
  delete(id: string) { return this.source.remove(id) }
  async bulkPut(rows: T[]) {
    const BATCH = 500
    const saved: T[] = []
    for (let index = 0; index < rows.length; index += BATCH) {
      saved.push(...await this.source.bulkCreate(rows.slice(index, index + BATCH) as never[]))
    }
    return saved
  }
  bulkDelete(ids: string[]) { return this.source.bulkRemove(ids) }
  clear() { return this.source.clear() }
  count() { return this.source.count() }
  async toCollection() { return { primaryKeys: async () => (await this.toArray()).map((row) => row.id) } }
}

/**
 * 远程适配器登记的表名清单。
 * 加一张新表时这里必须一起加：漏了会让对应 service 在模块初始化时拿到 undefined 表句柄，
 * 表现是整页白屏（历史上 materialBarcodes 就踩过一次），因此单测会和 TABLE_NAMES 逐一比对。
 */
export const REMOTE_TABLE_NAMES = ['projects','employees','tasks','reports','materials','stockTx','stockDocs','devices','tools','toolLoans','contacts','issues','changes','docs','photos','blobs','acceptances','tickets','costs','settlements','settings','bomItems','workQty','progressLogs','customers','contracts','payments','orders','orderItems','workRecords','risks','auditLogs','templates','surveys','points','delays','checkins','subcontractors','laborEntries','supplierPayments','materialBarcodes','quotes','quoteItems','rateItems','quoteTemplates','opsIpRecords','opsCredentials','opsNotes','opsDrawings','opsDrawingPaths','opsDrawingSymbols'] as const

export function createRemoteDatabase() {
  const table = (name: string) => new RemoteTable(name, name.slice(0, 3))
  const names = REMOTE_TABLE_NAMES
  // Dexie 的签名是 transaction(mode, ...tables, fn)：表数量不定，最后一个参数才是回调。
  // 早期写成 (mode, tables, fn) 定参，导致 fn 拿到的是表句柄，调用时抛「fn is not a function」，
  // 线上表现为模板建项目 / 盘点单 / 勘察转任务等所有走事务的写操作静默失败。
  const db = {
    name: 'server',
    transaction: async (...args: unknown[]) => {
      const scope = args[args.length - 1]
      if (typeof scope !== 'function') throw new Error('transaction: 最后一个参数必须是回调函数')
      return (scope as () => Promise<unknown>)()
    },
    table,
  } as Record<string, unknown>
  for (const name of names) db[name] = table(name)
  return db as any
}
