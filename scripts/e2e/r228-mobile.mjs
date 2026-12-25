/** r228 手机端 390×844：批量记工日按钮可点、弹窗不溢出、逐行填天数能出钱 */
import fs from 'node:fs'
import { open, sleep } from './harness.mjs'

const OUT = process.env.OUT || '/tmp/r228'
const log = []
const rec = (k, v) => { log.push({ k, v }); console.log(k, '=>', typeof v === 'string' ? v.slice(0, 500) : JSON.stringify(v).slice(0, 500)) }

const SHEET = `[...document.querySelectorAll('.glass-sheet')].filter(__h.vis).find(e=>(e.innerText||'').includes('批量记工日'))||null`
/** 手机按钮只显示图标，文字被 hidden，按 title 找 */
const OPEN_BTN = `(()=>{const b=[...document.querySelectorAll('button')].filter(__h.vis).find(x=>(x.title||'').includes('批量记工日'));
  if(!b)return 'NOBTN';b.scrollIntoView({block:'center'});b.click();return 'OK'})()`
const NUM = (i, val) => `(()=>{const d=${SHEET};if(!d)return 'NOSHEET';
  const e=[...d.querySelectorAll('input[type=number]')].filter(__h.vis)[${i}];if(!e)return 'NOIDX';
  __h.set(e,${JSON.stringify(val)});return 'OK'})()`

const m = await open({ width: 390, height: 844, mobile: true, dpr: 2, tag: 'r228m' })
try {
  await m.login()
  await m.ev(`__h.click('进入工作区')`)
  await sleep(3500)
  await m.goto('/labor', 6500)
  m.setStep('list')
  rec('overflowList', await m.ev(`JSON.stringify(__h.overflow())`))
  rec('topButtons', await m.ev(`JSON.stringify(__h.buttons())`))
  await m.shot(`${OUT}/r228-手机-台账顶部按钮.png`)

  m.setStep('sheet')
  rec('open', await m.ev(OPEN_BTN))
  await sleep(1400)
  rec('overflowSheet', await m.ev(`JSON.stringify(__h.overflow())`))
  rec('sheetText', await m.ev(`(()=>{const d=${SHEET};return d?d.innerText.replace(/\\s+/g,' ').slice(0,400):'NOSHEET'})()`))
  rec('fill', await m.ev(NUM(0, '1')))
  rec('fill2', await m.ev(NUM(2, '0.5')))
  await sleep(700)
  rec('sum', await m.ev(`(()=>{const d=${SHEET};const t=d.innerText.replace(/\\s+/g,' ');
     const i=t.indexOf('共 ');return t.slice(i,i+60)})()`))
  await m.shot(`${OUT}/r228-手机-批量记工日.png`)
  rec('exc', JSON.stringify(m.events.filter((e) => e.kind === 'exc').slice(0, 3)))
  await m.close()
} catch (e) {
  console.error('FAILED', e)
  await m.close()
}
fs.writeFileSync(`${OUT}/mobile-log.json`, JSON.stringify(log, null, 2))
