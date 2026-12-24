/**
 * r227 补验：
 *  1. 付款不选项目必须被拦住（桌面 1440×950），提示要说清成本为什么进不了项目
 *  2. 手机 390×844：工日框 + 项目下拉在窄屏上排得下、不溢出，账本能看到累计工日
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

const SHEET = `[...document.querySelectorAll('.glass-sheet')].filter(__h.vis).find(e=>(e.innerText||'').includes('记一笔'))||null`
const NUM = (i, val) => `(()=>{const d=${SHEET};if(!d)return 'NOSHEET';
  const e=[...d.querySelectorAll('input[type=number]')].filter(__h.vis)[${i}];
  if(!e)return 'NOIDX:${i}';__h.set(e,${JSON.stringify(val)});return 'OK'})()`
const SEL = (i, text) => `(()=>{const d=${SHEET};if(!d)return 'NOSHEET';
  const s=[...d.querySelectorAll('select')].filter(__h.vis)[${i}];if(!s)return 'NOSEL:${i}';
  const o=[...s.options].find(x=>x.text.includes(${JSON.stringify(text)}));
  if(!o)return 'NOOPT';s.value=o.value;s.dispatchEvent(new Event('change',{bubbles:true}));return 'OK:'+o.text})()`
const CLICK = (text) => `(()=>{const d=${SHEET};if(!d)return 'NOSHEET';
  const b=[...d.querySelectorAll('button')].find(x=>(x.innerText||'').replace(/\\s+/g,'')===${JSON.stringify(text)});if(!b)return 'NOBTN';b.click();return 'OK'})()`
const ERR = `(()=>{const d=${SHEET};if(!d)return JSON.stringify({sheet:false});
  const nums=[...d.querySelectorAll('input[type=number]')].filter(__h.vis).map(e=>e.value);
  const risks=[...d.querySelectorAll('.text-risk')].map(e=>(e.innerText||'').trim()).filter(t=>t.length>2);
  const tail=(d.innerText||'').replace(/\s+/g,' ').slice(-160);
  return JSON.stringify({nums, risks, tail})})()`

/* ---------------- 桌面：付款必选项目 ---------------- */
const d = await open({ width: 1440, height: 950, tag: 'r227p' })
try {
  await d.login()
  rec('enter', await d.ev(`__h.click('进入工作区')`))
  await sleep(3500)
  await d.goto('/labor', 6000)
  d.setStep('pay-guard')
  rec('open', await d.ev(`__h.click('记一笔')`))
  await sleep(1300)
  rec('worker', await d.ev(SEL(0, '王建国')))
  await sleep(500)
  rec('backToNone', await d.ev(SEL(1, '未挂项目')))
  await sleep(300)
  rec('amount', await d.ev(NUM(0, '800')))
  await sleep(300)
  rec('submit', await d.ev(CLICK('保存')))
  await sleep(1500)
  rec('guard', await d.ev(ERR))
  await d.shot(`${OUT}/r227-桌面-付款必选项目.png`)
  await d.close()
} catch (e) {
  console.error('DESKTOP FAILED', e)
  await d.close()
}
fs.writeFileSync(`${OUT}/guard-log.json`, JSON.stringify(log, null, 2))

/* ---------------- 手机 390×844 ---------------- */
const m = await open({ width: 390, height: 844, mobile: true, dpr: 2, tag: 'r227m' })
try {
  await m.login()
  rec('m-enter', await m.ev(`__h.click('进入工作区')`))
  await sleep(3500)
  await m.goto('/labor', 6000)
  m.setStep('mobile')
  rec('m-overflow', await m.ev(`JSON.stringify(__h.overflow())`))
  const t = await m.ev('document.body.innerText.replace(/\\s+/g," ")')
  rec('m-days', (String(t).match(/累计 [\d.]+ 工日/g) || []).join('/'))
  await m.shot(`${OUT}/r227-手机-用工台账.png`)

  rec('m-openProgress', await m.ev(`__h.click('记应付')`))
  await sleep(1500)
  rec('m-overflowSheet', await m.ev(`JSON.stringify(__h.overflow())`))
  rec('m-sheetNums', await m.ev(`(()=>{const d=${SHEET};if(!d)return 'NOSHEET';
     return JSON.stringify({nums:[...d.querySelectorAll('input[type=number]')].filter(__h.vis).map(e=>e.value),
       sels:[...d.querySelectorAll('select')].filter(__h.vis).map(s=>(s.selectedOptions[0]?.text||'').trim())})})()`))
  rec('m-fill', await m.ev(NUM(0, '4')))
  await sleep(700)
  rec('m-after4', await m.ev(ERR))
  await m.shot(`${OUT}/r227-手机-记工日.png`)
  rec('m-events', JSON.stringify(m.events.filter((e) => e.kind === 'exc').slice(0, 3)))
  await m.close()
} catch (e) {
  console.error('MOBILE FAILED', e)
  await m.close()
}
fs.writeFileSync(`${OUT}/mobile-log.json`, JSON.stringify(log, null, 2))
