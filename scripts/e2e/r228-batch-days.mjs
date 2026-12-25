/**
 * r228 批量记工日验收：
 *  1. 顶部出现「批量记工日」（有人按工日结算才出现）
 *  2. 弹窗列出所有按工日的人，选项目+日期，填天数逐行出钱，底部汇总
 *  3. 「全填 1 天」一次填满
 *  4. 保存后每人一条独立流水，账本累计工日与金额对得上
 *  5. 桌面 1440×950 + 手机 390×844
 */
import fs from 'node:fs'
import { open, sleep } from './harness.mjs'

const OUT = process.env.OUT || '/tmp/r228'
fs.mkdirSync(OUT, { recursive: true })
const log = []
const rec = (k, v) => {
  log.push({ k, v })
  console.log(k, '=>', typeof v === 'string' ? v.slice(0, 700) : JSON.stringify(v).slice(0, 700))
}

/** 3 个按工日的人（单价不同）+ 1 个按进度的人（不该出现在批量表里） */
const SEED = `(async () => {
  const j = (r) => r.json().then((x) => x.data ?? x)
  const s = await j(await fetch('/api/v1/auth/session', { credentials: 'include' }))
  const wss = await j(await fetch('/api/v1/workspaces', { credentials: 'include' }))
  const ws = (Array.isArray(wss) ? wss[0] : (wss.items || [])[0])?.id
  const H = { 'content-type': 'application/json', 'x-projectos-csrf': s.csrfToken, 'x-projectos-workspace': ws }
  const post = (p, b) => fetch(p, { method: 'POST', credentials: 'include', headers: H, body: JSON.stringify(b) })
  const prjA = crypto.randomUUID()
  const out = {}
  out.prjA = (await post('/api/v1/projects', { id: prjA, name: '哈尔滨松北道闸工程', code: 'PRJ-A', customer: '松北建设', status: 'active', progress: 20 })).status
  const mk = (name, kind, trade, mode, price) => post('/api/v1/subcontractors', {
    id: crypto.randomUUID(), name, kind, trade, projectId: prjA, settleMode: mode, unitPrice: price,
    contractAmount: 0, startDate: '2026-12-01', status: '合作中'
  }).then(r => r.status)
  out.w1 = await mk('王建国', '个人', '综合布线', '按工日', 320)
  out.w2 = await mk('李海涛', '个人', '监控安装', '按工日', 350)
  out.w3 = await mk('赵大勇', '个人', '光缆熔接', '按工日', 400)
  out.w4 = await mk('周班组', '班组', '桥架', '按进度', 0)
  out.ws = ws
  return JSON.stringify(out)
})()`

const SHEET = `[...document.querySelectorAll('.glass-sheet')].filter(__h.vis).find(e=>(e.innerText||'').includes('批量记工日'))||null`
const NUM = (i, val) => `(()=>{const d=${SHEET};if(!d)return 'NOSHEET';
  const e=[...d.querySelectorAll('input[type=number]')].filter(__h.vis)[${i}];
  if(!e)return 'NOIDX:${i}';__h.set(e,${JSON.stringify(val)});return 'OK'})()`
const CLICK = (t) => `(()=>{const d=${SHEET};if(!d)return 'NOSHEET';
  const b=[...d.querySelectorAll('button')].find(x=>(x.innerText||'').replace(/\\s+/g,'').includes(${JSON.stringify(t)}.replace(/\\s+/g,'')));
  if(!b)return 'NOBTN';b.click();return 'OK'})()`
const STATE = `(()=>{const d=${SHEET};if(!d)return JSON.stringify({sheet:false});
  const nums=[...d.querySelectorAll('input[type=number]')].filter(__h.vis).map(e=>e.value);
  return JSON.stringify({nums, text:(d.innerText||'').replace(/\\s+/g,' ').slice(0,600)})})()`

const d = await open({ width: 1440, height: 950, tag: 'r228' })
try {
  await d.login()
  await d.ev(`__h.click('进入工作区')`)
  await sleep(3500)
  d.setStep('seed')
  rec('seed', await d.ev(SEED))
  await d.goto('/labor', 6500)

  d.setStep('open')
  rec('btnExists', await d.ev(`__h.buttons().some(t=>t.includes('批量记工日'))`))
  rec('open', await d.ev(`__h.click('批量记工日')`))
  await sleep(1200)
  rec('state0', await d.ev(STATE))
  await d.shot(`${OUT}/r228-桌面-批量记工日初始.png`)

  // 只填两个人，看汇总是否按人头算
  rec('fill1', await d.ev(NUM(0, '1')))
  rec('fill2', await d.ev(NUM(1, '1.5')))
  await sleep(600)
  rec('state2', await d.ev(STATE))
  await d.shot(`${OUT}/r228-桌面-批量记工日填两天.png`)

  // 全填 1 天（会覆盖上面填的值，含第三个人）
  rec('fillAll', await d.ev(CLICK('全填 1 天')))
  await sleep(700)
  rec('stateAll', await d.ev(STATE))

  // 回到 1 / 1.5 / 2 这种真实组合
  rec('set0', await d.ev(NUM(0, '1')))
  rec('set1', await d.ev(NUM(1, '1.5')))
  rec('set2', await d.ev(NUM(2, '2')))
  await sleep(600)
  rec('stateFinal', await d.ev(STATE))
  await d.shot(`${OUT}/r228-桌面-批量记工日三人.png`)

  d.setStep('save')
  rec('save', await d.ev(CLICK('记这')))
  await sleep(3000)
  rec('afterSave', await d.ev(`document.body.innerText.replace(/\\s+/g,' ').slice(0,600)`))
  rec('ledger', await d.ev(`(()=>{const t=document.body.innerText.replace(/\\s+/g,' ');
    return JSON.stringify({days:(t.match(/累计 [\\d.]+ 工日/g)||[]), names:['王建国','李海涛','赵大勇','周班组'].filter(n=>t.includes(n))})})()`))
  await d.shot(`${OUT}/r228-桌面-批量后台账.png`)

  // 明细：三个人各有独立流水
  d.setStep('detail')
  rec('detail', await d.ev(`(()=>{const bs=[...document.querySelectorAll('button')].filter(__h.vis);
     const t=bs.find(x=>(x.innerText||'').replace(/\\s+/g,'').startsWith('明细'));if(!t)return 'NOROW';
     t.scrollIntoView({block:'center'});t.click();return 'OK'})()`))
  await sleep(1200)
  rec('detailText', await d.ev(`(()=>{const t=document.body.innerText.replace(/\\s+/g,' ');
     const i=t.indexOf('王建国');return t.slice(i,i+300)})()`))
  await d.shot(`${OUT}/r228-桌面-批量流水明细.png`)

  rec('events', JSON.stringify(d.events.filter((e) => ['exc', 'http', 'con-error'].includes(e.kind)).slice(0, 6)))
  await d.close()
} catch (e) {
  console.error('FAILED', e)
  await d.close()
}
fs.writeFileSync(`${OUT}/desktop-log.json`, JSON.stringify(log, null, 2))
