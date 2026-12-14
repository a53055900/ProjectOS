import { db } from '@/database'
import { createRepository } from './base'
import type { CheckIn } from '@/models'
import { cmpText } from '@/utils/sort'

const repo = createRepository<CheckIn>(db.checkins, 'chk')

function todayStr(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export const checkInService = {
  ...repo,

  /** 某人某天的记录（按时间正序，便于取首末次） */
  async ofDay(employeeId: string, date = todayStr()): Promise<CheckIn[]> {
    const list = await db.checkins.where('employeeId').equals(employeeId).toArray()
    return list.filter((r) => r.date === date).sort((a, b) => cmpText(a.at, b.at))
  },

  /** 某人最近的记录 */
  async ofEmployee(employeeId: string, limit = 60): Promise<CheckIn[]> {
    const list = await db.checkins.where('employeeId').equals(employeeId).toArray()
    return list.sort((a, b) => cmpText(b.at, a.at)).slice(0, limit)
  },

  /** 全部记录（管理视角），按日期倒序 */
  async ofDate(date: string): Promise<CheckIn[]> {
    const list = await db.checkins.where('date').equals(date).toArray()
    return list.sort((a, b) => cmpText(a.at, b.at))
  },

  /** 最近若干天的记录 */
  async recent(dateFrom: string): Promise<CheckIn[]> {
    const all = await db.checkins.toArray()
    return all.filter((r) => r.date >= dateFrom).sort((a, b) => cmpText(b.at, a.at))
  },

  /** 今天是否已上班/下班 */
  async todayState(employeeId: string) {
    const list = await this.ofDay(employeeId)
    const first = list.find((r) => r.kind === 'in') ?? null
    const last = [...list].reverse().find((r) => r.kind === 'out') ?? null
    const lastAny = list[list.length - 1] ?? null
    return {
      list,
      checkIn: first,
      checkOut: last,
      /** 下一次该点的卡 */
      next: !first ? ('in' as const) : !last ? ('out' as const) : ('out' as const),
      done: Boolean(first && last),
      lastAt: lastAny?.at ?? null,
    }
  },

  async create(payload: Omit<CheckIn, 'id' | 'createdAt' | 'updatedAt'>): Promise<CheckIn> {
    return repo.create(payload as never)
  },
}

export { todayStr as checkinToday }
