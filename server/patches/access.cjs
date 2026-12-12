'use strict'
/**
 * 补丁：项目级数据隔离 + 角色模板
 *
 * 现状：dist 内置「模块级 view/edit + 本人数据」约束（auth/http.ts），
 *       但员工能看到全部项目的数据，没有项目维度隔离。
 *
 * 本补丁只作用于 role === 'worker' 的会话，admin 完全不受影响：
 *   1) 项目范围表 access_scopes：mode = 'all' | 'projects'
 *   2) 列表响应按 projectId 过滤；详情/写入越权返回 403
 *   3) 聚合响应里带 projectId 的数组同样过滤（计数类标量保持全局）
 *   4) 角色模板：项目经理/技术负责人/施工员/资料员/采购库管/只读查看
 *   5) 管理接口：/api/v1/access/*
 *
 * 回滚：删除 patches/access.cjs 或把它从 boot.cjs 的补丁列表移除后重启。
 */

const path = require('node:path')

/* ---------------- 角色模板 ---------------- */
const ROLES = {
  pm: {
    label: '项目经理',
    desc: '看全部模块；可管项目、任务、成本、合同、采购',
    view: ['dashboard', 'project', 'survey', 'delay', 'task', 'report', 'employee', 'material', 'device', 'tool',
      'contact', 'customer', 'contract', 'purchase', 'issue', 'change', 'photo', 'document', 'acceptance',
      'aftersale', 'cost', 'analytics', 'reportsCenter', 'risk', 'todo'],
    edit: ['project', 'survey', 'task', 'report', 'issue', 'change', 'acceptance', 'cost', 'contract', 'purchase',
      'delay', 'risk', 'photo', 'document', 'todo'],
  },
  tech: {
    label: '技术负责人',
    desc: '看全部模块；可改任务、日报、问题、变更、资料、验收',
    view: ['dashboard', 'project', 'survey', 'delay', 'task', 'report', 'material', 'device', 'tool', 'issue',
      'change', 'photo', 'document', 'acceptance', 'risk', 'todo', 'analytics'],
    edit: ['task', 'report', 'issue', 'change', 'document', 'acceptance', 'photo', 'risk'],
  },
  foreman: {
    label: '施工员',
    desc: '只看现场相关；可报日报、改进度、传照片、提问题',
    view: ['dashboard', 'project', 'task', 'report', 'material', 'tool', 'photo', 'issue', 'todo', 'document'],
    edit: ['task', 'report', 'photo', 'issue'],
  },
  doc: {
    label: '资料员',
    desc: '看资料/验收/合同；可整理资料、登记验收',
    view: ['dashboard', 'project', 'task', 'report', 'photo', 'document', 'acceptance', 'customer', 'contract', 'todo'],
    edit: ['report', 'photo', 'document', 'acceptance'],
  },
  purchaser: {
    label: '采购库管',
    desc: '看物资/采购/成本；可管材料出库、采购单',
    view: ['dashboard', 'project', 'material', 'device', 'tool', 'purchase', 'contract', 'cost', 'todo'],
    edit: ['material', 'device', 'tool', 'purchase'],
  },
  boss: {
    label: '只读查看',
    desc: '可看全部业务数据（含成本、报表），不能修改',
    view: ['dashboard', 'project', 'survey', 'delay', 'task', 'report', 'employee', 'material', 'device', 'tool',
      'contact', 'customer', 'contract', 'purchase', 'issue', 'change', 'photo', 'document', 'acceptance',
      'aftersale', 'cost', 'analytics', 'reportsCenter', 'risk', 'todo'],
    edit: [],
  },
}

/* ---------------- 工具 ---------------- */
const DATA_DIR = process.env.PROJECTOS_DATA_DIR || '/var/lib/projectos'
const AUTH_DB = path.join(DATA_DIR, 'auth.db')

function openAuth() {
  const Database = require('/opt/projectos/server/node_modules/better-sqlite3')
  return new Database(AUTH_DB)
}

function parseIds(text) {
  try {
    const arr = JSON.parse(text || '[]')
    return Array.isArray(arr) ? arr.map(String) : []
  } catch {
    return []
  }
}

function ensureTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS access_scopes (
    employeeId TEXT PRIMARY KEY,
    mode TEXT NOT NULL DEFAULT 'all',
    projectIds TEXT NOT NULL DEFAULT '[]',
    updatedAt INTEGER NOT NULL
  )`)
}

/* 范围缓存：employeeId -> { mode, ids:Set, at } */
const scopeCache = new Map()
const SCOPE_TTL = 30000

function readScope(db, employeeId) {
  const hit = scopeCache.get(employeeId)
  if (hit && Date.now() - hit.at < SCOPE_TTL) return hit
  let row
  try {
    row = db.prepare('SELECT mode, projectIds FROM access_scopes WHERE employeeId = ?').get(employeeId)
  } catch {
    row = null
  }
  const rec = {
    mode: row && row.mode === 'projects' ? 'projects' : 'all',
    ids: new Set(row ? parseIds(row.projectIds) : []),
    at: Date.now(),
  }
  scopeCache.set(employeeId, rec)
  return rec
}

function invalidateScope(employeeId) {
  scopeCache.delete(employeeId)
}

/* 表是否含 projectId 列（带缓存） */
const colCache = new Map()
function hasProjectColumn(db, table) {
  if (!table) return false
  const key = db.name + ':' + table
  if (colCache.has(key)) return colCache.get(key)
  let has = false
  try {
    const cols = db.prepare('PRAGMA table_info("' + table + '")').all()
    has = cols.some((c) => c.name === 'projectId')
  } catch {
    has = false
  }
  colCache.set(key, has)
  return has
}

/* 通用资源名 -> 表名 */
const TABLE_OF = {
  projects: 'projects', tasks: 'tasks', reports: 'reports', surveys: 'surveys', delays: 'delays',
  issues: 'issues', changes: 'changes', acceptances: 'acceptances', costs: 'costs', risks: 'risks',
  materials: 'materials', devices: 'devices', tools: 'tools', photos: 'photos', docs: 'docs',
  contracts: 'contracts', payments: 'payments', customers: 'customers', contacts: 'contacts',
  employees: 'employees', 'order-items': 'orderItems', 'bom-items': 'bomItems', orders: 'orders',
  'work-qty': 'workQty', 'work-records': 'workRecords', 'progress-logs': 'progressLogs',
  tickets: 'tickets', 'tool-loans': 'toolLoans', 'stock-tx': 'stockTx',
}

function allowedIds(scope) {
  return scope.mode === 'projects' ? scope.ids : null
}

function filterRows(list, allow) {
  if (!Array.isArray(list) || !allow) return list
  return list.filter((row) => {
    if (!row || typeof row !== 'object') return true
    if (row.projectId === undefined || row.projectId === null || row.projectId === '') {
      // 项目本身用 id 判断
      if (row.id && typeof row.name === 'string' && row.status !== undefined && row.projectId === undefined && row.ownerId !== undefined) {
        return allow.has(String(row.id))
      }
      return true
    }
    return allow.has(String(row.projectId))
  })
}

/* 深过滤：任何「对象数组里出现 projectId」的列表都按范围裁剪 */
function deepFilter(node, allow, depth) {
  if (depth > 4 || node === null || typeof node !== 'object') return node
  if (Array.isArray(node)) {
    const hasProject = node.some((x) => x && typeof x === 'object' && x.projectId !== undefined)
    const arr = hasProject ? filterRows(node, allow) : node
    return arr.map((x) => deepFilter(x, allow, depth + 1))
  }
  for (const k of Object.keys(node)) node[k] = deepFilter(node[k], allow, depth + 1)
  return node
}

module.exports = async function accessPatch(app) {
  /* 建表（每个工作区各一张，失败不影响启动，路由里还会兜底建表） */
  try {
    const ws = app.workspaceStore.resolve('legacy')
    ensureTable(ws.db)
  } catch (e) {
    app.log.warn({ err: e.message }, '[access] 预建表失败，将在首次请求时创建')
  }

  /* ---------- 前置校验：详情越权、写入越权 ---------- */
  app.addHook('preHandler', async (request, reply) => {
    const session = request.session
    if (!session || session.role !== 'worker' || !session.employeeId) return
    if (!request.workspace) return
    const scope = readScope(request.workspace.db, session.employeeId)
    const allow = allowedIds(scope)
    if (!allow) return

    const pathname = request.url.split('?')[0]
    if (!pathname.startsWith('/api/v1/')) return
    const parts = pathname.split('/').filter(Boolean) // api v1 resource id ...
    const resource = parts[2] || ''
    const id = parts[3]

    // 项目详情
    if (resource === 'projects' && id && !allow.has(id)) {
      reply.code(403).send({ error: { code: 'PROJECT_SCOPE_FORBIDDEN', message: '无权访问该项目', requestId: request.id } })
      return
    }

    const isWrite = request.method !== 'GET' && request.method !== 'HEAD' && request.method !== 'OPTIONS'
    const body = (request.body || {})

    // 写操作：目标项目必须在范围内
    if (isWrite && body && typeof body === 'object' && body.projectId) {
      if (!allow.has(String(body.projectId))) {
        reply.code(403).send({ error: { code: 'PROJECT_SCOPE_FORBIDDEN', message: '无权操作该项目的数据', requestId: request.id } })
        return
      }
    }

    // 详情读取 / 修改 / 删除：查行所属项目
    if (id && resource !== 'projects' && (request.method === 'GET' || isWrite)) {
      const table = TABLE_OF[resource]
      if (table && hasProjectColumn(request.workspace.db, table)) {
        let row
        try {
          row = request.workspace.db.prepare('SELECT projectId FROM "' + table + '" WHERE id = ?').get(id)
        } catch {
          row = null
        }
        if (row && row.projectId && !allow.has(String(row.projectId))) {
          reply.code(403).send({ error: { code: 'PROJECT_SCOPE_FORBIDDEN', message: '无权访问该项目的数据', requestId: request.id } })
          return
        }
      }
    }
  })

  /* ---------- 响应裁剪：列表与聚合 ---------- */
  app.addHook('onSend', async (request, reply, payload) => {
    const session = request.session
    if (!session || session.role !== 'worker' || !session.employeeId) return payload
    if (request.method !== 'GET') return payload
    if (!request.workspace) return payload
    const scope = readScope(request.workspace.db, session.employeeId)
    const allow = allowedIds(scope)
    if (!allow) return payload
    if (typeof payload !== 'string' || payload.length < 2) return payload
    if (reply.getHeader('content-type') && !String(reply.getHeader('content-type')).includes('json')) return payload
    if (payload[0] !== '{' && payload[0] !== '[') return payload

    let json
    try {
      json = JSON.parse(payload)
    } catch {
      return payload
    }
    const filtered = deepFilter(json, allow, 0)
    // 项目列表本身没有 projectId，按 id 单独裁剪
    const pathname = request.url.split('?')[0]
    if (pathname === '/api/v1/projects') {
      const holders = [filtered, filtered && filtered.data].filter(Boolean)
      for (const holder of holders) {
        if (Array.isArray(holder.items)) holder.items = holder.items.filter((p) => p && allow.has(String(p.id)))
        if (Array.isArray(holder.data)) holder.data = holder.data.filter((p) => p && allow.has(String(p.id)))
      }
    }
    try {
      return JSON.stringify(filtered)
    } catch {
      return payload
    }
  })

  /* ---------- 管理接口（仅 admin） ---------- */
  const adminGuard = (request, reply) => {
    if (request.session?.role !== 'admin' || !request.workspace) {
      reply.code(403).send({ error: { code: 'ROLE_FORBIDDEN', message: '只有管理员可以管理权限', requestId: request.id } })
      return false
    }
    return true
  }

  app.get('/api/v1/access/roles', async (request, reply) => {
    if (!adminGuard(request, reply)) return
    return {
      data: Object.keys(ROLES).map((key) => ({
        key,
        label: ROLES[key].label,
        desc: ROLES[key].desc,
        view: ROLES[key].view,
        edit: ROLES[key].edit,
      })),
    }
  })

  app.get('/api/v1/access/accounts', async (request, reply) => {
    if (!adminGuard(request, reply)) return
    const db = request.workspace.db
    ensureTable(db)
    const employees = db.prepare('SELECT id, name, department, position, status FROM employees WHERE deletedAt IS NULL ORDER BY createdAt').all()
    let accounts = []
    let authDb
    try {
      authDb = openAuth()
      accounts = authDb.prepare('SELECT employeeId, username, enabled, passwordVerifier, activationHash, permissions FROM employee_accounts WHERE workspaceId = ?').all(request.workspace.id)
    } catch (e) {
      accounts = []
    } finally {
      if (authDb) authDb.close()
    }
    const scopes = db.prepare('SELECT employeeId, mode, projectIds FROM access_scopes').all()
    const projects = db.prepare('SELECT id, name, status FROM projects WHERE deletedAt IS NULL').all()
    const accMap = new Map(accounts.map((a) => [a.employeeId, a]))
    const scopeMap = new Map(scopes.map((s) => [s.employeeId, s]))
    return {
      data: {
        projects: projects.map((p) => ({ id: p.id, name: p.name, status: p.status })),
        employees: employees.map((e) => {
          const acc = accMap.get(e.id)
          const sc = scopeMap.get(e.id)
          let permissions = null
          try { permissions = acc && acc.permissions ? JSON.parse(acc.permissions) : null } catch { permissions = null }
          return {
            employeeId: e.id,
            name: e.name,
            department: e.department || '',
            position: e.position || '',
            status: e.status || 'active',
            account: acc
              ? { username: acc.username, enabled: Boolean(acc.enabled), needsActivation: Boolean(acc.activationHash), hasPassword: Boolean(acc.passwordVerifier) }
              : null,
            permissions,
            scope: sc ? { mode: sc.mode, projectIds: parseIds(sc.projectIds) } : { mode: 'all', projectIds: [] },
          }
        }),
      },
    }
  })

  app.post('/api/v1/access/scope', async (request, reply) => {
    if (!adminGuard(request, reply)) return
    const body = request.body || {}
    const employeeId = String(body.employeeId || '')
    const mode = body.mode === 'projects' ? 'projects' : 'all'
    const projectIds = Array.isArray(body.projectIds) ? body.projectIds.map(String) : []
    if (!employeeId) {
      reply.code(400)
      return { error: { code: 'VALIDATION_FAILED', message: '缺少员工编号', requestId: request.id } }
    }
    if (mode === 'projects' && projectIds.length === 0) {
      reply.code(400)
      return { error: { code: 'VALIDATION_FAILED', message: '限定项目时至少要选一个项目', requestId: request.id } }
    }
    const db = request.workspace.db
    ensureTable(db)
    db.prepare('INSERT INTO access_scopes (employeeId, mode, projectIds, updatedAt) VALUES (?,?,?,?) ON CONFLICT(employeeId) DO UPDATE SET mode = excluded.mode, projectIds = excluded.projectIds, updatedAt = excluded.updatedAt')
      .run(employeeId, mode, JSON.stringify(projectIds), Date.now())
    invalidateScope(employeeId)
    return { data: { employeeId, mode, projectIds } }
  })

  app.post('/api/v1/access/apply-role', async (request, reply) => {
    if (!adminGuard(request, reply)) return
    const body = request.body || {}
    const employeeId = String(body.employeeId || '')
    const roleKey = String(body.role || '')
    const role = ROLES[roleKey]
    if (!employeeId || !role) {
      reply.code(400)
      return { error: { code: 'VALIDATION_FAILED', message: '员工编号或角色不正确', requestId: request.id } }
    }
    let authDb
    try {
      authDb = openAuth()
      const acc = authDb.prepare('SELECT id FROM employee_accounts WHERE workspaceId = ? AND employeeId = ?').get(request.workspace.id, employeeId)
      if (!acc) {
        reply.code(404)
        return { error: { code: 'ACCOUNT_NOT_FOUND', message: '该员工还没有登录账号，请先生成账号', requestId: request.id } }
      }
      const permissions = JSON.stringify({ view: role.view, edit: role.edit })
      authDb.prepare('UPDATE employee_accounts SET permissions = ?, updatedAt = ? WHERE id = ?').run(permissions, Date.now(), acc.id)
    } finally {
      if (authDb) authDb.close()
    }
    // 项目范围：显式传入则写，未传保持原样
    if (body.mode === 'all' || body.mode === 'projects') {
      const db = request.workspace.db
      ensureTable(db)
      const ids = body.mode === 'projects' && Array.isArray(body.projectIds) ? body.projectIds.map(String) : []
      db.prepare('INSERT INTO access_scopes (employeeId, mode, projectIds, updatedAt) VALUES (?,?,?,?) ON CONFLICT(employeeId) DO UPDATE SET mode = excluded.mode, projectIds = excluded.projectIds, updatedAt = excluded.updatedAt')
        .run(employeeId, body.mode, JSON.stringify(ids), Date.now())
      invalidateScope(employeeId)
    }
    return { data: { employeeId, role: roleKey, view: role.view, edit: role.edit } }
  })

  app.log.info('[access] 项目级隔离与角色模板补丁已装载')
}