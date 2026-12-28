/**
 * 磨砂透镜底部导航验收：桌面 1440×950 + 手机 390×844
 * 覆盖：初始、点按（先响应）、再点同一项（回弹）、横向拖动预览、松手确认、键盘、
 *      磨砂底座确实吃到背后内容（backdrop 可用）、无横向溢出、无报错。
 */
import fs from 'node:fs'
import { open, sleep } from './harness.mjs'

const OUT = process.env.OUT || '/tmp/r229'
fs.mkdirSync(OUT, { recursive: true })

const log = (...a) => console.log(...a)
const box = (api) => api.ev(`(()=>{const e=document.querySelector('.lens-nav');if(!e)return null;const r=e.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}})()`)

async function drag(api, from, to, steps = 10) {
  const c = api.cmd
  await c('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', clickCount: 1 })
  for (let i = 1; i <= steps; i++) {
    const x = from.x + ((to.x - from.x) * i) / steps
    await c('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y: from.y, button: 'left', buttons: 1 })
    await sleep(16)
  }
  await sleep(120)
}

async function clickAt(api, x, y) {
  await api.cmd('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  await sleep(40)
  await api.cmd('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
}

/* ---------------- 桌面：演示页 ---------------- */
{
  const api = await open({ width: 1440, height: 950, tag: 'lens-desk' })
  try {
    api.setStep('demo-login')
    await api.login()
    await api.ev(`window.__h.click('进入工作区')`)
    await sleep(2600)
    api.setStep('demo-open')
    await api.goto('/lens-demo', 4200)
    const b = await box(api)
    log('navBox', JSON.stringify(b))
    if (!b) throw new Error('nav 没渲染')

    const stage = await api.ev(`(()=>{const e=document.querySelector('.lens-stage');const r=e.getBoundingClientRect();return {w:Math.round(r.width),h:Math.round(r.height),ratio:+(r.width/r.height).toFixed(3)}})()`)
    log('stage4x3', JSON.stringify(stage), 'nav占宽', (b.w / stage.w * 100).toFixed(1) + '%')

    const backdrop = await api.ev(`(()=>{const s=getComputedStyle(document.querySelector('.lens-base'));return s.backdropFilter||s.webkitBackdropFilter||'none'})()`)
    log('底座磨砂', backdrop)

    await api.shot(`${OUT}/r229-桌面-演示初始.png`)

    // 点「我的」（第 5 项）
    api.setStep('desk-click-5')
    const y = b.y + Math.round(b.h * 0.72)
    await clickAt(api, b.x + Math.round(b.w * 0.9), y)
    await sleep(120)
    await api.shot(`${OUT}/r229-桌面-点按我的-响应中.png`)
    await sleep(700)
    log('点按后状态', await api.ev(`JSON.stringify(window.__lensState&&window.__lensState())`))
    log('日志', await api.ev(`JSON.stringify((window.__lensLog||[]).slice(-6))`))
    log('实例数', await api.ev(`document.querySelectorAll('.lens-nav').length`))
    await api.shot(`${OUT}/r229-桌面-点按我的-停稳.png`)
    log('选中文案', await api.ev(`document.querySelector('p.min-h-\\[20px\\]')?.innerText || ''`))

    // 再点同一项 → 回弹
    api.setStep('desk-repress')
    await clickAt(api, b.x + Math.round(b.w * 0.9), y)
    await sleep(160)
    await api.shot(`${OUT}/r229-桌面-再点同一项.png`)
    log('回弹文案', await api.ev(`document.querySelector('p.min-h-\\[20px\\]')?.innerText || ''`))
    await sleep(500)

    // 从「我的」横拖回「首页」：预览途经项
    api.setStep('desk-drag')
    await drag(api, { x: b.x + Math.round(b.w * 0.9), y }, { x: b.x + Math.round(b.w * 0.12), y }, 12)
    await api.shot(`${OUT}/r229-桌面-拖动预览.png`)
    const during = await api.ev(`document.querySelector('#lens-tab-0')?.getAttribute('aria-selected')`)
    log('拖动中当前(未确认)', during)
    await api.cmd('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b.x + Math.round(b.w * 0.12), y, button: 'left', clickCount: 1 })
    await sleep(760)
    await api.shot(`${OUT}/r229-桌面-松手确认首页.png`)
    log('松手后确认', await api.ev(`document.querySelector('#lens-tab-0')?.getAttribute('aria-selected')`), await api.ev(`document.querySelector('p.min-h-\\[20px\\]')?.innerText || ''`))

    // 键盘
    api.setStep('desk-key')
    await api.ev(`document.querySelector('.lens-nav').focus()`)
    for (const key of ['ArrowRight', 'ArrowRight']) {
      await api.ev(`(()=>{const el=document.querySelector('.lens-nav');el.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(key)},bubbles:true}))})()`)
      await sleep(620)
    }
    await api.shot(`${OUT}/r229-桌面-键盘切到消息.png`)
    log('键盘后选中', await api.ev(`[...document.querySelectorAll('[role=tab]')].findIndex(e=>e.getAttribute('aria-selected')==='true')`))

    const err = api.events.filter((e) => e.kind === 'exc')
    log('异常', err.length ? JSON.stringify(err.slice(0, 3)) : '无')
  } finally {
    api.close()
  }
}

/* ---------------- 手机：项目实际底部导航 ---------------- */
{
  const api = await open({ width: 390, height: 844, mobile: true, dpr: 2, tag: 'lens-phone' })
  try {
    api.setStep('phone-login')
    await api.login()
    await api.ev(`window.__h.click('进入工作区')`)
    await sleep(2800)
    await api.goto('/', 5000)
    const of = await api.ev(`window.__h.overflow()`)
    log('溢出', JSON.stringify(of))
    const b = await box(api)
    log('手机navBox', JSON.stringify(b))
    await api.shot(`${OUT}/r229-手机-底部导航.png`)

    api.setStep('phone-tap-project')
    // 点第 2 项「项目」
    await clickAt(api, b.x + Math.round(b.w * 0.3), b.y + Math.round(b.h * 0.72))
    await sleep(1100)
    log('点项目后路由', await api.ev('location.hash'))
    await api.shot(`${OUT}/r229-手机-切到项目.png`)

    api.setStep('phone-drag')
    await drag(api, { x: b.x + Math.round(b.w * 0.3), y: b.y + Math.round(b.h * 0.72) }, { x: b.x + Math.round(b.w * 0.9), y: b.y + Math.round(b.h * 0.72) }, 10)
    await api.shot(`${OUT}/r229-手机-拖动预览.png`)
    await api.cmd('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b.x + Math.round(b.w * 0.9), y: b.y + Math.round(b.h * 0.72), button: 'left', clickCount: 1 })
    await sleep(1200)
    log('松手后路由', await api.ev('location.hash'))
    await api.shot(`${OUT}/r229-手机-松手到待办.png`)
    const of2 = await api.ev(`window.__h.overflow()`)
    log('溢出2', JSON.stringify(of2))

    const err = api.events.filter((e) => e.kind === 'exc')
    log('手机异常', err.length ? JSON.stringify(err.slice(0, 3)) : '无')
  } finally {
    api.close()
  }
}
log('DONE')
