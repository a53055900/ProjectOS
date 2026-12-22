/** r225 截图二：编辑态（桌面/手机）+ 带入报价单抽屉 */
import fs from 'node:fs'
import { open, sleep } from './harness.mjs'

const OUT = process.env.OUT || '/tmp/r225'
fs.mkdirSync(OUT, { recursive: true })
const scroll = (api, y) => api.ev(`(()=>{const m=document.querySelector('main')||document.scrollingElement;m.scrollTop=${y};return m.scrollTop})()`)

async function enter(api) {
  await api.login()
  await api.ev(`__h.click('进入工作区')`)
  await sleep(3000)
  await api.inApp('/quotes', 3500)
  await api.ev(`__h.click('防爆工费')`)
  await sleep(1200)
}

// 桌面编辑态
{
  const b = await open({ width: 1440, height: 950 })
  try {
    await enter(b)
    await b.ev(`__h.click('编辑')`)
    await sleep(1000)
    await scroll(b, 0)
    await sleep(300)
    await b.shot(`${OUT}/桌面-编辑态.png`)
    await scroll(b, 2600)
    await sleep(300)
    await b.shot(`${OUT}/桌面-编辑态-取费条款.png`)
  } finally { b.close() }
}

// 手机编辑态
{
  const b = await open({ width: 390, height: 844, mobile: true, dpr: 2 })
  try {
    await enter(b)
    await b.ev(`__h.click('编辑')`)
    await sleep(1000)
    await scroll(b, 0)
    await sleep(300)
    await b.shot(`${OUT}/手机-编辑态.png`)
    console.log('mob edit overflow', await b.ev(`JSON.stringify(__h.overflow())`))
  } finally { b.close() }
}

// 带入报价单抽屉（桌面）
{
  const b = await open({ width: 1440, height: 950 })
  try {
    await enter(b)
    await b.ev(`__h.click('带入报价单')`)
    await sleep(1600)
    const txt = await b.ev(`(()=>{const s=document.querySelector('.glass-sheet');return s?s.innerText.slice(0,400):''})()`)
    console.log('sheet head:', String(txt).replace(/\s+/g, ' ').slice(0, 220))
    console.log('sheet rows:', await b.ev(`(()=>{const s=document.querySelector('.glass-sheet');const names=['防爆枪机安装调试','质保期内上门维保','系统联调'];return names.map(n=>s.innerText.includes(n))})()`))
    await b.shot(`${OUT}/桌面-带入报价单-抽屉.png`)
  } finally { b.close() }
}
console.log('done2')