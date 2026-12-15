import { db } from '@/database'
import type { Contact, Device, Material, Project, Task } from '@/models'

export type SearchKind = 'project' | 'task' | 'device' | 'material' | 'tool' | 'contact' | 'issue' | 'doc' | 'employee'

export interface SearchResult {
  kind: SearchKind
  id: string
  title: string
  subtitle: string
  meta?: string
  projectId?: string
  route: string
  /** 命中字段说明，如 "IP 地址" */
  matched?: string
}

/** 全局搜索：支持项目 / 任务 / 设备 / IP / 材料 / 工具 / 联系人 / 问题 / 资料 / 人员 */
export async function globalSearch(keyword: string, limit = 30): Promise<SearchResult[]> {
  const k = keyword.trim().toLowerCase()
  if (!k) return []
  const out: SearchResult[] = []

  const [projects, tasks, devices, materials, tools, contacts, issues, docs, employees] = await Promise.all([
    db.projects.toArray(),
    db.tasks.toArray(),
    db.devices.toArray(),
    db.materials.toArray(),
    db.tools.toArray(),
    db.contacts.toArray(),
    db.issues.toArray(),
    db.docs.toArray(),
    db.employees.toArray(),
  ])

  const pmap = new Map(projects.map((p) => [p.id, p]))
  const emap = new Map(employees.map((e) => [e.id, e]))
  const projName = (id?: string) => (id ? pmap.get(id)?.name ?? '—' : '—')
  const empName = (id?: string) => (id ? emap.get(id)?.name ?? '—' : '—')

  const hit = (...vals: (string | undefined)[]) => vals.some((v) => (v ?? '').toLowerCase().includes(k))

  projects.forEach((p: Project) => {
    if (hit(p.name, p.customer, p.code, p.address, p.contractor))
      out.push({
        kind: 'project',
        id: p.id,
        title: p.name,
        subtitle: `${p.customer} · ${p.address}`,
        meta: `进度 ${p.progress}% · ${p.code}`,
        projectId: p.id,
        route: `/projects/${p.id}`,
        matched: hit(p.customer) ? '客户单位' : hit(p.code) ? '项目编号' : '项目名称',
      })
  })

  devices.forEach((d: Device) => {
    const m = hit(d.ip) ? 'IP 地址' : hit(d.mac) ? 'MAC' : hit(d.serial) ? '序列号' : hit(d.name, d.model) ? '设备型号' : undefined
    if (!m) return
    out.push({
      kind: 'device',
      id: d.id,
      title: d.name,
      subtitle: `${d.brand} ${d.model} · ${d.location ?? '未指定位置'}`,
      meta: `IP ${d.ip ?? '—'} · ${projName(d.projectId)}`,
      projectId: d.projectId,
      route: d.projectId ? `/projects/${d.projectId}?tab=device` : '/devices',
      matched: m,
    })
  })

  tasks.forEach((t: Task) => {
    if (hit(t.name, t.description))
      out.push({
        kind: 'task',
        id: t.id,
        title: t.name,
        subtitle: `${projName(t.projectId)} · 负责人 ${empName(t.ownerId)}`,
        meta: `进度 ${t.progress}% · 截止 ${t.dueDate}`,
        projectId: t.projectId,
        route: `/projects/${t.projectId}?tab=task`,
        matched: '任务名称',
      })
  })

  materials.forEach((m: Material) => {
    if (hit(m.name, m.code, m.spec, m.brand))
      out.push({
        kind: 'material',
        id: m.id,
        title: m.name,
        subtitle: `${m.category} · ${m.spec ?? ''}`,
        meta: `库存 ${m.stock}${m.unit} · ¥${m.unitPrice}`,
        route: '/materials',
        matched: '材料',
      })
  })

  tools.forEach((t) => {
    if (hit(t.name, t.code, t.model, t.brand))
      out.push({
        kind: 'tool',
        id: t.id,
        title: t.name,
        subtitle: `${t.brand ?? ''} ${t.model ?? ''} · ${t.category}`,
        meta: t.status === 'borrowed' ? '已借出' : '在库',
        route: '/tools',
        matched: '工具',
      })
  })

  contacts.forEach((c: Contact) => {
    if (hit(c.name, c.company, c.phone, c.position))
      out.push({
        kind: 'contact',
        id: c.id,
        title: c.name,
        subtitle: `${c.company ?? '—'} · ${c.position ?? ''}`,
        meta: c.phone,
        route: '/contacts',
        matched: hit(c.phone) ? '电话' : '联系人',
      })
  })

  issues.forEach((i) => {
    if (hit(i.title, i.description))
      out.push({
        kind: 'issue',
        id: i.id,
        title: i.title,
        subtitle: projName(i.projectId),
        meta: `发现 ${i.foundAt} · ${empName(i.finderId)}`,
        projectId: i.projectId,
        route: `/projects/${i.projectId}?tab=issue`,
        matched: '问题',
      })
  })

  docs.forEach((d) => {
    if (hit(d.name))
      out.push({
        kind: 'doc',
        id: d.id,
        title: d.name,
        subtitle: projName(d.projectId),
        meta: d.uploadedAt,
        projectId: d.projectId,
        route: `/projects/${d.projectId}?tab=doc`,
        matched: '资料',
      })
  })

  employees.forEach((e) => {
    if (hit(e.name, e.phone, e.position, e.skill))
      out.push({
        kind: 'employee',
        id: e.id,
        title: e.name,
        subtitle: `${e.department} · ${e.position}`,
        meta: `${e.phone} · ${e.skill}`,
        route: `/employees/${e.id}`,
        matched: '人员',
      })
  })

  return out.slice(0, limit)
}
