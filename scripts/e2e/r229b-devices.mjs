/**
 * r229 补充验收：多机型宽度、触屏拖动、低配档、CPU 节流下的帧耗时、内容底部不遮挡。
 */
import fs from 'node:fs'
import { open, sleep } from './harness.mjs'

const OUT = process.env.OUT || '/tmp/r229'
fs.mkdirSync(OUT, { recursive: true })
const log = (...a) => console.log(...a)

const boxOf = (api) =>
  api.ev(`(()=>{const e=document.querySelector('.lens-nav');if(!e)return null;const r=e.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}})()`)

async function touchDrag(api, from, to, steps = 10) {
  const c = api.cmd
  await c('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y, id: 1 }] })
  for (let i = 1; i <= steps; i++) {
    const x = from.x + ((to.x - from.x) * i) / steps
    await c('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: from.y, id: 1 }] })
    await sleep(16)
  }
  await sleep(120)
}
async function touchEnd(api, x, y) {
  await api.cmd('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  void x
  void y
}
async function tap(api, x, y) {
  const c = api.cmd
  await c('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] })
  await sleep(40)
  await c('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

const FPS_SAMPLER = `(()=>{window.__fpsSample=null;const keep=[];let last=0,n=0;function f(now){if(!last)last=now;else{keep.push(now-last);last=now}if(n++<46)requestAnimationFrame(f);else{const s=keep.slice(3);window.__fpsSample={n:s.length,avg:+(s.reduce((a,b)=>a+b,0)/s.length).toFixed(2),max:+Math.max(...s).toFixed(1)}}};requestAnimationFrame(f)})()`

/* ---------- 1. 多机型 ---------- */
for (const w of [320, 360, 375, 390, 430]) {
  const api = await open({ width: w, height: 780, mobile: true, dpr: 2, tag: `m${w}` })
  try {
    await api.login()
    await api.ev(`window.__h.click('进入工作区')`)
    await sleep(2400)
    await api.goto('/', 4200)
    const of = await api.ev(`window.__h.overflow()`)
    const b = await boxOf(api)
    const geo = await api.ev(`JSON.stringify(window.__lensGeo&&window.__lensGeo())`)
    const g = JSON.parse(geo || '{}')
    log(`w${w}`, '溢出', JSON.stringify(of), 'nav', JSON.stringify(b), 'icon', g.iconSize?.toFixed?.(1), 'label', g.labelSize?.toFixed?.(1), 'cv', g.cvCss, g.cvBuf, 'low', await api.ev(`!!document.querySelector('.lens-nav.is-low')`))
    if (w === 390) await api.shot(`${OUT}/r229b-${w}-底部.png`)
  } finally {
    api.close()
  }
}

/* ---------- 2. 触屏拖动 + 再次点按 ---------- */
{
  const api = await open({ width: 390, height: 844, mobile: true, dpr: 2, tag: 'touch' })
  try {
    await api.login()
    await api.ev(`window.__h.click('进入工作区')`)
    await sleep(2400)
    await api.goto('/', 4300)
    const b = await boxOf(api)
    const y = b.y + Math.round(b.h * 0.62)
    // 触屏拖动：首页 → 待办
    await touchDrag(api, { x: b.x + Math.round(b.w * 0.1), y }, { x: b.x + Math.round(b.w * 0.92), y }, 12)
    await api.shot(`${OUT}/r229b-触屏拖动预览.png`)
    log('触屏拖动中未确认', await api.ev(`document.querySelector('#lens-tab-0')?.getAttribute('aria-selected')`))
    await touchEnd(api)
    await sleep(1100)
    log('触屏松手路由', await api.ev('location.hash'))
    await api.shot(`${OUT}/r229b-触屏落定.png`)

    // 再点同一项：只回弹不跳转
    const pre = await api.ev('location.hash')
    await tap(api, b.x + Math.round(b.w * 0.92), y)
    await sleep(200)
    await api.shot(`${OUT}/r229b-再点同一项回弹.png`)
    await sleep(600)
    log('再点同项路由未变', pre === (await api.ev('location.hash')), 'press残留', await api.ev(`JSON.stringify(window.__lensState&&window.__lensState())`))
    log('触屏异常', api.events.filter((e) => e.kind === 'exc').length || '无')
  } finally {
    api.close()
  }
}

/* ---------- 3. 低配档 + CPU 节流帧耗时 ---------- */
{
  const api = await open({ width: 390, height: 844, mobile: true, dpr: 3, tag: 'perf' })
  try {
    await api.login()
    await api.ev(`window.__h.click('进入工作区')`)
    await sleep(2400)
    await api.goto('/lens-demo', 4200)

    // 高画质档：拖动时采样
    await api.ev(FPS_SAMPLER)
    const b = await boxOf(api)
    const y = b.y + Math.round(b.h * 0.62)
    await touchDrag(api, { x: b.x + Math.round(b.w * 0.15), y }, { x: b.x + Math.round(b.w * 0.85), y }, 16)
    await touchEnd(api)
    await sleep(500)
    log('高清档(DPR3)拖动帧', await api.ev(`JSON.stringify(window.__fpsSample)`))
    await api.shot(`${OUT}/r229b-高清档.png`)

    // 省电档
    await api.ev(`window.__h.click('省电')`)
    await sleep(600)
    const g2 = await api.ev(`JSON.stringify(window.__lensGeo&&window.__lensGeo())`)
    log('省电档 cvBuf', JSON.parse(g2 || '{}').cvBuf, 'low', await api.ev(`!!document.querySelector('.lens-nav.is-low')`))
    await api.ev(FPS_SAMPLER)
    await touchDrag(api, { x: b.x + Math.round(b.w * 0.85), y }, { x: b.x + Math.round(b.w * 0.15), y }, 16)
    await touchEnd(api)
    await sleep(500)
    log('省电档拖动帧', await api.ev(`JSON.stringify(window.__fpsSample)`))
    await api.shot(`${OUT}/r229b-省电档.png`)

    // CPU 4 倍降速
    await api.ev(`window.__h.click('高画质')`)
    await sleep(400)
    await api.cmd('Emulation.setCPUThrottlingRate', { rate: 4 })
    await api.ev(FPS_SAMPLER)
    await touchDrag(api, { x: b.x + Math.round(b.w * 0.15), y }, { x: b.x + Math.round(b.w * 0.85), y }, 12)
    await touchEnd(api)
    await sleep(700)
    log('限速4x拖动帧', await api.ev(`JSON.stringify(window.__fpsSample)`), '自动降档', await api.ev(`!!document.querySelector('.lens-nav.is-low')`))
    await api.cmd('Emulation.setCPUThrottlingRate', { rate: 1 })
    log('性能异常', api.events.filter((e) => e.kind === 'exc').length || '无')
  } finally {
    api.close()
  }
}

/* ---------- 4. 内容滚到底不被遮挡 ---------- */
{
  const api = await open({ width: 390, height: 844, mobile: true, dpr: 2, tag: 'scroll' })
  try {
    await api.login()
    await api.ev(`window.__h.click('进入工作区')`)
    await sleep(2400)
    await api.goto('/projects', 4800)
    await api.ev(`(()=>{const s=[...document.querySelectorAll('div')].find(e=>e.className.includes('overflow-y-auto'));if(s)s.scrollTop=s.scrollHeight})()`)
    await sleep(700)
    const gap = await api.ev(`(()=>{const n=document.querySelector('.lens-nav');if(!n)return {err:'no nav'};const nr=n.getBoundingClientRect();let best=null,pb=0;for(const e of document.querySelectorAll('.scroll-thin')){const v=parseFloat(getComputedStyle(e).paddingBottom)||0;if(e.scrollHeight>e.clientHeight+10&&v>=pb){best=e;pb=v}}if(!best)return {err:'no scroll area'};best.scrollTop=best.scrollHeight;const lr=best.lastElementChild.getBoundingClientRect();return {padBottom:pb,lastBottom:Math.round(lr.bottom),navTop:Math.round(nr.top),clear:Math.round(nr.top-lr.bottom),atEnd:Math.abs(best.scrollTop+best.clientHeight-best.scrollHeight)<4}})()`)
    log('滚到底留白', JSON.stringify(gap))
    await api.shot(`${OUT}/r229b-滚到底.png`)
  } finally {
    api.close()
  }
}
log('DONE2')
