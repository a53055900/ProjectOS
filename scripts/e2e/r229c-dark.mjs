/** r229 深色模式：底座、瓷片、图标在暗背景下的对比度 */
import fs from 'node:fs'
import { open, sleep } from './harness.mjs'
const OUT = process.env.OUT || '/tmp/r229'
fs.mkdirSync(OUT, { recursive: true })
const log = (...a) => console.log(...a)

for (const cfg of [{ w: 1440, h: 950, mobile: false, dpr: 1, tag: 'dark-desk' }, { w: 390, h: 844, mobile: true, dpr: 2, tag: 'dark-phone' }]) {
  const api = await open({ width: cfg.w, height: cfg.h, mobile: cfg.mobile, dpr: cfg.dpr, tag: cfg.tag })
  try {
    await api.login()
    await api.ev(`window.__h.click('进入工作区')`)
    await sleep(2400)
    await api.goto(cfg.mobile ? '/' : '/lens-demo', 4600)
    await api.ev(`document.documentElement.dataset.theme='dark'`)
    await sleep(600)
    // 先把选中项点到第 5 个，看瓷片在暗色底座上的样子
    await api.ev(`(()=>{const el=document.querySelector('.lens-nav');const r=el.getBoundingClientRect();const opt={bubbles:true,clientX:r.left+r.width*0.9,clientY:r.top+r.height*0.6,button:0,pointerId:1,pointerType:'mouse'};el.dispatchEvent(new PointerEvent('pointerdown',opt));el.dispatchEvent(new PointerEvent('pointerup',opt))})()`)
    await sleep(900)
    await api.shot(`${OUT}/r229c-${cfg.tag}.png`)
    log(cfg.tag, '选中', await api.ev(`[...document.querySelectorAll('[role=tab]')].findIndex(e=>e.getAttribute('aria-selected')==='true')`), '异常', api.events.filter((e) => e.kind === 'exc').length || '无')
  } finally {
    api.close()
  }
}
log('DONE3')
