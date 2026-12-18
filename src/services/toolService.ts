import dayjs from 'dayjs'
import { db } from '@/database'
import { createRepository } from './base'
import { TODAY } from '@/utils'
import type { Tool, ToolLoan } from '@/models'
import { cmpText } from '@/utils/sort'

const toolRepo = createRepository<Tool>(db.tools, 'tol')
const loanRepo = createRepository<ToolLoan>(db.toolLoans, 'lon')

export const toolService = {
  ...toolRepo,

  async loans(toolId?: string): Promise<ToolLoan[]> {
    const all = await db.toolLoans.toArray()
    const list = toolId ? all.filter((l) => l.toolId === toolId) : all
    return list.sort((a, b) => cmpText(b.borrowAt, a.borrowAt))
  },

  /** 超期未归还 */
  async overdue(): Promise<ToolLoan[]> {
    const all = await db.toolLoans.toArray()
    return all.filter((l) => !l.actualReturnAt && dayjs(l.expectReturnAt).isBefore(dayjs().startOf('day')))
  },

  async activeLoans(): Promise<ToolLoan[]> {
    const all = await db.toolLoans.toArray()
    return all.filter((l) => !l.actualReturnAt)
  },

  /** 借出工具 */
  async borrow(input: Omit<ToolLoan, 'id' | 'createdAt' | 'updatedAt' | 'status'>): Promise<ToolLoan> {
    const loan = await loanRepo.create({ ...input, status: 'borrowed' })
    await toolRepo.update(input.toolId, { status: 'borrowed' } as Partial<Tool>)
    return loan
  },

  /** 归还工具 */
  async returnTool(loanId: string): Promise<void> {
    const loan = await loanRepo.get(loanId)
    if (!loan) return
    await loanRepo.update(loanId, { actualReturnAt: TODAY(), status: 'returned' } as Partial<ToolLoan>)
    const others = (await db.toolLoans.toArray()).filter(
      (l) => l.toolId === loan.toolId && !l.actualReturnAt && l.id !== loanId,
    )
    if (!others.length) await toolRepo.update(loan.toolId, { status: 'available' } as Partial<Tool>)
  },

  /** 刷新超期状态（打开应用时调用一次） */
  async refreshOverdue(): Promise<void> {
    const all = await db.toolLoans.toArray()
    const today = dayjs().startOf('day')
    for (const l of all) {
      if (!l.actualReturnAt && dayjs(l.expectReturnAt).isBefore(today) && l.status !== 'overdue') {
        await loanRepo.update(l.id, { status: 'overdue' } as Partial<ToolLoan>)
      }
    }
  },

  async stats() {
    const [tools, loans] = await Promise.all([toolRepo.list(), db.toolLoans.toArray()])
    return {
      total: tools.length,
      borrowed: tools.filter((t) => t.status === 'borrowed').length,
      value: tools.reduce((a, t) => a + (Number(t.price) || 0), 0),
      loanCount: loans.length,
      active: loans.filter((l) => !l.actualReturnAt).length,
    }
  },
}
