/**
 * r225 防爆工费表验收：只读 → 编辑 → 保存 → 还原 → 带入报价单。
 * 真实浏览器点，不 mock；每步抓页面文本核对金额。
 */
import fs from 'node:fs'
import { open, sleep } from './harness.mjs'

const OUT = process.env.OUT || '/tmp/r225'
fs.mkdirSync(OUT, { recursive: true })
const log = []
const rec = (k, v) => { log.push({ k, v }); console.log(k, '=>', typeof v === 'string' ? v.slice(0, 300) : JSON.stringify(v).slice(0, 300)) }

const b = await open({ width: 1440, height: 950, tag: 'r225' })
try {
  await b.login()
  rec('afterLogin', await b.ev('location.href'))

  // 登录后停在「选择工作区」，点进入
  rec('gate', await b.ev(`(()=>{const t=document.body.innerText;return /选择工作区|进入工作区/.test(t)?'gate':'app'})()`))
  rec('enter', await b.ev(`__h.click('进入工作区')`))
  await sleep(3500)
  rec('afterEnter', await b.ev('location.hash'))

  await b.inApp('/quotes', 3500)
  rec('quotesHash', await b.ev('location.hash'))
  rec('pageHasTitle', await b.ev(`document.body.innerText.includes('防爆工费')`))

  // ---- 只读态 ----
  b.setStep('readonly')
  rec('tabClick', await b.ev(`__h.click('防爆工费')`))
  await sleep(1200)
  const readonlyText = await b.ev('document.body.innerText')
  rec('readonlyHas16', await b.ev(`(document.body.innerText.match(/防爆/g)||[]).length`))
  rec('readonlyTableName', (readonlyText.match(/防爆监控项目施工工费分项报价表/) || [''])[0])
  rec('readonlyLineTotal', (readonlyText.match(/分项工费小计[\s\S]{0,30}/) || [''])[0].replace(/\s+/g, ' '))
  rec('readonlyGross', (readonlyText.match(/含税总计[\s\S]{0,30}/) || [''])[0].replace(/\s+/g, ' '))
  rec('readonlyTerms10', await b.ev(`(document.body.innerText.match(/本报价为施工工费/)||[]).length`))
  rec('readonlyInputs', await b.ev(`__h.inputs().length`))
  await b.shot(`${OUT}/桌面-防爆工费-只读.png`)

  // ---- 点编辑 ----
  b.setStep('edit')
  rec('editClick', await b.ev(`__h.click('编辑')`))
  await sleep(900)
  rec('editInputs', await b.ev(`__h.inputs().length`))
  rec('editSaveBtn', await b.ev(`__h.buttons().join('|')`))

  // 改第一项单价 480 → 500
  rec('setPrice', await b.ev(`(()=>{const ins=[...document.querySelectorAll('input')].filter(__h.vis);
     const t=ins.find(e=>e.type==='number'&&e.value==='480');if(!t)return 'NO480';
     __h.set(t,'500');return 'OK'})()`))
  await sleep(600)
  rec('afterChangeGross', (await b.ev(`(()=>{const t=document.body.innerText;const m=t.match(/含税总计[\\s\\S]{0,30}/);return m?m[0].replace(/\\s+/g,' '):''})()`)))
  await b.shot(`${OUT}/桌面-防爆工费-编辑中.png`)

  rec('saveClick', await b.ev(`__h.click('保存')`))
  await sleep(2000)
  const afterSave = await b.ev('document.body.innerText')
  rec('savedGross', (afterSave.match(/含税总计[\s\S]{0,30}/) || [''])[0].replace(/\s+/g, ' '))
  rec('savedHas500', afterSave.includes('500'))
  rec('savedInputs', await b.ev(`__h.inputs().length`))
  await b.shot(`${OUT}/桌面-防爆工费-保存后.png`)

  // ---- 刷新后仍在（确实落库）----
  b.setStep('reload')
  await b.cmd('Page.reload', {})
  await sleep(4500)
  await b.inject()
  await b.inApp('/quotes', 3000)
  await b.ev(`__h.click('防爆工费')`)
  await sleep(1200)
  const afterReload = await b.ev('document.body.innerText')
  rec('reloadKeep500', afterReload.includes('500'))
  rec('reloadGross', (afterReload.match(/含税总计[\s\S]{0,30}/) || [''])[0].replace(/\s+/g, ' '))

  // ---- 还原标准 ----
  b.setStep('restore')
  rec('restoreClick', await b.ev(`__h.click('还原标准')`))
  await sleep(900)
  rec('dialogBtns', await b.ev(`__h.buttons().join('|')`))
  rec('confirmClick', await b.ev(`(()=>{const a=__h.click('确认删除');if(!String(a).startsWith('NOTFOUND'))return a;const c=__h.click('确定');if(!String(c).startsWith('NOTFOUND'))return c;return __h.click('确认')})()`))
  await sleep(2500)
  const afterRestore = await b.ev('document.body.innerText')
  rec('restoredGross', (afterRestore.match(/含税总计[\s\S]{0,30}/) || [''])[0].replace(/\s+/g, ' '))
  rec('restoredHas480', afterRestore.includes('480'))

  // ---- 带入报价单 ----
  b.setStep('toQuote')
  rec('toQuoteClick', await b.ev(`__h.click('带入报价单')`))
  await sleep(1800)
  rec('sheetOpen', await b.ev(`!!document.querySelector('.glass-sheet')`))
  rec('sheetRows', await b.ev(`(()=>{const s=document.querySelector('.glass-sheet');if(!s)return -1;const t=s.innerText;return {hit:(t.match(/防爆/g)||[]).length,inputs:s.querySelectorAll('input').length}})()`))
  rec('sheetTotal', (await b.ev(`(()=>{const t=document.body.innerText;const m=t.match(/报价总额[\\s\\S]{0,40}/);return m?m[0].replace(/\\s+/g,' '):''})()`)))
  await b.shot(`${OUT}/桌面-带入报价单.png`)
  rec('closeSheet', await b.ev(`__h.click('取消')`))
  await sleep(800)

  rec('errors', b.events.filter((e) => ['exc', 'http', 'con-error'].includes(e.kind)).slice(0, 8))
} catch (e) {
  rec('FATAL', String(e && e.stack || e))
} finally {
  b.close()
}

// ---- 手机端 ----
const m = await open({ width: 390, height: 844, mobile: true, dpr: 2, tag: 'r225m' })
try {
  await m.login()
  await m.ev(`__h.click('进入工作区')`)
  await sleep(3500)
  await m.inApp('/quotes', 3500)
  m.setStep('mobile')
  await m.ev(`__h.click('防爆工费')`)
  await sleep(1500)
  rec('m_gross', (await m.ev(`(()=>{const t=document.body.innerText;const x=t.match(/含税总计[\\s\\S]{0,30}/);return x?x[0].replace(/\\s+/g,' '):''})()`)))
  rec('m_overflow', await m.ev(`(()=>{const o=__h.overflow();return {sw:o.sw,iw:o.iw,n:o.n}})()`))
  await m.shot(`${OUT}/手机-防爆工费-只读.png`)

  await m.ev(`__h.click('编辑')`)
  await sleep(1000)
  rec('m_editInputs', await m.ev(`__h.inputs().length`))
  await m.shot(`${OUT}/手机-防爆工费-编辑中.png`)
  const bx = await m.ev(`(()=>{const b=[...document.querySelectorAll('button')].find(e=>/保\\s*存/.test(e.innerText)&&__h.vis(e));if(!b)return 'NO';const r=b.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}})()`)
  rec('m_saveBtn', bx)
  await m.ev(`__h.click('取消')`)
  await sleep(600)
  rec('m_errors', m.events.filter((e) => ['exc', 'http'].includes(e.kind)).slice(0, 6))
} catch (e) {
  rec('m_FATAL', String(e && e.stack || e))
} finally {
  m.close()
}

fs.writeFileSync(`${OUT}/result.json`, JSON.stringify({ log, events: [] }, null, 2))
console.log('\n=== done ===')