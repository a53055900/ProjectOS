/**
 * 全站巡检（可重复执行）：桌面 24 页 / 手机 24 页
 *
 * 用法：
 *   POS_BASE=https://127.0.0.1:<隧道端口> npm run e2e:sweep
 *   POS_BASE=... MOBILE=1 npm run e2e:sweep
 *
 * 判定口径（r213 固化）：
 *   - small：正文里 <12px 的文本元素数，必须为 0（含头像缩写等图形内文字）
 *   - 溢出：元素右边缘出屏数；甘特与分段控件本身是容器内横滚，进白名单
 *   - events：未捕获异常、非 401 的 4xx/5xx、网络失败，必须为空
 *
 * 退出码：0 通过；1 有异常事件或非白名单溢出；2 出现 <12px 文本
 */
import { open } from './harness.mjs'

const MOBILE = process.env.MOBILE === '1'
const PAGES = [
  '/', '/projects', '/tasks', '/reports', '/todos', '/contracts', '/costs', '/settlement', '/labor',
  '/quotes', '/inventory', '/inventory?tab=docs', '/materials', '/photos', '/checkin', '/documents',
  '/audit', '/settings', '/schedule', '/surveys', '/data-center', '/ops/ip', '/risks', '/acceptance',
]
/** 设计上就是横向滚动容器的页面 */
const SCROLL_OK = new Set(['/schedule', '/settlement'])

const m = await open({ width: MOBILE ? 390 : 1440, height: MOBILE ? 844 : 950, mobile: MOBILE, tag: 'sweep' })
await m.login(process.env.POS_USER || 'admin', process.env.POS_PASS || 'Xm@2026#Gc')

const rows = []
for (const p of PAGES) {
  m.setStep(p)
  await m.goto(p, 2600)
  const r = await m.ev(`(()=>{
    const o = __h.overflow()
    const small = [...document.querySelectorAll('body *')].filter(e=>{
      const t=(e.innerText||'').trim(); if(!t) return false
      const s=getComputedStyle(e); const px=parseFloat(s.fontSize)
      return px>0 && px<12 && s.display!=='none'
    }).length
    return { sw:o.sw, iw:o.iw, n:o.n, small, len:document.body.innerText.length,
             head:(document.querySelector('h1')?.textContent||'').trim().slice(0,20) }
  })()`)
  rows.push({ p, ...r })
}

const fatal = m.events.filter((e) => e.kind === 'exc' || e.kind === 'netfail' || (e.kind === 'http' && !/401/.test(e.text)))
const overflowBad = rows.filter((r) => r.n > 0 && !SCROLL_OK.has(r.p))
const smallBad = rows.filter((r) => r.small > 0)
const thin = rows.filter((r) => r.len < 60)

console.log(JSON.stringify({
  mode: MOBILE ? 'mobile' : 'desktop',
  pages: rows.length,
  overflowBad: overflowBad.map((b) => ({ p: b.p, n: b.n, sw: b.sw })),
  smallBad: smallBad.map((b) => ({ p: b.p, small: b.small })),
  thin: thin.map((b) => ({ p: b.p, len: b.len })),
  events: fatal.map((e) => `${e.kind} ${e.step} ${e.text}`).slice(0, 10),
}, null, 1))

await m.close()
const code = fatal.length || overflowBad.length ? 1 : smallBad.length ? 2 : 0
process.exit(code)