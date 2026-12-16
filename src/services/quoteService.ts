import { db } from '@/database'
import { createRepository } from './base'
import { makeCode, n2, TODAY } from '@/utils'
import { cmpText } from '@/utils/sort'
import type { Quote, QuoteItem, QuoteStatus, RateItem } from '@/models'

const quoteRepo = createRepository<Quote>(db.quotes, 'qtt')
const itemRepo = createRepository<QuoteItem>(db.quoteItems, 'qti')
const rateRepo = createRepository<RateItem>(db.rateItems, 'rte')

/* ------------------------------ 金额计算 ------------------------------ */

export interface LineCalc {
  /** 行小计 =（报价单价 + 安装费/件）× 数量 */
  subtotal: number
  /** 折后小计 = 行小计 × 折扣率 */
  afterDiscount: number
  /** 行税额 = 折后小计 × 行税率 */
  tax: number
  /** 行合计 = 折后小计 + 行税额 */
  total: number
  /** 行成本 = 成本单价 × 数量 */
  cost: number
}

export function calcLine(it: Pick<QuoteItem, 'qty' | 'price' | 'installFee' | 'discount' | 'taxRate' | 'cost'>, taxFree = false): LineCalc {
  const qty = it.qty || 0
  const subtotal = n2(((it.price || 0) + (it.installFee || 0)) * qty)
  const afterDiscount = n2(subtotal * (it.discount ?? 1))
  const tax = taxFree ? 0 : n2(afterDiscount * (it.taxRate || 0))
  return { subtotal, afterDiscount, tax, total: n2(afterDiscount + tax), cost: n2((it.cost || 0) * qty) }
}

export interface QuoteTotals {
  /** 设备合计（Σ行小计） */
  deviceTotal: number
  /** 折后合计（Σ折后小计） */
  afterDiscount: number
  /** 折扣金额 = 设备合计 − 折后合计 */
  discountAmount: number
  /** 税额合计 */
  taxTotal: number
  /** 报价总额 = 折后合计 + 税额合计 */
  total: number
  /** 成本合计 */
  costTotal: number
  /** 利润 = 报价总额 − 成本合计 */
  profit: number
  /** 利润率 = 利润 ÷ 报价总额（百分比，保留 1 位） */
  profitRate: number
}

export function calcQuote(items: QuoteItem[], taxFree = false): QuoteTotals {
  let deviceTotal = 0
  let afterDiscount = 0
  let taxTotal = 0
  let costTotal = 0
  for (const it of items) {
    const l = calcLine(it, taxFree)
    deviceTotal += l.subtotal
    afterDiscount += l.afterDiscount
    taxTotal += l.tax
    costTotal += l.cost
  }
  const total = n2(afterDiscount + taxTotal)
  const profit = n2(total - costTotal)
  return {
    deviceTotal: n2(deviceTotal),
    afterDiscount: n2(afterDiscount),
    discountAmount: n2(deviceTotal - afterDiscount),
    taxTotal: n2(taxTotal),
    total,
    costTotal: n2(costTotal),
    profit,
    profitRate: total > 0 ? Math.round((profit / total) * 1000) / 10 : 0,
  }
}

/* ------------------------------ 报价单 ------------------------------ */

export const quoteService = {
  ...quoteRepo,

  async nextCode(): Promise<string> {
    const all = await quoteRepo.list()
    return makeCode('BJ', all.length + 1)
  },

  async items(quoteId: string): Promise<QuoteItem[]> {
    const list = await db.quoteItems.where('quoteId').equals(quoteId).toArray()
    return list
  },

  /** 一次性读全部明细，避免列表页 N+1 */
  async allItems(): Promise<QuoteItem[]> {
    return itemRepo.list()
  },

  /** 保存报价头 + 明细（明细整组替换，避免残留已删行） */
  async save(quote: Partial<Quote> & { customerName: string; projectName: string }, items: QuoteItem[]): Promise<Quote> {
    const totals = calcQuote(items, quote.taxFree ?? false)
    const head = { ...quote, totalAmount: totals.total, costAmount: totals.costTotal }
    let id = quote.id
    if (id) {
      await quoteRepo.update(id, head as Partial<Quote>)
    } else {
      const created = await quoteRepo.create(head as unknown as Quote)
      id = created.id
    }
    const old = await db.quoteItems.where('quoteId').equals(id).toArray()
    if (old.length) await itemRepo.bulkRemove(old.map((o) => o.id))
    const rows = items.map((it) => {
      const { id: _i, createdAt: _c, updatedAt: _u, ...rest } = it
      void _i
      void _c
      void _u
      return { ...rest, quoteId: id } as unknown as QuoteItem
    })
    if (rows.length) await itemRepo.bulkCreate(rows)
    return (await quoteRepo.get(id))!
  },

  async remove(id: string): Promise<void> {
    const items = await db.quoteItems.where('quoteId').equals(id).toArray()
    if (items.length) await itemRepo.bulkRemove(items.map((i) => i.id))
    await quoteRepo.remove(id)
  },

  async setStatus(id: string, status: QuoteStatus): Promise<void> {
    await quoteRepo.update(id, { status } as Partial<Quote>)
  },

  /** 复制一份报价（改改就能报给下一个客户） */
  async duplicate(id: string): Promise<Quote> {
    const src = await quoteRepo.get(id)
    if (!src) throw new Error('报价单不存在')
    const items = await this.items(id)
    const { id: _i, createdAt: _c, updatedAt: _u, ...head } = src
    void _i
    void _c
    void _u
    const rows = items.map((it) => {
      const { id: _ii, createdAt: _cc, updatedAt: _uu, quoteId: _qq, ...rest } = it
      void _ii
      void _cc
      void _uu
      void _qq
      return { ...rest, quoteId: '' } as unknown as QuoteItem
    })
    return quoteService.save(
      {
        ...head,
        code: await quoteService.nextCode(),
        date: TODAY(),
        status: 'draft',
        contractId: undefined,
        totalAmount: 0,
        costAmount: 0,
      },
      rows,
    )
  },

  /** 报表口径：按状态统计 */
  async summary(): Promise<{ count: number; amount: number; won: number; wonAmount: number; winRate: number }> {
    const all = await quoteRepo.list()
    const amount = all.reduce((a, q) => a + (q.totalAmount || 0), 0)
    const won = all.filter((q) => q.status === 'accepted')
    const decided = all.filter((q) => q.status === 'accepted' || q.status === 'rejected')
    return {
      count: all.length,
      amount: n2(amount),
      won: won.length,
      wonAmount: n2(won.reduce((a, q) => a + (q.totalAmount || 0), 0)),
      winRate: decided.length ? Math.round((won.length / decided.length) * 1000) / 10 : 0,
    }
  },
}

/* ------------------------------ 计件标准 ------------------------------ */

/** 行业参考标准（来自《弱电综合管理系统 V2.2》内置 25 条，首次使用时落库可改） */
export const SEED_RATES: Array<Pick<RateItem, 'category' | 'name' | 'unit' | 'hours' | 'price'>> = [
  { category: '视频监控', name: '枪型摄像机', unit: '台', hours: 2, price: 120 },
  { category: '视频监控', name: '半球摄像机', unit: '台', hours: 1.5, price: 90 },
  { category: '视频监控', name: '球型摄像机', unit: '台', hours: 2.5, price: 150 },
  { category: '视频监控', name: '立杆安装', unit: '根', hours: 3, price: 200 },
  { category: '综合布线', name: '六类信息点', unit: '点', hours: 0.5, price: 35 },
  { category: '综合布线', name: '光纤信息点', unit: '点', hours: 1.2, price: 85 },
  { category: '综合布线', name: '配线架端接', unit: '口', hours: 0.15, price: 8 },
  { category: '综合布线', name: '桥架安装', unit: '米', hours: 0.12, price: 12 },
  { category: '综合布线', name: '竖井垂直布线', unit: '层', hours: 2, price: 180 },
  { category: '门禁一卡通', name: '单门门禁点', unit: '点', hours: 1.5, price: 80 },
  { category: '门禁一卡通', name: '双门门禁点', unit: '点', hours: 2, price: 120 },
  { category: '门禁一卡通', name: '读卡器安装', unit: '台', hours: 0.8, price: 45 },
  { category: '机房工程', name: '标准机柜安装', unit: '台', hours: 4, price: 300 },
  { category: '机房工程', name: 'PDU安装', unit: '台', hours: 1, price: 60 },
  { category: '机房工程', name: '理线与标识', unit: '柜', hours: 2, price: 150 },
  { category: '会议音视频', name: '会议终端', unit: '台', hours: 2, price: 180 },
  { category: '会议音视频', name: '音响点位', unit: '点', hours: 1.5, price: 100 },
  { category: '公共广播', name: '广播扬声器', unit: '台', hours: 1, price: 65 },
  { category: '楼宇自控', name: 'DDC控制器', unit: '台', hours: 3, price: 220 },
  { category: '楼宇自控', name: '现场传感器', unit: '个', hours: 0.8, price: 50 },
  { category: '消防弱电', name: '烟感探测器', unit: '个', hours: 0.6, price: 35 },
  { category: '消防弱电', name: '手报按钮', unit: '个', hours: 0.5, price: 30 },
  { category: '停车弱电', name: '车牌识别相机', unit: '台', hours: 2.5, price: 280 },
  { category: '系统集成调试', name: '系统联调', unit: '项', hours: 8, price: 0 },
  { category: '系统集成调试', name: '用户培训', unit: '次', hours: 4, price: 0 },
]

export const rateService = {
  ...rateRepo,

  /** 首次进入时把 25 条行业参考标准落库（已有数据不动） */
  async ensureSeed(): Promise<void> {
    const list = await rateRepo.list()
    if (list.length) return
    await rateRepo.bulkCreate(SEED_RATES.map((r) => ({ ...r, builtin: true })))
  },

  async listSorted(): Promise<RateItem[]> {
    const list = await rateRepo.list()
    return list.sort((a, b) => cmpText(a.category, b.category) || cmpText(a.name, b.name))
  },

  /** 按专业分组，报价明细选标准时按组展示 */
  async grouped(): Promise<Array<{ category: string; items: RateItem[] }>> {
    const list = await this.listSorted()
    const map = new Map<string, RateItem[]>()
    for (const r of list) {
      const arr = map.get(r.category) ?? []
      arr.push(r)
      map.set(r.category, arr)
    }
    return [...map.entries()].map(([category, items]) => ({ category, items }))
  },
}