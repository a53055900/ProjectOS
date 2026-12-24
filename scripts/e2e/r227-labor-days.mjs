/**
 * r227 用工改造验收：日结工按「工日 × 单价」记钱，一人跨项目各记各的成本。
 * 真浏览器点击，桌面 1440×950 + 手机 390×844。
 *
 * 断言点：
 *  1. 记一笔弹窗有「挂到哪个项目」下拉（含 — 未挂项目 —）
 *  2. 付款不选项目被拦住，提示说清为什么
 *  3. 按工日的人记进度确认时出现「工日数」，填 2 → 金额自动 640（单价 320）
 *  4. 改工日 3 → 金额跟着变 960
 *  5. 同一人 A 项目 3 工日 + B 项目 2 工日 → 账本「累计 5 工日」，两项目各一行
 *  6. 对账单上能看出工日
 */
import fs from 'node:fs'
import { open, sleep } from './harness.mjs'

const OUT = process.env.OUT || '/tmp/r227'
fs.mkdirSync(OUT, { recursive: true })
const log = []
const rec = (k, v) => {
  log.push({ k, v })
  console.log(k, '=>', typeof v === 'string' ? v.slice(0, 600) : JSON.stringify(v).slice(0, 600))
}

const SEED = `(async () => {
  const j = (r) => r.json().then((x) => x.data ?? x)
  const s = await j(await fetch('/api/v1/auth/session', { credentials: 'include' }))
  const wss = await j(await fetch('/api/v1/workspaces', { credentials: 'include' }))
  const ws = (Array.isArray(wss) ? wss[0] : (wss.items || [])[0])?.id
  const H = { 'content-type': 'application/json', 'x-projectos-csrf': s.csrfToken, 'x-projectos-workspace': ws }
  const post = (p, b) => fetch(p, { method: 'POST', credentials: 'include', headers: H, body: JSON.stringify(b) })
  const out = {}
  const prjA = crypto.randomUUID()
  out.a = (await post('/api/v1/projects', { id: prjA, name: '哈尔滨松北道闸工程', code: 'PRJ-A', customer: '松北建设', status: 'active', progress: 20 })).status
  out.b = (await post('/api/v1/projects', { id: crypto.randomUUID(), name: '肇东厂区监控工程', code: 'PRJ-B', customer: '肇东粮油', status: 'active', progress: 10 })).status
  const subId = crypto.randomUUID()
  out.sub = (await post('/api/v1/subcontractors', {
    id: subId, name: '王建国', kind: '个人', trade: '综合布线',
    projectId: prjA, settleMode: '按工日', unitPrice: 320, contractAmount: 0,
    startDate: '2026-12-01', status: '合作中', remark: '日结，干完当天结'
  })).status
  out.subId = subId
  out.ws = ws
  return JSON.stringify(out)
})()`

const SHEET = `[...document.querySelectorAll('.glass-sheet')].filter(__h.vis).find(e=>(e.innerText||'').includes('记一笔'))||null`

const SHEET_STATE = `(()=>{const d=${SHEET};if(!d)return JSON.stringify({sheet:false});
  const sels=[...d.querySelectorAll('select')].filter(__h.vis).map(s=>({cur:(s.selectedOptions[0]?.text||'').trim(), n:s.options.length}));
  const nums=[...d.querySelectorAll('input[type=number]')].filter(__h.vis).map(e=>e.value);
  const lab=[...d.querySelectorAll('label')].filter(__h.vis).map(l=>(l.innerText||'').replace(/\\s+/g,'').slice(0,12));
  return JSON.stringify({sheet:true,sels,nums,labels:lab,err:(d.querySelector('.text-risk')?.innerText||'').trim()})})()`

const NUM_IN_SHEET = (i, val) => `(()=>{const d=${SHEET};if(!d)return 'NOSHEET';
  const e=[...d.querySelectorAll('input[type=number]')].filter(__h.vis)[${i}];
  if(!e)return 'NOIDX:${i}';__h.set(e,${JSON.stringify(val)});return 'OK'})()`

const SEL_IN_SHEET = (i, text) => `(()=>{const d=${SHEET};if(!d)return 'NOSHEET';
  const s=[...d.querySelectorAll('select')].filter(__h.vis)[${i}];if(!s)return 'NOSEL:${i}';
  const o=[...s.options].find(x=>x.text.includes(${JSON.stringify(text)}));
  if(!o)return 'NOOPT:'+[...s.options].map(x=>x.text).join('/');
  s.value=o.value;s.dispatchEvent(new Event('change',{bubbles:true}));return 'OK:'+o.text})()`

const CLICK_IN_SHEET = (text) => `(()=>{const d=${SHEET};if(!d)return 'NOSHEET';
  const b=[...d.querySelectorAll('button')].find(x=>(x.innerText||'').replace(/\\s+/g,'')===${JSON.stringify(text)});if(!b)return 'NOBTN';b.click();return 'OK'})()`

const LEDGER = `(()=>{const t=document.body.innerText.replace(/\\s+/g,' ');
  return JSON.stringify({days:(t.match(/累计 [\\d.]+ 工日/g)||[]), prjA:/哈尔滨松北道闸/.test(t), prjB:/肇东厂区/.test(t)})})()`

const b = await open({ width: 1440, height: 950, tag: 'r227d' })
try {
  await b.login()
  rec('enter', await b.ev(`__h.click('进入工作区')`))
  await sleep(3500)
  b.setStep('seed')
  const seedRaw = await b.ev(SEED)
  rec('seed', seedRaw)
  const seed = JSON.parse(seedRaw || '{}')

  b.setStep('labor')
  await b.goto('/labor', 6500)
  rec('pageHead', (await b.ev('document.body.innerText')).replace(/\s+/g, ' ').slice(0, 200))

  // ① 记一笔（默认付款）
  b.setStep('entry-pay')
  rec('openEntry', await b.ev(`__h.click('记一笔')`))
  await sleep(1300)
  rec('state0', await b.ev(SHEET_STATE))
  rec('pickWorker', await b.ev(`(()=>{const d=${SHEET};const s=[...d.querySelectorAll('select')].filter(__h.vis)[0];
     const o=[...s.options].find(x=>x.text.includes('王建国'));if(!o)return 'NOOPT';
     s.value=o.value;s.dispatchEvent(new Event('change',{bubbles:true}));return 'OK'})()`))
  await sleep(600)
  rec('statePay', await b.ev(SHEET_STATE))

  // ② 付款不选项目 → 拦住
  rec('fillAmount', await b.ev(NUM_IN_SHEET(1, '100')))
  await sleep(300)
  rec('submit', await b.ev(CLICK_IN_SHEET('保存')))
  await sleep(1400)
  rec('blocked', await b.ev(SHEET_STATE))
  await b.shot(`${OUT}/r227-桌面-付款必选项目.png`)
  rec('cancel', await b.ev(CLICK_IN_SHEET('取消')))
  await sleep(1000)

  // ③ 记应付：工日框 + 自动算钱
  b.setStep('entry-days')
  rec('openProgress', await b.ev(`__h.click('记应付')`))
  await sleep(1400)
  rec('stateProgress', await b.ev(SHEET_STATE))
  rec('fill2', await b.ev(NUM_IN_SHEET(0, '2')))
  await sleep(700)
  rec('state2days', await b.ev(SHEET_STATE))
  rec('fill3', await b.ev(NUM_IN_SHEET(0, '3')))
  await sleep(700)
  rec('state3days', await b.ev(SHEET_STATE))
  rec('saveA', await b.ev(CLICK_IN_SHEET('保存')))
  await sleep(2600)
  rec('ledgerA', await b.ev(LEDGER))
  await b.shot(`${OUT}/r227-桌面-账本累计工日.png`)

  // ④ 同一人挂 B 项目
  b.setStep('cross')
  rec('openProgress2', await b.ev(`__h.click('记应付')`))
  await sleep(1400)
  rec('toB', await b.ev(SEL_IN_SHEET(1, '肇东厂区')))
  await sleep(600)
  rec('fill2b', await b.ev(NUM_IN_SHEET(0, '2')))
  await sleep(700)
  rec('stateB', await b.ev(SHEET_STATE))
  await b.shot(`${OUT}/r227-桌面-记工日挂B项目.png`)
  rec('saveB', await b.ev(CLICK_IN_SHEET('保存')))
  await sleep(2600)
  rec('ledgerB', await b.ev(LEDGER))
  await b.shot(`${OUT}/r227-桌面-跨项目两个项目.png`)

  // ⑤ 对账单上工日可读
  b.setStep('statement')
  if (seed.subId) {
    await b.goto(`/print/labor/${seed.subId}`, 5000)
    const stmt = await b.ev(`document.body.innerText.replace(/\\s+/g,' ')`)
    rec('stmtHasDays', /工日/.test(stmt || ''))
    rec('stmtHead', (stmt || '').slice(0, 400))
    await b.shot(`${OUT}/r227-对账单-工日.png`)
  }
  rec('events', JSON.stringify(b.events.filter((e) => ['exc', 'http', 'con-error', 'dialog'].includes(e.kind)).slice(0, 8)))
  await b.close()
  fs.writeFileSync(`${OUT}/desktop-log.json`, JSON.stringify(log, null, 2))
} catch (e) {
  console.error('FAILED', e)
  fs.writeFileSync(`${OUT}/desktop-log.json`, JSON.stringify(log, null, 2))
  await b.close()
  process.exit(1)
}
