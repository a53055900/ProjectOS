/** r227 收尾核验：跨项目的人在卡片和明细上都能看出来，不再只报一个项目 */
import fs from 'node:fs'
import { open, sleep } from './harness.mjs'

const OUT = process.env.OUT || '/tmp/r227'
fs.mkdirSync(OUT, { recursive: true })
const log = []
const rec = (k, v) => {
  log.push({ k, v })
  console.log(k, '=>', typeof v === 'string' ? v.slice(0, 500) : JSON.stringify(v).slice(0, 500))
}

const CARD = `(()=>{const t=document.body.innerText.replace(/\\s+/g,' ');
  const i=t.indexOf('王建国');return i<0?'NOCARD':t.slice(Math.max(0,i-40), i+220)})()`

const d = await open({ width: 1440, height: 950, tag: 'r227v' })
try {
  await d.login()
  await d.ev(`__h.click('进入工作区')`)
  await sleep(4000)
  await d.goto('/labor', 6000)
  d.setStep('card')
  rec('card', await d.ev(CARD))
  await d.shot(`${OUT}/r227-桌面-账本跨项目.png`)

  d.setStep('detail')
  rec('openDetail', await d.ev(`__h.click('明细')`))
  await sleep(1200)
  rec('detailRows', await d.ev(`(()=>{const t=document.body.innerText.replace(/\\s+/g,' ');
     const i=t.indexOf('王建国');const seg=t.slice(i,i+420);return JSON.stringify({seg, hasDays:/\\d+ 工日/.test(seg), hasPrj:/松北|肇东/.test(seg)})})()`))
  await d.shot(`${OUT}/r227-桌面-明细按项目.png`)
  await d.close()
} catch (e) {
  console.error('FAILED', e)
  await d.close()
}
fs.writeFileSync(`${OUT}/verify-log.json`, JSON.stringify(log, null, 2))
