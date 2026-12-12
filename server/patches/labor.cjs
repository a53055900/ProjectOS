/**
 * 人工成本落账（服务端单一写入口）
 *
 * 背景：人工成本原先由前端在「日报保存」后调用 POST /api/v1/costs 写入，
 * 一线员工没有成本模块的编辑权限，这条写入会被 MODULE_EDIT_FORBIDDEN 拦下，
 * 连带把整页渲染打崩。改成服务端在日报落库成功后统一记账：
 *   - 谁提交日报都记账，且只有一处写，避免双重计费
 *   - 日报删除 / 工时改为 0 → 冲销这条自动成本
 *
 * 字段约定与前端 automation 一致：sourceType='report'、sourceId=日报 id、origin='auto'。
 */
module.exports = async function patch(app) {
  const nowIso = () => new Date().toISOString()
  const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100

  function syncLabor(db, reportId) {
    if (!db || !reportId) return null
    let report = null
    try {
      report = db.prepare('SELECT * FROM reports WHERE id=?').get(reportId) || null
    } catch {
      return null
    }
    let existing = null
    try {
      existing = db.prepare('SELECT * FROM costs WHERE "sourceType"=? AND "sourceId"=?').get('report', reportId) || null
    } catch {
      existing = null
    }

    const hours = Number(report && report.hours) || 0
    const alive = Boolean(report) && !report.deletedAt && hours > 0 && Boolean(report.projectId)

    if (!alive) {
      if (existing && !existing.deletedAt) {
        db.prepare('UPDATE costs SET "deletedAt"=?, "updatedAt"=? WHERE id=?').run(nowIso(), nowIso(), existing.id)
        return { action: 'revert', id: existing.id }
      }
      return null
    }

    let empName = ''
    let rate = 0
    try {
      const emp = db.prepare('SELECT name, "hourRate" FROM employees WHERE id=?').get(report.employeeId)
      if (emp) {
        empName = emp.name || ''
        rate = Number(emp.hourRate) || 0
      }
    } catch {
      /* 员工表不可用则退回项目单价 */
    }
    if (!rate) {
      try {
        const prj = db.prepare('SELECT "hourRate" FROM projects WHERE id=?').get(report.projectId)
        rate = Number(prj && prj.hourRate) || 0
      } catch {
        rate = 0
      }
    }

    const amount = round2(hours * rate)
    const title = `人工 · ${empName || '现场人员'} ${report.date || ''}`.replace(/\s+$/, '')
    const remark = `${hours}h × ¥${rate}`

    if (existing) {
      db.prepare(
        'UPDATE costs SET category=?, amount=?, date=?, title=?, remark=?, "projectId"=?, "deletedAt"=NULL, "updatedAt"=? WHERE id=?',
      ).run('labor', amount, report.date || null, title, remark, report.projectId, nowIso(), existing.id)
      return { action: 'update', id: existing.id }
    }

    const id = `cost_report_${reportId}`
    db.prepare(
      'INSERT INTO costs (id, "projectId", category, amount, date, title, remark, "sourceId", "sourceType", origin, "createdAt", "updatedAt") VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    ).run(id, report.projectId, 'labor', amount, report.date || null, title, remark, reportId, 'report', 'auto', nowIso(), nowIso())
    return { action: 'create', id }
  }

  app.addHook('onResponse', async (request, reply) => {
    if (reply.statusCode < 200 || reply.statusCode >= 300) return
    const method = request.method
    if (method !== 'POST' && method !== 'PATCH' && method !== 'DELETE') return
    const pathname = String(request.routerPath || request.url || '').split('?')[0]
    if (!/^\/api\/v1\/reports(\/|$)/.test(pathname)) return
    const db = request.workspace && request.workspace.db
    if (!db) return

    let reportId = ''
    if (method === 'POST') {
      const body = (request.body || {})
      reportId = String(body.id || '')
      if (!reportId) {
        try {
          const payload = typeof reply.payload === 'string' ? JSON.parse(reply.payload) : reply.payload
          reportId = String((payload && payload.data && payload.data.id) || '')
        } catch {
          reportId = ''
        }
      }
    } else {
      reportId = String(pathname.split('/')[4] || '')
    }
    if (!reportId) return
    try {
      const r = syncLabor(db, reportId)
      if (r) app.log.info({ report: reportId, ...r }, '[labor] 人工成本已同步')
    } catch (e) {
      app.log.warn({ err: e && e.message }, '[labor] 人工成本同步失败')
    }
  })

  app.log.info('[labor] 日报→人工成本服务端记账已启用')
}