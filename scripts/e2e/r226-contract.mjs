/**
 * r226 转合同弹窗验收：项目/客户必须是下拉，手输路径必须消失，提交后能真生成合同。
 * 真实浏览器点击，不 mock。桌面 1440×950 + 手机 390×844 双端。
 */
import fs from 'node:fs'
import { open, sleep } from './harness.mjs'

const OUT = process.env.OUT || '/tmp/r226'
fs.mkdirSync(OUT, { recursive: true })
const log = []
const rec = (k, v) => {
  log.push({ k, v })
  console.log(k, '=>', typeof v === 'string' ? v.slice(0, 400) : JSON.stringify(v).slice(0, 400))
}

/** 造两条基础档案：项目 + 客户（转合同的下拉要有可选项）。注意 session 包在 data 里，写操作要带工作区头 */
const SEED = `(async () => {
  const j = (r) => r.json().then((x) => x.data ?? x)
  const s = await j(await fetch('/api/v1/auth/session', { credentials: 'include' }))
  const csrf = s.csrfToken
  const wss = await j(await fetch('/api/v1/workspaces', { credentials: 'include' }))
  const ws = (Array.isArray(wss) ? wss[0] : (wss.items || [])[0])?.id
  const H = { 'content-type': 'application/json', 'x-projectos-csrf': csrf, 'x-projectos-workspace': ws }
  const out = {}
  const pr = await fetch('/api/v1/projects', { method: 'POST', credentials: 'include', headers: H,
    body: JSON.stringify({ id: crypto.randomUUID(), name: '哈尔滨松北道闸工程', code: 'PRJ-R226', customer: '哈尔滨松北建设集团', status: 'active', progress: 10 }) })
  out.project = pr.status
  const cu = await fetch('/api/v1/customers', { method: 'POST', credentials: 'include', headers: H,
    body: JSON.stringify({ id: crypto.randomUUID(), name: '哈尔滨松北建设集团', industry: '市政' }) })
  out.customer = cu.status
  out.ws = !!ws
  return JSON.stringify(out)
})()`


/** 取「转成合同」这张 sheet：编辑抽屉同时开着（它含「转合同」但不含「转成合同」） */
const SHEET = `[...document.querySelectorAll('.glass-sheet')].filter(__h.vis).find(e=>(e.innerText||'').includes('转成合同'))||null`

const b = await open({ width: 1440, height: 950, tag: 'r226' })
try {
  await b.login()
  rec('afterLogin', await b.ev('location.href'))
  rec('enter', await b.ev(`__h.click('进入工作区')`))
  await sleep(3500)
  rec('hash', await b.ev('location.hash'))

  b.setStep('seed')
  rec('seed', await b.ev(SEED))

  // ---- 新建一张报价 ----
  b.setStep('new-quote')
  // 项目是直接打 API 造的，前端 IndexedDB 镜像还没它；整页重进一次让前端从远端同步
  await b.goto('/quotes', 5000)
  rec('projectsInMirror', await b.ev(`__h.buttons().filter(t=>t.includes('哈尔滨松北')).length`))
  rec('newClick', await b.ev(`__h.click('新建报价')`))
  await sleep(1500)
  rec('sheetOpen', await b.ev(`__h.dialogs()`))
  // 用 placeholder 精确定位，避免按标签猜错框（客户 / 项目名称 两个框曾填反）
  const byPh = (ph, val) =>
    '(()=>{const e=[...document.querySelectorAll("input")].find(x=>__h.vis(x)&&(x.placeholder||"").includes(' +
    JSON.stringify(ph) + '));if(!e)return "NOFIELD";__h.set(e,' + JSON.stringify(val) + ');return "OK"})()'
  rec('fillCustomer', await b.ev(byPh('直接输入', '哈尔滨松北建设集团')))
  rec('fillProject', await b.ev(byPh('如：', '哈尔滨松北道闸工程')))
  rec('formValues', await b.ev(`(()=>{const ins=[...document.querySelectorAll('input')].filter(__h.vis);
     const a=ins.find(x=>(x.placeholder||'').includes('直接输入'));const p2=ins.find(x=>(x.placeholder||'').includes('如：'));
     return JSON.stringify({customer:a&&a.value, project:p2&&p2.value})})()`))
  rec('addRow', await b.ev(`__h.click('+ 设备行')`))
  await sleep(600)
  rec('rowName', await b.ev(`(()=>{const e=[...document.querySelectorAll('input')].find(x=>__h.vis(x)&&(x.placeholder||'').includes('名称（设备'));
     if(!e)return 'NOFIELD';__h.set(e,'道闸一体机');return 'OK'})()`))
  rec('rowPrice', await b.ev(`(()=>{const ins=[...document.querySelectorAll('input[type=number]')].filter(__h.vis);
     const t=ins.find(e=>e.value==='0'||e.value==='');if(!t)return 'NONUM';__h.set(t,'3000');return 'OK'})()`))
  await sleep(500)
  rec('saveQuote', await b.ev(`__h.click('保存')`))
  await sleep(2500)
  rec('afterSaveDialogs', await b.ev(`__h.dialogs()`))
  rec('quotePageText', (await b.ev('document.body.innerText')).replace(/\s+/g, ' ').slice(0, 300))

  // ---- 重新打开编辑，进转合同 ----
  b.setStep('contract')
  const OPEN_ROW = `(()=>{const bs=[...document.querySelectorAll('button,[role=button]')].filter(__h.vis);
     const t=bs.find(x=>/BJ-\\d{4}-\\d{3}/.test(x.innerText||''));
     if(!t)return 'NOROW';t.scrollIntoView({block:'center'});t.click();return 'OK'})()`
  rec('openEdit', await b.ev(OPEN_ROW))
  await sleep(1500)
  rec('btnHasContract', await b.ev(`__h.buttons().some(t=>t.includes('转成合同'))`))
  rec('clickContract', await b.ev(`__h.click('转合同')`))
  await sleep(1200)

  // 核心断言：项目/客户都是 select，且没有可随手打字的输入框
  const probe = await b.ev(`(()=>{
    const d = ${SHEET}
    if (!d) return JSON.stringify({ sheet: false })
    const sels = [...d.querySelectorAll('select')].filter(__h.vis)
    const txt = [...d.querySelectorAll('input')].filter(__h.vis).filter(e=>!['range','checkbox','radio'].includes(e.type))
    return JSON.stringify({
      sheet: true,
      selects: sels.length,
      options: sels.map(s=>({n:s.options.length, first:[...s.options].slice(0,3).map(o=>o.text)})),
      textInputs: txt.length,
      dlgText: (d.innerText||'').replace(/\\s+/g,' ').slice(0,240),
    })
  })()`)
  rec('probe', probe)

  // 先清空两项（选回占位），逐条验证拦截文案：客户 → 项目
  const PICK0 = (idx, text) =>
    '(()=>{const d=' + SHEET + ';if(!d)return "NOSHEET";' +
    'const s=[...d.querySelectorAll("select")].filter(__h.vis)[' + idx + '];if(!s)return "NOSEL";' +
    'const o=[...s.options].find(x=>x.text.includes(' + JSON.stringify(text) + '));' +
    'if(!o)return "NOOPT";' +
    's.value=o.value;s.dispatchEvent(new Event("change",{bubbles:true}));return "OK"})()'
  const SUBMIT = `(()=>{const d=${SHEET};if(!d)return 'NOSHEET';
     const btn=[...d.querySelectorAll('button')].find(x=>(x.innerText||'').replace(/\s+/g,'').includes('生成合同'));if(!btn)return 'NOBTN';
     btn.click();return 'OK'})()`
  rec('clearBoth', await b.ev(PICK0(0, '选择一个客户')) + ' / ' + await b.ev(PICK0(1, '选择一个项目')))
  await sleep(400)
  rec('submitNoCustomer', await b.ev(SUBMIT))
  await sleep(800)
  rec('toastNoCustomer', await b.ev(`__h.toast().join(' | ')`))
  rec('pickCustomer', await b.ev(PICK0(0, '哈尔滨松北建设集团')))
  await sleep(400)
  rec('submitNoProject', await b.ev(SUBMIT))
  await sleep(800)
  rec('toastNoProject', await b.ev(`__h.toast().join(' | ')`))
  rec('pickProject', await b.ev(PICK0(1, '哈尔滨松北道闸工程')))
  await sleep(500)
  rec('afterPick', await b.ev(`(()=>{const d=${SHEET};return d?[...d.querySelectorAll('select')].filter(__h.vis).map(s=>s.options[s.selectedIndex].text).join(' | '):'NOSHEET'})()`))
  await b.shot(`${OUT}/桌面-转合同-已选.png`)
  rec('submit', await b.ev(`(()=>{const d=${SHEET};if(!d)return 'NOSHEET';
     const btn=[...d.querySelectorAll('button')].find(x=>(x.innerText||'').replace(/\\s+/g,'').includes('生成合同'));if(!btn)return 'NOBTN';
     btn.click();return 'OK'})()`))
  await sleep(3000)
  rec('afterSubmitHash', await b.ev('location.hash'))
  rec('afterSubmitToast', await b.ev(`__h.toast().join(' | ')`))
  rec('contractPageText', (await b.ev('document.body.innerText')).replace(/\s+/g, ' ').slice(0, 400))
  rec('hasContractCode', await b.ev(`/HT-\\d|HT\\d|合同编号/.test(document.body.innerText)`))
  await b.shot(`${OUT}/桌面-合同列表.png`)
  rec('events', JSON.stringify(b.events.filter((e) => e.kind !== 'con-warning').slice(-8)))

  // ---- 手机端 ----
  b.setStep('mobile')
  const m = await open({ width: 390, height: 844, mobile: true, tag: 'r226m' })
  try {
    await m.login()
    await m.ev(`__h.click('进入工作区')`)
    await sleep(3500)
    await m.inApp('/quotes', 3500)
    rec('m.openEdit', await m.ev(`(()=>{const bs=[...document.querySelectorAll('button,[role=button]')].filter(__h.vis);
       const t=bs.find(x=>/BJ-\\d{4}-\\d{3}/.test(x.innerText||''));if(!t)return 'NOROW';t.scrollIntoView({block:'center'});t.click();return 'OK'})()`))
    await sleep(1400)
    rec('m.clickContract', await m.ev(`__h.click('转合同')`))
    await sleep(1200)
    rec('m.probe', await m.ev(`(()=>{const d=${SHEET};if(!d)return 'NOSHEET';
       const sels=[...d.querySelectorAll('select')].filter(__h.vis);
       const txt=[...d.querySelectorAll('input')].filter(__h.vis).filter(e=>!['range','checkbox','radio'].includes(e.type));
       return JSON.stringify({selects:sels.length,opts:sels.map(x=>x.options.length),textInputs:txt.length,
         dlgText:(d.innerText||'').replace(/\\s+/g,' ').slice(0,200)})})()`))
    rec('m.overflow', JSON.stringify(await m.ev(`__h.overflow()`)))
    await m.shot(`${OUT}/手机-转合同.png`)
  } finally {
    m.close()
  }
} finally {
  b.close()
  fs.writeFileSync(`${OUT}/log.json`, JSON.stringify(log, null, 2))
}