import { db } from '@/database'
import { createRepository } from './base'
import { makeCode, n2, TODAY } from '@/utils'
import { cmpText } from '@/utils/sort'
import type { Quote, QuoteItem, QuoteStatus, QuoteTemplate, RateItem } from '@/models'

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
/* ============================== 施工工费模板 ============================== */

const templateRepo = createRepository<QuoteTemplate>(db.quoteTemplates, 'qtp')

/** 分项工费小计 → 取费 → 税金 的整表测算，口径与纸质报价表逐行一致 */
export interface TemplateTotals {
  /** 分项工费小计（按每项 1 个单位测算） */
  lineTotal: number
  /** 各取费项（基数 = 分项工费小计，不累进） */
  feeRows: Array<{ name: string; rate: number; amount: number }>
  feeTotal: number
  /** 不含税合计 = 分项 + 取费 */
  netTotal: number
  tax: number
  /** 含税总计 */
  gross: number
}

export function calcTemplate(t: Pick<QuoteTemplate, 'lines' | 'fees' | 'taxRate'>): TemplateTotals {
  const lineTotal = n2((t.lines ?? []).reduce((s, l) => s + (Number(l.price) || 0), 0))
  const feeRows = (t.fees ?? []).map((f) => ({
    name: f.name,
    rate: Number(f.rate) || 0,
    amount: n2(lineTotal * (Number(f.rate) || 0)),
  }))
  const feeTotal = n2(feeRows.reduce((s, f) => s + f.amount, 0))
  const netTotal = n2(lineTotal + feeTotal)
  const tax = n2(netTotal * (Number(t.taxRate) || 0))
  return { lineTotal, feeRows, feeTotal, netTotal, tax, gross: n2(netTotal + tax) }
}

/** 防爆监控项目施工工费分项报价表（用户 2026-12-22 提供的标准表，原样落库） */
export const SEED_LABOR_TEMPLATE: Omit<QuoteTemplate, 'id' | 'createdAt' | 'updatedAt'> = {
  name: '防爆监控项目施工工费分项报价表',
  kind: 'labor',
  company: '天讯未来科技开发有限公司',
  builtin: true,
  remark: '适用于爆炸性气体／粉尘环境下的视频监控安装施工，单价为综合单价（不含主材）',
  lines: [
    { name: '防爆枪机安装调试', unit: '台', price: 480, content: '支架固定、防爆螺纹紧固、密封、接线、IP 配置、角度调试、防爆检查；不含钢管主材' },
    { name: '防爆球机／防爆云台安装调试', unit: '台', price: 700, content: '含较重设备固定、预置位与巡航设置、转动测试、防爆密封检查' },
    { name: '防爆摄像机拆除（旧点位）', unit: '台', price: 220, content: '安全断电、拆防爆接头、管线分离、管口封堵，危区拆封配合监护' },
    { name: '防爆钢管（镀锌 SC 管）敷设、套丝、连接', unit: '米', price: 38, content: '套丝、锁母、防爆接头、固定、接地、密封；地埋、桥架内、破墙另计' },
    { name: '防爆接线盒／隔离密封盒安装', unit: '个', price: 130, content: '固定、接地、密封填料、防爆间隙检查、标识；隔离密封盒按上限取费' },
    { name: '防爆软管安装', unit: '根', price: 70, content: '两端防爆接头锁紧、密封、防拉扯固定' },
    { name: '立杆基础浇筑＋防爆立杆安装（室外）', unit: '套', price: 1150, content: '基坑开挖、支模、浇筑、养护、接地、立杆校正固定；破路、硬化面另计' },
    { name: '高空作业附加费（≥3m）', unit: '点', price: 350, content: '脚手架／登高车配合、高处防护与监护；登高车台班另计，5m 以上及塔器位置上浮' },
    { name: '受限空间／高危一区作业附加费', unit: '点', price: 500, content: '气体检测、专人监护、作业票、轮换施工；与安装费叠加计取' },
    { name: '网线／电源线穿防爆管、理线标识', unit: '米', price: 15, content: '穿线、理线、线号标识、绑扎' },
    { name: '光缆敷设、熔接及测试', unit: '芯', price: 45, content: '熔接、盘纤、测试、标识；防爆箱内熔接另计' },
    { name: '防爆汇聚箱／防爆交换机箱安装', unit: '台', price: 500, content: '箱体固定、接地、内部布线理线、密封检查' },
    { name: '机房 NVR、监视器上架及接入配置', unit: '台', price: 350, content: '上架、接线、IP 接入、录像策略与存储配置' },
    { name: '系统联调、平台接入、批量点位调试', unit: '项', price: 4500, content: '全点位通联、录像回放、报警联动、平台对接；点位增加按路数另议' },
    { name: '防爆专项验收配合及资料整理', unit: '项', price: 3000, content: '配合安监／甲方防爆验收、施工记录、接地测试、防爆间隙检查资料' },
    { name: '质保期内上门维保（单独计取）', unit: '点位·年', price: 120, content: '定期巡检、紧固防爆接头、排查进水、录像检查；不含配件更换' },
  ],
  fees: [
    { name: '安全文明施工及措施费', rate: 0.05 },
    { name: '现场管理费', rate: 0.03 },
    { name: '企业管理费', rate: 0.05 },
    { name: '利润', rate: 0.07 },
  ],
  taxRate: 0.09,
  terms: [
    '本报价为施工工费（含人工、辅材、机具、防护措施），不含防爆设备主材、钢管主材及电缆光缆材料费，主材由甲方提供或另行计列。',
    '综合单价包含施工准备、安装调试、自检整改、现场清理与竣工资料配合；不含设计变更、超出 50m 的二次搬运及甲方原因返工。',
    '高空作业（≥3m）、受限空间、高危一区、夜间施工、冬季施工（11 月至次年 3 月）按对应单价上浮 20%–40%，以现场条件确认单为准。',
    '工程量按竣工实测并经甲方确认的数量结算，本表数量为预估，结算以实际完成量为准。',
    '甲方需提供施工用水电、材料堆放场地、垂直运输条件、动火与受限空间作业许可及必要的停产交出条件。',
    '施工与验收执行 GB 3836《爆炸性环境》、GB 50058《爆炸危险环境电力装置设计规范》及甲方安全管理规定；防爆密封、接地电阻、防爆间隙逐点检查记录。',
    '质保期 12 个月，自竣工验收合格之日起算；质保期内因施工质量导致的故障免费返修，配件更换另计。',
    '付款方式：签订预付 30%，安装完成验收合格付 60%，竣工验收及资料移交付 10%，另留 5% 质保金于质保期满后支付。',
    '本报价有效期 30 天，逾期未签约按当时人工与材料价格重新核价。',
    '特殊品牌、进口设备安装、厂家技术指导配合及特殊工艺要求按实另计，另行签订补充协议。',
  ],
}

export const quoteTemplateService = {
  ...templateRepo,

  /** 首次进入时把内置防爆工费模板落库（已有数据不动，用户改过的版本不会被覆盖） */
  async ensureSeed(): Promise<void> {
    const list = await templateRepo.list()
    if (list.length) return
    await templateRepo.create({ ...SEED_LABOR_TEMPLATE } as QuoteTemplate)
  },

  /** 取第一张模板（当前只有一张内置防爆工费表；以后多模板时按 kind + builtin 排） */
  async main(): Promise<QuoteTemplate | null> {
    const list = await templateRepo.list()
    if (!list.length) return null
    return [...list].sort((a, b) => Number(!!b.builtin) - Number(!!a.builtin))[0] ?? null
  },

  /** 整表保存（分项 / 取费 / 条款一起写） */
  async saveTemplate(t: QuoteTemplate): Promise<void> {
    await templateRepo.update(t.id, {
      name: t.name,
      kind: t.kind,
      company: t.company,
      lines: t.lines,
      fees: t.fees,
      taxRate: t.taxRate,
      terms: t.terms,
      remark: t.remark,
      builtin: t.builtin,
    } as Partial<QuoteTemplate>)
  },

  /** 还原为内置标准（编辑改坏了可以一键回到原表） */
  async restoreBuiltin(id: string): Promise<void> {
    await templateRepo.update(id, {
      ...SEED_LABOR_TEMPLATE,
    } as Partial<QuoteTemplate>)
  },

  /** 把模板分项摊成报价明细行：单价进「安装费/件」，数量默认 1，由业务员按实测算改 */
  toQuoteItems(t: QuoteTemplate, quoteId: string, ids: { uid: (p: string) => string }): QuoteItem[] {
    return t.lines.map((l) => ({
      id: ids.uid('qti'),
      quoteId,
      kind: 'labor' as const,
      name: l.name,
      unit: l.unit || '项',
      qty: 1,
      price: 0,
      installFee: Number(l.price) || 0,
      cost: n2((Number(l.price) || 0) * 0.7),
      discount: 1,
      taxRate: Number(t.taxRate) || 0,
      remark: l.content,
      createdAt: '',
      updatedAt: '',
    }))
  },
}
