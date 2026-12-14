import dayjs from 'dayjs'
import { db } from './db'
import { makePlaceholderImage, saveBlob } from './blob'
import { addDays, clamp, n2, TODAY, uid } from '@/utils'
import { rebuildAllAutoCosts, recalcProjectProgress } from '@/automation/rules'
import type {
  Acceptance,
  BomItem,
  Contact,
  Contract,
  Customer,
  Payment,
  Risk,
  WorkQuantity,
  DailyReport,
  Device,
  Employee,
  Issue,
  Material,
  Photo,
  Project,
  ProjectChange,
  ProjectCost,
  ProjectDoc,
  ProjectPhase,
  ServiceTicket,
  StockTransaction,
  Task,
  Tool,
  ToolLoan,
} from '@/models'
import { cmpText } from '@/utils/sort'

/* ---------------- 可复现的伪随机 ---------------- */
let _s = 20260901
function rnd(): number {
  _s = (_s * 1103515245 + 12345) & 0x7fffffff
  return _s / 0x7fffffff
}
function rint(min: number, max: number): number {
  return Math.floor(rnd() * (max - min + 1)) + min
}
function pickOne<T>(arr: readonly T[]): T {
  return arr[rint(0, arr.length - 1)]!
}
function pickMany<T>(arr: readonly T[], n: number): T[] {
  const copy = [...arr]
  const out: T[] = []
  for (let i = 0; i < n && copy.length; i++) out.push(copy.splice(rint(0, copy.length - 1), 1)[0]!)
  return out
}

const now = () => new Date().toISOString()
function base() {
  const t = now()
  return { id: uid(), createdAt: t, updatedAt: t }
}

/* ---------------- 基础词库 ---------------- */

const SURNAME = '赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜'.split('')
const GIVEN = ['伟', '强', '磊', '洋', '勇', '军', '涛', '明', '超', '刚', '平', '辉', '鹏', '宇', '斌', '峰', '波', '斌']

const DEPARTMENTS = ['工程部', '技术部', '调试部', '项目部', '售后部']
const POSITIONS = ['项目经理', '现场工程师', '技术工程师', '调试工程师', '施工组长', '安全员', '资料员', '售后工程师']
const SKILLS = ['视频监控', '网络设备', '门禁道闸', '综合布线', '服务器存储', '弱电总包', '光纤熔接', '机房工程']

const PROJECT_SEED = [
  {
    name: '绥棱林业局高点监控项目',
    customer: '绥棱林业局',
    category: 'monitor' as const,
    amount: 1680000,
    addr: '黑龙江省绥化市绥棱县林业局辖区',
    status: 'building' as const,
    progress: 68,
  },
  {
    name: '哈尔滨松北新区智慧园区道闸工程',
    customer: '松北新区城投集团',
    category: 'barrier' as const,
    amount: 920000,
    addr: '哈尔滨市松北区科技创新城',
    status: 'building' as const,
    progress: 42,
  },
  {
    name: '齐齐哈尔第一医院网络改造项目',
    customer: '齐齐哈尔市第一医院',
    category: 'network' as const,
    amount: 2450000,
    addr: '齐齐哈尔市建华区中华西路',
    status: 'accepting' as const,
    progress: 94,
  },
  {
    name: '大庆油田厂区安防监控系统升级',
    customer: '大庆油田有限责任公司',
    category: 'monitor' as const,
    amount: 3380000,
    addr: '大庆市萨尔图区油田作业区',
    status: 'building' as const,
    progress: 31,
  },
  {
    name: '牡丹江师范学院机房服务器扩容',
    customer: '牡丹江师范学院',
    category: 'server' as const,
    amount: 760000,
    addr: '牡丹江市爱民区文化街',
    status: 'planning' as const,
    progress: 8,
  },
].slice(0, 2)

const PHASE_NAMES = ['项目准备', '设备采购', '现场施工', '设备安装', '系统调试', '竣工验收']
const TASK_WORDS = [
  '现场勘察与点位复核',
  '桥架敷设与管路预埋',
  '网线敷设与打线',
  '光纤熔接与测试',
  '摄像机支架安装',
  '球机安装与接线',
  '枪机调试与角度校正',
  'NVR 上架与初始化',
  '硬盘安装与阵列配置',
  '交换机配置与 VLAN 划分',
  'IP 地址规划与分配',
  '道闸基础浇筑',
  '道闸杆体安装',
  '车牌识别相机调试',
  '门禁读卡器安装',
  '机柜安装与理线',
  'UPS 电池组更换',
  '服务器 RAID 配置',
  '虚拟化平台部署',
  '监控平台软件部署',
  '平台录像计划配置',
  '移动端预览联调',
  '存储容量测算',
  '弱电间接地处理',
  '监控画面点位表编制',
  '甲方培训与交付',
  '竣工资料整理',
  '系统压力测试',
  '夜视效果复测',
  '立杆基础养护',
  '无线网桥对射调试',
  '防雷接地检测',
  '现场安全围挡设置',
  '设备标签粘贴',
  '光纤链路 OTDR 测试',
  '广播系统安装',
  '电子围栏安装',
  '人脸门禁录入',
  '平台级联对接',
  '机房温湿度监测接入',
]

const MATERIAL_SEED = [
  ['海康威视 400万 星光级枪机', '摄像机', 'DS-2CD3T46WDV3', '台', 1280],
  ['海康威视 400万 球机', '摄像机', 'iDS-2DE7425IW', '台', 3600],
  ['海康威视 NVR 64路', '存储设备', 'DS-8664NXI', '台', 6800],
  ['希捷 8TB 监控级硬盘', '存储设备', 'ST8000VX004', '块', 1180],
  ['超六类网线', '线缆', 'CAT6A-FTP', '箱', 780],
  ['室外单模光缆 12芯', '线缆', 'GYXTW-12', '米', 4.2],
  ['光纤收发器', '网络设备', 'HTB-1100S', '对', 180],
  ['千兆交换机 24口', '网络设备', 'S5720-28X', '台', 2600],
  ['POE 交换机 8口', '网络设备', 'DS-3E0510P', '台', 460],
  ['摄像机立杆 4米', '辅材', 'LG-4M', '根', 680],
  ['摄像机壁装支架', '辅材', 'DS-1292ZJ', '个', 48],
  ['防水设备箱', '辅材', 'FS-5040', '个', 220],
  ['PVC 线管 Φ25', '辅材', 'PVC25', '米', 3.6],
  ['金属桥架 200×100', '辅材', 'QJ-200', '米', 62],
  ['道闸一体机', '道闸', 'DZ-208', '台', 8600],
  ['车牌识别一体机', '道闸', 'CPH-300', '台', 4200],
  ['地感线圈', '道闸', 'DG-01', '套', 160],
  ['门禁一体机', '门禁', 'FK-880', '台', 1450],
  ['电磁锁 280kg', '门禁', 'YH-280', '把', 260],
  ['出门按钮', '门禁', 'K1-EXIT', '个', 18],
  ['机柜 42U', '机房', 'AR3100', '台', 3200],
  ['UPS 6KVA', '机房', 'C6KS', '台', 9800],
  ['PDU 电源分配单元', '机房', 'PDU-8', '个', 380],
  ['理线架', '机房', 'LXJ-1U', '个', 65],
  ['服务器导轨', '机房', 'RAIL-2U', '副', 240],
  ['光纤跳线 LC-LC 3m', '辅材', 'LC-LC-3', '条', 22],
  ['水晶头', '辅材', 'RJ45-CAT6', '盒', 85],
  ['电源适配器 12V2A', '辅材', 'AD-1220', '个', 32],
  ['防水盒', '辅材', 'FS-BOX', '个', 26],
  ['标签纸', '辅材', 'LBL-01', '卷', 28],
] as const

const DEVICE_SEED = [
  ['网络球型摄像机', '海康威视', 'iDS-2DE7425IW-A'],
  ['筒型网络摄像机', '海康威视', 'DS-2CD3T46WDV3-L'],
  ['网络硬盘录像机', '海康威视', 'DS-8664NXI-I8'],
  ['核心交换机', '华为', 'S5720-28X-SI'],
  ['接入交换机', '锐捷', 'RG-NBS3100-24GT4SFP'],
  ['企业级路由器', 'H3C', 'MSR3620'],
  ['防火墙', '深信服', 'AF-1000-B1310'],
  ['机架式服务器', '浪潮', 'NF5280M6'],
  ['磁盘阵列', '浪潮', 'AS5300G5'],
  ['UPS 不间断电源', '山特', 'C6KS'],
  ['车牌识别一体机', '臻识', 'VZ-CAM'],
  ['智能道闸', '百胜', 'BS-DZ208'],
  ['门禁控制器', '中控智慧', 'C3-200'],
  ['人脸识别终端', '海康威视', 'DS-K1T341M'],
  ['无线网桥', 'Ubiquiti', 'LiteBeam 5AC'],
  ['监控平台服务器', '海康威视', 'iSecure Center'],
  ['光纤收发器机架', 'netLINK', 'HTB-1100S-25'],
  ['温湿度传感器', '纵横通', 'ZHT-TH31'],
  ['智能配电柜', '施耐德', 'Prisma iPM'],
  ['LCD 拼接屏', 'TCL', 'ML46F'],
] as const

const TOOL_SEED = [
  ['光纤熔接机', '藤仓', 'FSM-88S', '熔接工具'],
  ['光功率计', 'EXFO', 'FPM-300', '测试仪表'],
  ['红光笔', '三堡', 'VFL-10', '测试仪表'],
  ['网络测试仪', 'Fluke', 'LinkIQ', '测试仪表'],
  ['OTDR 光时域反射仪', '横河', 'AQ1210', '测试仪表'],
  ['冲击钻', '博世', 'GBH 2-26', '电动工具'],
  ['电锤', '东成', 'DZC02-26', '电动工具'],
  ['角磨机', '牧田', 'GA9020', '电动工具'],
  ['压线钳', '三堡', 'HT-336G', '手动工具'],
  ['网线钳', '宝工', 'CP-376TR', '手动工具'],
  ['激光测距仪', 'Leica', 'D2', '测量工具'],
  ['红外热像仪', 'FLIR', 'C3-X', '测量工具'],
  ['登高梯 4米', '稳耐', 'ASL-4', '登高工具'],
  ['万用表', 'Fluke', '17B+', '测试仪表'],
  ['工程宝', '海康威视', 'DS-MH1411', '测试仪表'],
] as const

const COMPANY_SUFFIX = ['科技有限公司', '智能科技有限公司', '电子工程有限公司', '信息技术有限公司', '系统集成有限公司']
const COMPANY_PREFIX = ['哈尔滨鑫海', '黑龙江众联', '大庆华信', '绥化恒达', '齐齐哈尔天成', '牡丹江锐视', '佳木斯科讯', '双鸭山宏图']

const REPORT_CONTENT = [
  '上午完成二层弱电间桥架敷设，下午进行水平网线穿线，共完成 12 个点位。现场协调甲方确认监控点位调整 2 处。',
  '今日进行摄像机安装，主楼一层完成 8 台枪机安装与接线；因吊顶内管线复杂，进度略慢，明日增加 1 人。',
  '完成 NVR 上架与初始化配置，硬盘已全部识别，录像计划按甲方要求设置为 7×24 小时全天录像。',
  '光纤熔接：完成主楼至门卫室 12 芯熔接，损耗测试全部小于 0.3dB，符合设计要求。',
  '进行平台软件部署，完成 32 路摄像机接入与电子地图标注，待与上级平台做级联对接。',
  '今日道闸基础浇筑完成，养护期间禁止车辆通行，已设置围挡并张贴提示。',
  '车牌识别相机角度调整与补光灯调试，夜间识别率由 82% 提升至 96%。',
  '机房服务器 RAID5 配置完成，虚拟化平台已部署，创建 6 台业务虚拟机。',
  '配合甲方进行阶段性检查，对提出的 3 项问题已现场整改完毕。',
  '整理竣工资料，完成设备清单、IP 地址表、点位平面图的核对工作。',
]

const ISSUE_SEED = [
  ['主楼三层弱电井桥架被其他单位占用', '业主方弱电井空间紧张，需协调总包单位重新分配桥架走向，否则影响主干光缆敷设。'],
  ['4 号点位摄像机夜间画面过曝', '补光灯角度与墙面反射导致过曝，需调整补光强度并加装遮光罩。'],
  ['门卫室至监控中心光纤衰耗超标', 'OTDR 测试显示 1200 米处存在 3.2dB 异常衰耗点，疑似光缆受压，需重新熔接。'],
  ['平台级联对接协议不一致', '上级平台采用 GB/T 28181-2016，本项目平台为私有协议，需升级网关模块。'],
  ['道闸杆起落时有异响', '检查发现减速机缺油，需补充润滑脂并调整平衡弹簧。'],
  ['机房 UPS 电池组告警', '第 3 组电池内阻偏高，存在鼓包风险，建议整组更换。'],
  ['车牌识别雨天误识率上升', '镜头水膜导致识别率下降，需加装雨刷与遮雨罩。'],
  ['部分门禁读卡器刷卡无响应', '排查为 RS485 总线终端电阻缺失，需补装 120Ω 终端电阻。'],
  ['监控存储容量不足', '按当前码率测算仅可存储 22 天，低于甲方要求的 30 天，需扩容 4 块 8TB 硬盘。'],
  ['施工现场临时用电不规范', '存在私拉乱接现象，已要求停工整改并配置漏电保护箱。'],
]

const LOCATIONS = ['主楼一层大厅', '主楼弱电间', '地下车库入口', '厂区东门岗', '监控中心机房', '室外立杆点位', '门诊楼三层', '实验楼机房', '园区西门', '住院部走廊']

/* ==========================================================
   生成演示数据
   ========================================================== */

export async function seedIfEmpty(): Promise<boolean> {
  const count = await db.projects.count()
  if (count > 0) return false
  await generateDemoData()
  return true
}

export async function generateDemoData(): Promise<void> {
  // Dexie 显式事务不支持在事务内 await 非 Dexie Promise（如 canvas.toBlob），
  // 因此演示数据生成不包在单一事务中；每张表的 bulkPut 自身仍保持原子。
      /* ---------- 员工 15 名 ---------- */
      const employees: Employee[] = []
      const usedNames = new Set<string>()
      for (let i = 0; i < 15; i++) {
        let name = ''
        do {
          name = pickOne(SURNAME) + pickOne(GIVEN)
        } while (usedNames.has(name))
        usedNames.add(name)
        const isManager = i < 5
        employees.push({
          id: `emp_${String(i + 1).padStart(3, '0')}`,
          name,
          code: `E${String(1101 + i)}`,
          department: isManager ? '项目部' : pickOne(DEPARTMENTS),
          position: isManager ? '项目经理' : pickOne(POSITIONS),
          phone: `13${rint(1, 9)}${String(rint(10000000, 99999999))}`,
          skill: pickOne(SKILLS),
          hireDate: addDays(TODAY(), -rint(200, 2400)),
          status: i === 13 ? 'leave' : 'active',
          hourRate: isManager ? 85 : rint(45, 70),
          projectIds: [],
          avatarHue: (i * 37 + 200) % 360,
          createdAt: now(),
          updatedAt: now(),
        })
      }
      await db.employees.bulkPut(employees)

      /* ---------- 联系人 20 位 ---------- */
      const contacts: Contact[] = []
      for (let i = 0; i < 20; i++) {
        const cats: Contact['category'][] = ['owner', 'supplier', 'vendor', 'contractor', 'subcontract', 'isp', 'other']
        const category = i < 5 ? 'owner' : pickOne(cats)
        contacts.push({
          ...base(),
          id: `ctc_${String(i + 1).padStart(3, '0')}`,
          name: pickOne(SURNAME) + pickOne(GIVEN),
          category,
          company:
            category === 'owner'
              ? pickOne(PROJECT_SEED).customer
              : `${pickOne(COMPANY_PREFIX)}${pickOne(COMPANY_SUFFIX)}`,
          position: pickOne(['项目总监', '工程部经理', '技术负责人', '采购经理', '销售经理', '运维主管']),
          phone: `1${pickOne(['3', '5', '8'])}${String(rint(100000000, 999999999))}`,
          email: `contact${i + 1}@example.com`,
          projectIds: [],
          remark: category === 'supplier' ? '常用供货渠道，账期 30 天' : undefined,
        })
      }
      await db.contacts.bulkPut(contacts)

      /* ---------- 项目 5 个 ---------- */
      const projects: Project[] = []
      const allTasks: Task[] = []
      const allPrjTasks: Task[][] = []
      const allReports: DailyReport[] = []
      const allDevices: Device[] = []
      const allIssues: Issue[] = []
      const allChanges: ProjectChange[] = []
      const allDocs: ProjectDoc[] = []
      const allPhotos: Photo[] = []
      const allAcceptances: Acceptance[] = []
      const allTickets: ServiceTicket[] = []

      for (let pi = 0; pi < PROJECT_SEED.length; pi++) {
        const s = PROJECT_SEED[pi]!
        const pid = `prj_${String(pi + 1).padStart(3, '0')}`
        const owner = employees[pi]!
        const startOffset = -rint(30, 220)
        const startDate = addDays(TODAY(), startOffset)
        const totalDays = rint(150, 320)
        const endDate = addDays(startDate, totalDays)

        // 阶段
        const phases: ProjectPhase[] = PHASE_NAMES.map((name, i) => {
          const seg = Math.floor(totalDays / PHASE_NAMES.length)
          return {
            id: `${pid}_ph${i}`,
            name,
            start: addDays(startDate, i * seg),
            end: addDays(startDate, (i + 1) * seg - 1),
            progress: clamp(s.progress + rint(-16, 16) - (PHASE_NAMES.length - 1 - i) * 12),
            status: i * (100 / PHASE_NAMES.length) < s.progress - 10 ? ('done' as const) : i * (100 / PHASE_NAMES.length) < s.progress ? ('doing' as const) : ('todo' as const),
            ownerId: owner.id,
          }
        })

        const memberCount = rint(4, 8)
        const members = pickMany(employees.filter((e) => e.id !== owner.id), memberCount)
        members.forEach((m) => {
          if (!m.projectIds.includes(pid)) m.projectIds.push(pid)
        })
        if (!owner.projectIds.includes(pid)) owner.projectIds.push(pid)

        const projectContacts = pickMany(contacts, rint(2, 4))
        projectContacts.forEach((c) => {
          if (!c.projectIds.includes(pid)) c.projectIds.push(pid)
        })

        const project: Project = {
          id: pid,
          name: s.name,
          code: `PRJ-2026-${String(pi + 1).padStart(3, '0')}`,
          customer: s.customer,
          contractor: '哈尔滨鑫海智能科技有限公司',
          ownerId: owner.id,
          contactIds: projectContacts.map((c) => c.id),
          category: s.category,
          status: s.status,
          progress: s.progress,
          startDate,
          endDate,
          actualStart: startDate,
          contractAmount: s.amount,
          address: s.addr,
          description: `${s.customer}${s.category === 'monitor' ? '视频监控' : s.category === 'barrier' ? '道闸门禁' : s.category === 'network' ? '网络改造' : '机房建设'}工程，含设备供货、安装调试、培训及两年质保。`,
          phases,
          hourRate: 60,
          tags: [s.customer.slice(0, 4)],
          createdAt: now(),
          updatedAt: now(),
        }
        projects.push(project)

        /* ---------- 任务：5 个项目共 ~50 条 ---------- */
        const taskCount = pi === 0 ? 14 : rint(7, 11)
        const prjTasks: Task[] = []
        for (let ti = 0; ti < taskCount; ti++) {
          const tname = TASK_WORDS[(pi * 9 + ti) % TASK_WORDS.length]!
          const tStart = addDays(startDate, rint(0, Math.max(10, totalDays - 40)))
          const tDue = addDays(tStart, rint(3, 24))
          const roll = rnd()
          const status: Task['status'] =
            roll < 0.42 ? 'done' : roll < 0.72 ? 'doing' : roll < 0.82 ? 'paused' : roll < 0.96 ? 'todo' : 'canceled'
          const progress = status === 'done' ? 100 : status === 'todo' ? 0 : rint(15, 88)
          const ownerEmp = ti % 3 === 0 ? owner : pickOne(members.length ? members : [owner])
          const task: Task = {
            id: `tsk_${pi}_${ti}`,
            projectId: pid,
            name: tname,
            ownerId: ownerEmp.id,
            memberIds: pickMany(members, rint(1, 3)).map((m) => m.id),
            startDate: tStart,
            dueDate: tDue,
            actualEndDate: status === 'done' ? addDays(tDue, -rint(0, 4)) : undefined,
            status,
            progress,
            priority: rnd() < 0.24 ? 'high' : rnd() < 0.6 ? 'medium' : 'low',
            description: `按施工方案第 ${ti + 1} 节执行，完成后提交施工记录与照片。`,
            order: ti,
            phaseId: phases[rint(0, phases.length - 1)]!.id,
            dependencies: [],
            createdAt: now(),
            updatedAt: now(),
          }
          prjTasks.push(task)
          allTasks.push(task)
        }

        // 依赖关系：按开始时间分为两条并行链（laneA / laneB），链内首尾相接（FS），
        // laneB 起点挂到 laneA 起点之后，构成可计算关键路径的 DAG。
        const sorted = [...prjTasks].sort(
          (a, b) => cmpText(a.startDate, b.startDate) || cmpText(a.dueDate, b.dueDate),
        )
        const laneA: Task[] = []
        const laneB: Task[] = []
        sorted.forEach((t, i) => (i % 2 === 0 ? laneA.push(t) : laneB.push(t)))
        const chainDeps = (lane: Task[]) => {
          for (let i = 1; i < lane.length; i++) {
            const pred = lane[i - 1]!
            const gap = Math.max(0, dayjs(lane[i]!.startDate).diff(dayjs(pred.dueDate), 'day'))
            lane[i]!.dependencies = [{ taskId: pred.id, type: 'FS', lag: gap }]
          }
        }
        chainDeps(laneA)
        chainDeps(laneB)
        if (laneB.length && laneA.length) {
          const gap = Math.max(0, dayjs(laneB[0]!.startDate).diff(dayjs(laneA[0]!.dueDate), 'day'))
          laneB[0]!.dependencies = [{ taskId: laneA[0]!.id, type: 'FS', lag: gap }]
        }
        allPrjTasks.push(prjTasks)

        /* ---------- 日报：5 个项目共 ~30 条 ---------- */
        const reportCount = pi === 0 ? 10 : rint(4, 7)
        for (let ri = 0; ri < reportCount; ri++) {
          const emp = ri % 4 === 0 ? owner : pickOne(members.length ? members : [owner])
          const date = addDays(TODAY(), -rint(0, 25))
          const sh = rint(7, 9)
          const hours = rint(6, 11)
          allReports.push({
            id: `rpt_${pi}_${ri}`,
            projectId: pid,
            employeeId: emp.id,
            date,
            location: pickOne(LOCATIONS),
            content: pickOne(REPORT_CONTENT),
            taskIds: allTasks
              .filter((t) => t.projectId === pid)
              .slice(0, rint(1, 3))
              .map((t) => t.id),
            startTime: `${String(sh).padStart(2, '0')}:00`,
            endTime: `${String(Math.min(21, sh + hours)).padStart(2, '0')}:00`,
            hours,
            problems: rnd() < 0.5 ? pickOne(['桥架空间不足', '甲方点位临时调整', '夜间施工审批未通过', '材料到货延迟']) : undefined,
            planTomorrow: pickOne(['继续网线敷设', '完成设备接线与标签', '推进平台配置', '配合甲方验收检查']),
            photoIds: [],
            weather: pickOne(['晴', '多云', '小雨', '阴']),
            createdAt: now(),
            updatedAt: now(),
          })
        }

        /* ---------- 设备：共 20 台 ---------- */
        const devCount = pi === 0 ? 6 : rint(3, 5)
        for (let di = 0; di < devCount; di++) {
          const d = DEVICE_SEED[(pi * 4 + di) % DEVICE_SEED.length]!
          const installed = rnd() < 0.65
          allDevices.push({
            id: `dev_${pi}_${di}`,
            code: `DEV-${String(pi + 1).padStart(2, '0')}${String(di + 1).padStart(2, '0')}`,
            name: d[0],
            brand: d[1],
            model: d[2],
            serial: `SN${String(rint(100000000, 999999999))}`,
            mac: Array.from({ length: 6 }, () =>
              rint(0, 255)
                .toString(16)
                .padStart(2, '0')
                .toUpperCase(),
            ).join(':'),
            ip: `192.168.${10 + pi}.${rint(2, 250)}`,
            projectId: pid,
            location: pickOne(LOCATIONS),
            installDate: installed ? addDays(startDate, rint(10, 90)) : undefined,
            installerId: pickOne(members.length ? members : [owner]).id,
            status: installed ? (rnd() < 0.82 ? 'installed' : 'debugging') : rnd() < 0.5 ? 'stock' : 'fault',
            warrantyUntil: addDays(TODAY(), rint(60, 900)),
            price: rint(800, 36000),
            category: d[0].includes('摄像') || d[0].includes('识别') ? '前端设备' : '机房设备',
            createdAt: now(),
            updatedAt: now(),
          })
        }

        /* ---------- 问题：共 10 条 ---------- */
        if (pi < 5) {
          for (let k = 0; k < 2; k++) {
            const idx = (pi * 2 + k) % ISSUE_SEED.length
            const st: Issue['status'] = rnd() < 0.35 ? 'open' : rnd() < 0.5 ? 'processing' : rnd() < 0.6 ? 'verifying' : 'closed'
            allIssues.push({
              id: `iss_${pi}_${k}`,
              title: ISSUE_SEED[idx]![0]!,
              projectId: pid,
              finderId: pickOne(members.length ? members : [owner]).id,
              ownerId: owner.id,
              priority: rnd() < 0.4 ? 'high' : rnd() < 0.7 ? 'medium' : 'low',
              status: st,
              foundAt: addDays(TODAY(), -rint(1, 60)),
              description: ISSUE_SEED[idx]![1]!,
              solution: st === 'closed' ? '已按方案整改并经甲方确认，问题关闭。' : undefined,
              solvedAt: st === 'closed' ? addDays(TODAY(), -rint(1, 12)) : undefined,
              photoIds: [],
              attachmentIds: [],
              category: pickOne(['施工', '设备', '技术', '协调', '安全']),
              createdAt: now(),
              updatedAt: now(),
            })
          }
        }

        /* ---------- 变更 ---------- */
        const changeCount = rint(1, 3)
        for (let ci = 0; ci < changeCount; ci++) {
          const types: ProjectChange['type'][] = ['quantity', 'device', 'tech', 'construction', 'schedule', 'cost']
          const type = pickOne(types)
          allChanges.push({
            id: `chg_${pi}_${ci}`,
            projectId: pid,
            type,
            title: `${pickOne(['新增 6 个点位摄像机', '主干光缆改走地下管沟', '平台存储扩容至 60 天', '工期顺延 15 天', '增加车牌识别副相机'])}`,
            before: pickOne(['原设计 32 个点位', '原方案走桥架明敷', '原存储 30 天', '原计划 120 天', '原单相机识别']),
            after: pickOne(['变更后 38 个点位', '变更後走地下管沟', '变更后存储 60 天', '变更后 135 天', '变更后双相机识别']),
            reason: pickOne(['甲方现场需求调整', '现场条件与原勘察不符', '甲方明确提出新要求', '雨季施工影响进度']),
            amountImpact: rint(-6, 28) * 10000,
            daysImpact: rint(-5, 20),
            applicantId: owner.id,
            approver: rnd() < 0.6 ? projectContacts[0]?.name : undefined,
            status: rnd() < 0.3 ? 'pending' : rnd() < 0.9 ? 'approved' : 'rejected',
            date: addDays(TODAY(), -rint(3, 80)),
            attachmentIds: [],
            createdAt: now(),
            updatedAt: now(),
          })
        }

        /* ---------- 资料 ---------- */
        const docNames: [string, ProjectDoc['category']][] = [
          ['项目合同.pdf', 'contract'],
          ['技术方案 V1.2.pdf', 'tech'],
          ['施工组织设计.pdf', 'construction'],
          ['现场勘察报告.pdf', 'survey'],
          ['设备清单.xlsx', 'deviceList'],
          ['材料清单.xlsx', 'materialList'],
          ['系统拓扑图.vsdx', 'topology'],
          ['IP地址规划表.xlsx', 'ipTable'],
          ['系统调试记录.pdf', 'debug'],
          ['验收报告.pdf', 'acceptance'],
        ]
        docNames.forEach(([name, category], di) => {
          if (rnd() < 0.72) {
            allDocs.push({
              id: `doc_${pi}_${di}`,
              projectId: pid,
              name,
              category,
              size: rint(120, 8600) * 1024,
              mime: name.endsWith('.pdf') ? 'application/pdf' : 'application/vnd.ms-excel',
              uploadedBy: owner.id,
              uploadedAt: addDays(TODAY(), -rint(2, 120)),
              version: `V1.${di}`,
              createdAt: now(),
              updatedAt: now(),
            })
          }
        })

        /* ---------- 照片（本地绘制占位图） ---------- */
        const pcs: Photo['category'][] = ['before', 'during', 'after', 'device', 'issue', 'acceptance']
        const photoCount = 3
        for (let k = 0; k < photoCount; k++) {
          const category = pcs[(pi + k) % pcs.length]!
          const blob = await makePlaceholderImage(s.name.slice(0, 10), (pi * 62 + k * 37) % 360)
          const fileId = await saveBlob(blob, `${s.name.slice(0, 8)}-${category}-${k + 1}.jpg`)
          allPhotos.push({
            id: `pho_${pi}_${k}`,
            projectId: pid,
            name: `${s.name.slice(0, 10)}_${category}_${k + 1}.jpg`,
            category,
            fileId,
            date: addDays(TODAY(), -rint(1, 70)),
            employeeId: pickOne(members.length ? members : [owner]).id,
            size: blob.size,
            createdAt: now(),
            updatedAt: now(),
          })
        }

        /* ---------- 验收 ---------- */
        const st: string = s.status
        if (st === 'completed' || st === 'accepting' || rnd() < 0.3) {
          allAcceptances.push({
            id: `acc_${pi}`,
            projectId: pid,
            type: rnd() < 0.6 ? 'internal' : 'client',
            date: addDays(TODAY(), -rint(0, 40)),
            memberIds: [owner.id, ...pickMany(members, 2).map((m) => m.id)],
            result: rnd() < 0.6 ? 'pass' : rnd() < 0.85 ? 'conditional' : 'fail',
            rectifications: rnd() < 0.5 ? ['2 号点位画面偏斜需复调', '机房标签需补齐'] : [],
            opinion: '整体施工质量符合要求，系统功能满足合同要求，同意进入试运行。',
            photoIds: allPhotos.filter((p) => p.projectId === pid).slice(0, 1).map((p) => p.id),
            attachmentIds: [],
            createdAt: now(),
            updatedAt: now(),
          })
        }

        /* ---------- 售后工单 ---------- */
        if (rnd() < 0.8) {
          allTickets.push({
            id: `tkt_${pi}`,
            code: `AS-2026-${String(pi + 1).padStart(3, '0')}`,
            projectId: pid,
            customerName: s.customer,
            contactId: projectContacts[0]?.id,
            problem: pickOne(['监控平台无法预览', '3 号点位无画面', '道闸偶尔不抬杆', '录像回放卡顿']),
            deviceId: allDevices.filter((d) => d.projectId === pid)[0]?.id,
            handlerId: pickOne(members.length ? members : [owner]).id,
            handleAt: addDays(TODAY(), -rint(0, 30)),
            result: pickOne(['已远程重启平台服务恢复', '现场更换电源适配器后正常', '调整地感灵敏度后正常']),
            materials: '电源适配器 1 个',
            cost: rint(100, 2600),
            status: rnd() < 0.4 ? 'done' : rnd() < 0.8 ? 'processing' : 'open',
            reportedAt: addDays(TODAY(), -rint(1, 45)),
            attachmentIds: [],
            createdAt: now(),
            updatedAt: now(),
          })
        }

        /* ---------- 成本 ----------
           不再按合同比例编造（P0-4）。
           改为「业务数据 → 自动推导」：日报工时 → 人工成本、设备台账 → 设备成本、
           出库流水 → 材料成本、售后工单 → 售后成本，统一由 rebuildAllAutoCosts() 生成。 */
      }

      await db.projects.bulkPut(projects)
      await db.employees.bulkPut(employees)
      await db.contacts.bulkPut(contacts)
      await db.tasks.bulkPut(allTasks)
      await db.reports.bulkPut(allReports)
      await db.devices.bulkPut(allDevices)
      await db.issues.bulkPut(allIssues)
      await db.changes.bulkPut(allChanges)
      await db.docs.bulkPut(allDocs)
      await db.photos.bulkPut(allPhotos)
      await db.acceptances.bulkPut(allAcceptances)
      await db.tickets.bulkPut(allTickets)

      /* ---------- 材料 50 条 + 出入库流水 ---------- */
      const materials: Material[] = []
      const stockTx: StockTransaction[] = []
      for (let i = 0; i < 50; i++) {
        const m = MATERIAL_SEED[i % MATERIAL_SEED.length]!
        const suffix = i >= MATERIAL_SEED.length ? ` ${String.fromCharCode(65 + Math.floor(i / MATERIAL_SEED.length) - 1)}型` : ''
        const stock = rint(0, 260)
        const safe = rint(10, 60)
        const mid = `mat_${String(i + 1).padStart(3, '0')}`
        materials.push({
          id: mid,
          code: `MAT-${String(i + 1).padStart(3, '0')}`,
          name: m[0] + suffix,
          category: m[1],
          spec: m[2],
          unit: m[3],
          brand: m[0].split(' ')[0],
          supplierId: contacts.filter((c) => c.category === 'supplier')[i % Math.max(1, contacts.filter((c) => c.category === 'supplier').length)]?.id,
          stock,
          safeStock: safe,
          unitPrice: m[4],
          projectId: rnd() < 0.4 ? projects[rint(0, projects.length - 1)]!.id : undefined,
          location: pickOne(['A 区货架', 'B 区货架', '库房二层', '工具间']),
          createdAt: now(),
          updatedAt: now(),
        })
        // 每类材料生成 2~4 条流水
        const txCount = rint(2, 4)
        for (let t = 0; t < txCount; t++) {
          const type: StockTransaction['type'] = t === 0 ? 'in' : rnd() < 0.72 ? 'out' : 'return'
          const qty = type === 'in' ? rint(20, 200) : rint(1, 30)
          stockTx.push({
            id: `stx_${i}_${t}`,
            materialId: mid,
            type,
            quantity: qty,
            unitPrice: m[4],
            projectId: type === 'in' ? undefined : projects[rint(0, projects.length - 1)]!.id,
            employeeId: employees[rint(0, employees.length - 1)]!.id,
            supplierId: type === 'in' ? contacts.filter((c) => c.category === 'supplier')[0]?.id : undefined,
            date: addDays(TODAY(), -rint(1, 110)),
            operator: employees[rint(0, employees.length - 1)]!.name,
            remark: type === 'in' ? '采购入库' : type === 'out' ? '项目领料' : '工程余料退库',
            createdAt: now(),
            updatedAt: now(),
          })
        }
      }
      await db.materials.bulkPut(materials)
      await db.stockTx.bulkPut(stockTx)

      /* ---------- 工具 15 件 + 借用记录 ---------- */
      const tools: Tool[] = []
      const loans: ToolLoan[] = []
      for (let i = 0; i < 15; i++) {
        const t = TOOL_SEED[i]!
        const tid = `tol_${String(i + 1).padStart(3, '0')}`
        const borrowed = rnd() < 0.42
        const borrowAt = addDays(TODAY(), -rint(1, 40))
        const expect = addDays(borrowAt, rint(3, 20))
        const overdue = borrowed && dayjs(expect).isBefore(dayjs())
        tools.push({
          id: tid,
          code: `TOL-${String(i + 1).padStart(3, '0')}`,
          name: t[0],
          brand: t[1],
          model: t[2],
          category: t[3],
          purchaseDate: addDays(TODAY(), -rint(120, 1500)),
          price: rint(300, 18000),
          status: borrowed ? 'borrowed' : rnd() < 0.9 ? 'available' : 'repair',
          keeperId: employees[rint(0, employees.length - 1)]!.id,
          location: '工具库 A 柜',
          createdAt: now(),
          updatedAt: now(),
        })
        if (borrowed) {
          loans.push({
            id: `lon_${i}`,
            toolId: tid,
            employeeId: employees[rint(0, employees.length - 1)]!.id,
            projectId: projects[rint(0, projects.length - 1)]!.id,
            borrowAt,
            expectReturnAt: expect,
            actualReturnAt: undefined,
            status: overdue ? 'overdue' : 'borrowed',
            createdAt: now(),
            updatedAt: now(),
          })
        } else if (rnd() < 0.7) {
          const ba = addDays(TODAY(), -rint(20, 90))
          loans.push({
            id: `lon_h_${i}`,
            toolId: tid,
            employeeId: employees[rint(0, employees.length - 1)]!.id,
            projectId: projects[rint(0, projects.length - 1)]!.id,
            borrowAt: ba,
            expectReturnAt: addDays(ba, rint(3, 15)),
            actualReturnAt: addDays(ba, rint(3, 18)),
            status: 'returned',
            createdAt: now(),
            updatedAt: now(),
          })
        }
      }
      await db.tools.bulkPut(tools)
      await db.toolLoans.bulkPut(loans)

      /* ---------- v2：客户 / 合同 / 回款 / BOM / 施工量 / 风险（全部从业务数据派生） ---------- */
      const customers: Customer[] = []
      const contracts: Contract[] = []
      const payments: Payment[] = []
      const bomItems: BomItem[] = []
      const workQty: WorkQuantity[] = []
      const riskItems: Risk[] = []
      const custId = new Map<string, string>()

      for (const p of projects) {
        if (custId.has(p.customer)) continue
        const cid = `cus_${String(custId.size + 1).padStart(3, '0')}`
        custId.set(p.customer, cid)
        customers.push({
          id: cid,
          name: p.customer,
          industry: pickOne(['制造业', '教育', '医疗', '地产', '政府机关', '物流', '商业综合体']),
          address: p.address,
          contactIds: [],
          ownerId: p.ownerId,
          createdAt: now(),
          updatedAt: now(),
        })
      }

      projects.forEach((p, pi) => {
        const cid = `con_${String(pi + 1).padStart(3, '0')}`
        contracts.push({
          id: cid,
          projectId: p.id,
          code: `HT-${p.code}`,
          name: `${p.name} 施工合同`,
          customerId: custId.get(p.customer),
          customerName: p.customer,
          amount: p.contractAmount,
          signDate: addDays(p.startDate, -rint(3, 20)),
          startDate: p.startDate,
          endDate: p.endDate,
          status: p.status === 'completed' ? 'settled' : 'executing',
          paymentTerms: '预付 30% / 进度款 60% / 质保金 10%',
          warrantyMonths: 24,
          attachmentIds: [],
          createdAt: now(),
          updatedAt: now(),
        })
        const span = dayjs(p.endDate).diff(dayjs(p.startDate), 'day')
        ;(
          [
            ['advance', 0.3],
            ['progress', 0.6],
            ['warranty', 0.1],
          ] as [Payment['kind'], number][]
        ).forEach(([kind, ratio], ki) => {
          const amount = n2(p.contractAmount * ratio)
          const planDate = addDays(p.startDate, Math.round(span * (ki === 0 ? 0 : ki === 1 ? 0.6 : 1)))
          const done = p.status === 'completed' || kind === 'advance' || (kind === 'progress' && (p.progress ?? 0) > 55)
          payments.push({
            id: `pay_${pi}_${ki}`,
            contractId: cid,
            projectId: p.id,
            kind,
            amount,
            received: done ? amount : 0,
            planDate,
            receivedAt: done ? addDays(planDate, rint(-3, 12)) : undefined,
            invoiceNo: done ? `FP${String(rint(100000, 999999))}` : undefined,
            createdAt: now(),
            updatedAt: now(),
          })
        })
      })

      /* BOM：设备台账 + 项目材料 汇总成计划清单，「四率」全靠它算 */
      let bomSeq = 0
      for (const p of projects) {
        const byName = new Map<string, Device[]>()
        for (const d of allDevices.filter((d) => d.projectId === p.id)) {
          const k = `${d.name}|${d.model ?? ''}`
          const arr = byName.get(k) ?? []
          arr.push(d)
          byName.set(k, arr)
        }
        for (const [, arr] of byName) {
          const d0 = arr[0]!
          const inSet = (set: string[]) => arr.filter((d) => set.includes(d.status)).length
          bomItems.push({
            id: `bom_${String(++bomSeq).padStart(4, '0')}`,
            projectId: p.id,
            kind: 'device',
            name: d0.name,
            brand: d0.brand,
            model: d0.model,
            unit: '台',
            planQty: arr.length + rint(0, Math.max(2, Math.ceil(arr.length * 0.3))),
            planPrice: d0.price || 0,
            arrivedQty: inSet(['arrived', 'configured', 'installed', 'debugging', 'accepted']),
            installedQty: inSet(['installed', 'debugging', 'accepted']),
            debuggedQty: inSet(['debugging', 'accepted']),
            acceptedQty: inSet(['accepted']),
            critical: rnd() < 0.3,
            createdAt: now(),
            updatedAt: now(),
          })
        }
        for (const m of materials.filter((m) => m.projectId === p.id).slice(0, 3)) {
          bomItems.push({
            id: `bom_${String(++bomSeq).padStart(4, '0')}`,
            projectId: p.id,
            kind: 'material',
            name: m.name,
            spec: m.spec,
            unit: m.unit,
            planQty: m.planQty ?? rint(20, 260),
            planPrice: m.unitPrice,
            arrivedQty: 0,
            installedQty: 0,
            debuggedQty: 0,
            acceptedQty: 0,
            materialId: m.id,
            critical: false,
            createdAt: now(),
            updatedAt: now(),
          })
        }
      }

      /* 施工量：日报 + BOM → 结构化完成量（P0-9 的核心场景） */
      let wqSeq = 0
      for (const r of allReports) {
        if (!r.projectId || rnd() > 0.45) continue
        const pool = bomItems.filter((b) => b.projectId === r.projectId && b.kind === 'device')
        if (!pool.length) continue
        const b = pickOne(pool)
        workQty.push({
          id: `wq_${String(++wqSeq).padStart(4, '0')}`,
          projectId: r.projectId,
          reportId: r.id,
          employeeId: r.employeeId,
          date: r.date,
          bomItemId: b.id,
          target: b.name,
          unit: b.unit,
          quantity: rint(1, 12),
          taskId: r.taskIds?.[0],
          location: r.location,
          createdAt: now(),
          updatedAt: now(),
        })
      }

      const RISK_TITLES = ['材料涨价', '甲方需求变更频繁', '关键设备交期延迟', '现场交叉施工冲突', '施工人员不足', '验收标准未明确']
      projects.forEach((p, pi) => {
        for (let i = 0; i < rint(0, 3); i++) {
          riskItems.push({
            id: `rk_${pi}_${i}`,
            projectId: p.id,
            title: pickOne(RISK_TITLES),
            category: pickOne(['schedule', 'cost', 'quality', 'safety', 'contract', 'other']),
            level: pickOne(['low', 'medium', 'high', 'severe']),
            status: pickOne(['open', 'mitigating', 'closed']),
            ownerId: p.ownerId,
            foundAt: addDays(p.startDate, rint(0, 30)),
            measure: '加强现场协调，每周跟踪闭环',
            dueDate: addDays(TODAY(), rint(-10, 40)),
            createdAt: now(),
            updatedAt: now(),
          })
        }
      })

      await db.customers.bulkPut(customers)
      await db.contracts.bulkPut(contracts)
      await db.payments.bulkPut(payments)
      await db.bomItems.bulkPut(bomItems)
      await db.workQty.bulkPut(workQty)
      await db.risks.bulkPut(riskItems)

      /* 预算成本：计划值，可以预置；实际成本一律由业务数据推导 */
      for (const p of projects) {
        if (!p.budgetCost) p.budgetCost = Math.round(p.contractAmount * (0.72 + rnd() * 0.14))
      }
      await db.projects.bulkPut(projects)

      /* 成本与进度全部重算，杜绝「假利润 / 假进度」 */
      await rebuildAllAutoCosts()
      for (const p of projects) await recalcProjectProgress(p.id)
}

/** 计算项目的自动统计信息（供概况卡使用） */
export function summarizeProjectCost(costs: ProjectCost[]) {
  const byCat = costs.reduce<Record<string, number>>((acc, c) => {
    acc[c.category] = (acc[c.category] ?? 0) + c.amount
    return acc
  }, {})
  const total = Object.values(byCat).reduce((a, b) => a + b, 0)
  return { byCat, total: n2(total) }
}
