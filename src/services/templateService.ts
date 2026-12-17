import { db } from '@/database'
import { addDays, makeCode, uid } from '@/utils'
import type { Project, ProjectPhase, ProjectTemplate, Task } from '@/models'
import { dispatch } from '@/automation/engine'

/** 4 个弱电行业模板的工厂：监控 / 道闸 / 网络 / 综合布线 */
export const BUILTIN_TEMPLATES: Omit<ProjectTemplate, 'id' | 'createdAt' | 'updatedAt'>[] = [
  {
    category: 'surveillance',
    name: '视频监控项目（标准）',
    description: '前端摄像机 + 传输 + 存储 + 显示 + 平台，含勘察、设计、施工、调试、验收全流程',
    builtin: true,
    tags: ['监控', '安防', 'IPC', 'NVR'],
    phases: [
      { name: '勘察设计', weight: 10, days: 5 },
      { name: '材料采购', weight: 15, days: 10 },
      { name: '管线施工', weight: 25, days: 20 },
      { name: '设备安装', weight: 20, days: 15 },
      { name: '系统调试', weight: 15, days: 10 },
      { name: '验收交付', weight: 15, days: 8 },
    ],
    tasks: [
      { name: '现场勘察', startOffsetDay: 0, durationDay: 3, priority: 'high' },
      { name: '设计方案出图', startOffsetDay: 3, durationDay: 5, priority: 'high' },
      { name: '设备清单/材料清单', startOffsetDay: 6, durationDay: 2, priority: 'medium', dependsOn: [1] },
      { name: '采购下单', startOffsetDay: 8, durationDay: 2, priority: 'high' },
      { name: '设备到货验收', startOffsetDay: 10, durationDay: 3, priority: 'medium' },
      { name: '桥架/管线敷设', startOffsetDay: 13, durationDay: 15, priority: 'high' },
      { name: '前端摄像机安装', startOffsetDay: 28, durationDay: 12, priority: 'high' },
      { name: 'NVR/存储安装', startOffsetDay: 28, durationDay: 4, priority: 'medium' },
      { name: '网络配置', startOffsetDay: 40, durationDay: 5, priority: 'high' },
      { name: '系统联调', startOffsetDay: 45, durationDay: 8, priority: 'high' },
      { name: '甲方培训', startOffsetDay: 53, durationDay: 2, priority: 'medium' },
      { name: '竣工验收', startOffsetDay: 55, durationDay: 5, priority: 'high' },
    ],
    bom: [
      { name: '高清网络摄像机', category: '监控设备', spec: '400万像素 PoE', unit: '台', planQty: 30, unitPrice: 850 },
      { name: '半球摄像机', category: '监控设备', spec: '200万像素', unit: '台', planQty: 10, unitPrice: 480 },
      { name: '录像机NVR', category: '存储设备', spec: '32路 8盘位', unit: '台', planQty: 2, unitPrice: 4800 },
      { name: '监控级硬盘', category: '存储设备', spec: '8TB', unit: '块', planQty: 8, unitPrice: 1450 },
      { name: '核心交换机', category: '网络设备', spec: '24口千兆 PoE', unit: '台', planQty: 2, unitPrice: 3200 },
      { name: '汇聚交换机', category: '网络设备', spec: '48口千兆', unit: '台', planQty: 4, unitPrice: 2800 },
      { name: '电源线 RVV', category: '线缆', spec: '2×1.5mm²', unit: '米', planQty: 800, unitPrice: 4.5 },
      { name: '网线 Cat6', category: '线缆', spec: 'UTP 305m/箱', unit: '箱', planQty: 6, unitPrice: 580 },
      { name: 'PVC线管', category: '辅材', spec: '20mm', unit: '米', planQty: 500, unitPrice: 2.2 },
      { name: '桥架', category: '辅材', spec: '100×50', unit: '米', planQty: 120, unitPrice: 28 },
    ],
  },
  {
    category: 'gate',
    name: '智能道闸项目（停车场）',
    description: '出入口控制 + 车牌识别 + 收费 + 道闸 + 显示屏',
    builtin: true,
    tags: ['道闸', '车牌识别', '停车场'],
    phases: [
      { name: '勘察设计', weight: 10, days: 4 },
      { name: '基础施工', weight: 25, days: 15 },
      { name: '设备安装', weight: 25, days: 12 },
      { name: '系统调试', weight: 20, days: 8 },
      { name: '验收交付', weight: 20, days: 6 },
    ],
    tasks: [
      { name: '现场勘察', startOffsetDay: 0, durationDay: 2, priority: 'high' },
      { name: '出入口方案', startOffsetDay: 2, durationDay: 3, priority: 'high' },
      { name: '设备/材料采购', startOffsetDay: 5, durationDay: 4, priority: 'high' },
      { name: '安全岛施工', startOffsetDay: 9, durationDay: 5, priority: 'high' },
      { name: '地感线圈敷设', startOffsetDay: 14, durationDay: 3, priority: 'medium' },
      { name: '道闸/栏杆机安装', startOffsetDay: 17, durationDay: 4, priority: 'high' },
      { name: '车牌识别一体机安装', startOffsetDay: 17, durationDay: 3, priority: 'high' },
      { name: '收费系统调试', startOffsetDay: 20, durationDay: 5, priority: 'high' },
      { name: '显示屏/语音安装', startOffsetDay: 20, durationDay: 2, priority: 'medium' },
      { name: '系统联调', startOffsetDay: 25, durationDay: 5, priority: 'high' },
      { name: '甲方培训', startOffsetDay: 30, durationDay: 2, priority: 'medium' },
      { name: '竣工验收', startOffsetDay: 32, durationDay: 4, priority: 'high' },
    ],
    bom: [
      { name: '车牌识别一体机', category: '出入口', spec: '高清识别', unit: '台', planQty: 2, unitPrice: 4800 },
      { name: '智能道闸', category: '出入口', spec: '4米直杆', unit: '台', planQty: 2, unitPrice: 3200 },
      { name: '地感检测器', category: '辅材', unit: '套', planQty: 4, unitPrice: 280 },
      { name: 'LED显示屏', category: '显示', spec: 'P10双行', unit: '台', planQty: 2, unitPrice: 2200 },
      { name: '语音提示器', category: '辅材', unit: '台', planQty: 2, unitPrice: 180 },
      { name: '控制主机', category: '控制', spec: '工控 i5', unit: '台', planQty: 1, unitPrice: 4500 },
      { name: '交换机', category: '网络', spec: '8口千兆 PoE', unit: '台', planQty: 2, unitPrice: 1200 },
      { name: '电源线 RVV', category: '线缆', spec: '3×2.5mm²', unit: '米', planQty: 300, unitPrice: 8 },
      { name: 'PVC线管', category: '辅材', spec: '32mm', unit: '米', planQty: 200, unitPrice: 4 },
    ],
  },
  {
    category: 'network',
    name: '网络综合布线（办公网）',
    description: '核心层 + 汇聚层 + 接入层 + 综合布线 + 无线 AP',
    builtin: true,
    tags: ['网络', '综合布线', '交换机', 'AP'],
    phases: [
      { name: '勘察设计', weight: 10, days: 5 },
      { name: '线缆敷设', weight: 30, days: 25 },
      { name: '设备上架', weight: 20, days: 8 },
      { name: '网络配置', weight: 25, days: 12 },
      { name: '验收交付', weight: 15, days: 6 },
    ],
    tasks: [
      { name: '点位勘察', startOffsetDay: 0, durationDay: 3, priority: 'high' },
      { name: '网络拓扑设计', startOffsetDay: 3, durationDay: 4, priority: 'high' },
      { name: 'IP规划/VLAN设计', startOffsetDay: 5, durationDay: 2, priority: 'high' },
      { name: '线缆采购', startOffsetDay: 7, durationDay: 3, priority: 'high' },
      { name: '桥架/线管敷设', startOffsetDay: 10, durationDay: 12, priority: 'high' },
      { name: '水平布线', startOffsetDay: 18, durationDay: 15, priority: 'high' },
      { name: '垂直主干布线', startOffsetDay: 22, durationDay: 8, priority: 'medium' },
      { name: '机柜安装', startOffsetDay: 30, durationDay: 3, priority: 'medium' },
      { name: '核心/汇聚交换机上架', startOffsetDay: 33, durationDay: 4, priority: 'high' },
      { name: '接入层交换机上架', startOffsetDay: 33, durationDay: 6, priority: 'high' },
      { name: 'AP部署', startOffsetDay: 38, durationDay: 5, priority: 'high' },
      { name: 'VLAN/路由配置', startOffsetDay: 42, durationDay: 6, priority: 'high' },
      { name: '无线优化', startOffsetDay: 48, durationDay: 4, priority: 'medium' },
      { name: '链路测试', startOffsetDay: 50, durationDay: 5, priority: 'high' },
      { name: '竣工验收', startOffsetDay: 55, durationDay: 6, priority: 'high' },
    ],
    bom: [
      { name: '核心交换机', category: '网络', spec: '48口万兆', unit: '台', planQty: 1, unitPrice: 28000 },
      { name: '汇聚交换机', category: '网络', spec: '24口千兆', unit: '台', planQty: 4, unitPrice: 6800 },
      { name: '接入交换机', category: '网络', spec: '24口千兆 PoE', unit: '台', planQty: 12, unitPrice: 2400 },
      { name: '无线AP', category: '网络', spec: 'Wi-Fi 6 双频', unit: '台', planQty: 18, unitPrice: 1200 },
      { name: 'POE供电器', category: '网络', spec: '千兆', unit: '台', planQty: 4, unitPrice: 850 },
      { name: '机柜', category: '辅材', spec: '42U 标准', unit: '台', planQty: 2, unitPrice: 3500 },
      { name: '配线架', category: '辅材', spec: '24口 Cat6', unit: '个', planQty: 20, unitPrice: 380 },
      { name: '网线 Cat6', category: '线缆', spec: 'UTP 305m/箱', unit: '箱', planQty: 30, unitPrice: 580 },
      { name: '光纤 OM3', category: '线缆', spec: '12芯', unit: '米', planQty: 800, unitPrice: 18 },
      { name: '光模块', category: '辅材', spec: 'SFP+ 万兆', unit: '对', planQty: 8, unitPrice: 680 },
      { name: '桥架', category: '辅材', spec: '200×100', unit: '米', planQty: 200, unitPrice: 38 },
    ],
  },
  {
    category: 'cabling',
    name: '综合布线（楼宇主干）',
    description: '楼宇内主干光缆 + 楼层配线 + 工作区信息点',
    builtin: true,
    tags: ['综合布线', '光纤', '信息点'],
    phases: [
      { name: '勘察设计', weight: 15, days: 5 },
      { name: '桥架主干', weight: 25, days: 18 },
      { name: '水平/工作区', weight: 30, days: 25 },
      { name: '端接测试', weight: 20, days: 10 },
      { name: '验收', weight: 10, days: 4 },
    ],
    tasks: [
      { name: '现场勘察', startOffsetDay: 0, durationDay: 3, priority: 'high' },
      { name: '信息点表', startOffsetDay: 3, durationDay: 3, priority: 'high' },
      { name: '材料采购', startOffsetDay: 6, durationDay: 5, priority: 'high' },
      { name: '垂直桥架安装', startOffsetDay: 11, durationDay: 10, priority: 'high' },
      { name: '主干光缆敷设', startOffsetDay: 18, durationDay: 8, priority: 'high' },
      { name: '水平桥架/线管', startOffsetDay: 18, durationDay: 15, priority: 'high' },
      { name: '信息点穿线', startOffsetDay: 28, durationDay: 20, priority: 'high' },
      { name: '机柜/配线架安装', startOffsetDay: 36, durationDay: 5, priority: 'medium' },
      { name: '端接打线', startOffsetDay: 41, durationDay: 12, priority: 'high' },
      { name: '光纤熔接', startOffsetDay: 45, durationDay: 6, priority: 'high' },
      { name: 'FLUKE测试', startOffsetDay: 50, durationDay: 8, priority: 'high' },
      { name: '标签/竣工图', startOffsetDay: 58, durationDay: 4, priority: 'medium' },
      { name: '验收交付', startOffsetDay: 60, durationDay: 4, priority: 'high' },
    ],
    bom: [
      { name: '网线 Cat6', category: '线缆', spec: '305m/箱', unit: '箱', planQty: 40, unitPrice: 580 },
      { name: '光纤 OM3', category: '线缆', spec: '6芯 室内', unit: '米', planQty: 1500, unitPrice: 12 },
      { name: '光纤跳线', category: '辅材', spec: 'LC-LC 3m', unit: '根', planQty: 60, unitPrice: 38 },
      { name: '配线架', category: '辅材', spec: '24口 Cat6', unit: '个', planQty: 16, unitPrice: 380 },
      { name: '信息模块', category: '辅材', spec: 'Cat6 RJ45', unit: '个', planQty: 240, unitPrice: 18 },
      { name: '信息面板', category: '辅材', spec: '双口', unit: '个', planQty: 120, unitPrice: 8 },
      { name: '86底盒', category: '辅材', unit: '个', planQty: 120, unitPrice: 2 },
      { name: '桥架', category: '辅材', spec: '100×50', unit: '米', planQty: 280, unitPrice: 28 },
      { name: 'PVC线管', category: '辅材', spec: '20mm', unit: '米', planQty: 600, unitPrice: 2.2 },
      { name: '标签/扎带', category: '辅材', unit: '套', planQty: 1, unitPrice: 800 },
    ],
  },
]

const repo = {
  async list(): Promise<ProjectTemplate[]> {
    return db.templates.orderBy('category').toArray()
  },
  async get(id: string): Promise<ProjectTemplate | undefined> {
    return db.templates.get(id)
  },
  async ensureBuiltins(): Promise<number> {
    try {
      const exists = await db.templates.toArray()
      if (exists.length) return 0
      const now = new Date().toISOString()
      const rows: ProjectTemplate[] = BUILTIN_TEMPLATES.map((t) => ({
        ...t,
        id: uid('tpl'),
        createdAt: now,
        updatedAt: now,
      }))
      await db.templates.bulkPut(rows)
      return rows.length
    } catch (e) {
      // 无权限（worker）或服务端不可用时不该阻塞建项目，记一条日志继续
      console.warn('内置模板初始化已跳过（无权限或服务端不可用）:', e)
      return 0
    }
  },
  async save(t: Omit<ProjectTemplate, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<ProjectTemplate> {
    const now = new Date().toISOString()
    const id = t.id ?? uid('tpl')
    const row: ProjectTemplate = { ...t, id, createdAt: now, updatedAt: now }
    await db.templates.put(row)
    return row
  },
  async remove(id: string): Promise<void> {
    const t = await db.templates.get(id)
    if (t?.builtin) throw new Error('系统内置模板不可删除')
    await db.templates.delete(id)
  },
}

export const templateService = repo

/** 从模板创建项目：写入项目 + 阶段 + 任务 + BOM，全部一次性事务 */
export async function createProjectFromTemplate(
  tplId: string,
  base: Pick<Project, 'name' | 'code' | 'customer' | 'customerId' | 'ownerId' | 'startDate' | 'endDate' | 'address' | 'contractAmount' | 'hourRate'> & {
    /** 项目类型：模板建项目时用户选了「视频监控 / 网络工程」等，必须带进来，否则一律落成 other */
    category?: Project['category']
  },
): Promise<{ project: Project; tasks: Task[]; bomCount: number }> {
  const tpl = await db.templates.get(tplId)
  if (!tpl) throw new Error('模板不存在')
  const now = new Date().toISOString()
  const projectId = uid('prj')
  // 编号留空时按 PRJ-年份-序号自动生成（与空白新建保持一致，避免出现没有编号的项目）
  const autoCode = base.code && base.code.trim()
    ? base.code.trim()
    : makeCode('PRJ', (await db.projects.toArray()).length + 1)

  // 阶段：把模板的 day 偏移转成实际日期
  const phases: ProjectPhase[] = tpl.phases.map((p) => {
    const start = addDays(base.startDate, 0) // 阶段起 = 项目起，方便累计
    const end = addDays(base.startDate, tpl.phases.slice(0, tpl.phases.indexOf(p) + 1).reduce((a, x) => a + x.days, 0))
    return {
      id: uid('phs'),
      name: p.name,
      start: start.slice(0, 10),
      end: end.slice(0, 10),
      progress: 0,
      status: 'todo',
      weight: p.weight,
    }
  })

  const project: Project = {
    id: projectId,
    name: base.name,
    code: autoCode,
    customer: base.customer || '',
    customerId: base.customerId,
    contractor: '',
    ownerId: base.ownerId,
    contactIds: [],
    memberIds: [base.ownerId],
    category: base.category || 'other',
    status: 'planning',
    progress: 0,
    progressMode: 'auto',
    startDate: base.startDate,
    endDate: base.endDate,
    contractAmount: Number(base.contractAmount ?? 0),
    paidAmount: 0,
    budgetCost: 0,
    address: base.address || '',
    hourRate: base.hourRate || 0,
    phases,
    tags: tpl.tags,
    createdAt: now,
    updatedAt: now,
  }

  // 任务：把偏移天转成实际日期
  const tasks: Task[] = tpl.tasks.map((line) => {
    const start = addDays(base.startDate, line.startOffsetDay).slice(0, 10)
    const due = addDays(base.startDate, line.startOffsetDay + line.durationDay).slice(0, 10)
    return {
      id: uid('tsk'),
      projectId,
      name: line.name,
      ownerId: base.ownerId,
      memberIds: [],
      startDate: start,
      dueDate: due,
      status: 'todo',
      progress: 0,
      priority: line.priority,
      order: tpl.tasks.indexOf(line),
      createdAt: now,
      updatedAt: now,
    }
  })

  // 简单处理依赖：模板里 dependsOn 引用的是同一模板内的行下标，转成 task id
  for (let i = 0; i < tpl.tasks.length; i++) {
    const line = tpl.tasks[i]!
    if (!line.dependsOn?.length) continue
    tasks[i]!.dependencies = line.dependsOn
      .filter((idx) => idx >= 0 && idx < tasks.length && idx !== i)
      .map((idx) => ({ taskId: tasks[idx]!.id, type: 'FS' as const, lag: 0 }))
  }

  // BOM 行
  const bomItems = tpl.bom.map((line) => ({
    id: uid('bom'),
    projectId,
    kind: 'device' as const,
    name: line.name,
    spec: line.spec,
    unit: line.unit,
    planQty: line.planQty,
    planPrice: line.unitPrice * line.planQty,
    arrivedQty: 0,
    installedQty: 0,
    debuggedQty: 0,
    acceptedQty: 0,
    remark: line.remark,
    critical: false,
    createdAt: now,
    updatedAt: now,
  }))

  await db.transaction('rw', db.projects, db.tasks, db.bomItems, async () => {
    await db.projects.put(project)
    if (tasks.length) await db.tasks.bulkPut(tasks)
    if (bomItems.length) await db.bomItems.bulkPut(bomItems)
  })

  await dispatch({ type: 'project:recalc', projectId })

  return { project, tasks, bomCount: bomItems.length }
}
