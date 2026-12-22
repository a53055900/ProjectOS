/** r225 截图：只读顶部 / 取费合计区 / 条款（桌面 + 手机，各 2 张） */
import fs from 'node:fs'
import { open, sleep } from './harness.mjs'

const OUT = process.env.OUT || '/tmp/r225'
fs.mkdirSync(OUT, { recursive: true })
const scroll = (api, y) => api.ev(`(()=>{const m=document.querySelector('main')||document.scrollingElement;m.scrollTop=${y};return m.scrollTop})()`)
const maxScroll = (api) => api.ev(`(()=>{const m=document.querySelector('main')||document.scrollingElement;return m.scrollHeight})()`)

async function run(tag, opts, files) {
  const b = await open(opts)
  try {
    await b.login()
    await b.ev(`__h.click('进入工作区')`)
    await sleep(3000)
    await b.inApp('/quotes', 3500)
    await b.ev(`__h.click('防爆工费')`)
    await sleep(1500)
    await scroll(b, 0)
    await sleep(400)
    await b.shot(`${OUT}/${files[0]}`)
    const h = await maxScroll(b)
    console.log(tag, 'scrollHeight', h)
    await scroll(b, 4000)
    await sleep(700)
    await b.shot(`${OUT}/${files[1]}`)
    const t = await b.ev('document.body.innerText')
    console.log(tag, '含税', (t.match(/含税总计[\s\S]{0,20}/) || [''])[0].replace(/\s+/g, ' '))
    console.log(tag, 'overflow', await b.ev(`JSON.stringify(__h.overflow())`))
  } finally {
    b.close()
  }
}

await run('desk', { width: 1440, height: 950 }, ['桌面-只读-顶部.png', '桌面-只读-取费合计.png'])
await run('mob', { width: 390, height: 844, mobile: true, dpr: 2 }, ['手机-只读-顶部.png', '手机-只读-取费合计.png'])
console.log('done')