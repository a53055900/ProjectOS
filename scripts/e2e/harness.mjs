import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'

export const BASE = process.env.POS_BASE || 'https://221.208.204.178:18882'
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const HELPERS = `
window.__h = {
  vis(e){const r=e.getBoundingClientRect();const s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none'},
  set(el,v){const proto=Object.getPrototypeOf(el);const d=Object.getOwnPropertyDescriptor(proto,'value')?.set||Object.getOwnPropertyDescriptor(el.constructor.prototype,'value').set;d.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));el.dispatchEvent(new Event('blur',{bubbles:true}))},
  clickable(){return [...document.querySelectorAll('button,a,[role=button],[class*=btn],[class*=Btn],.el-button')].filter(e=>__h.vis(e)).filter(e=>{const t=(e.innerText||'').trim();return t.length>0&&t.length<24})},
  byText(t, exact){const list=__h.clickable();return list.filter(e=>{const s=(e.innerText||e.textContent||'').trim().replace(/\\s+/g,'');const q=t.replace(/\\s+/g,'');return exact? s===q : s.includes(q)})},
  click(t, exact){const l=__h.byText(t,exact);if(!l.length)return 'NOTFOUND:'+t;const e=l[l.length-1];e.scrollIntoView({block:'center'});e.click();return 'OK:'+t},
  buttons(){return __h.clickable().map(e=>(e.innerText||e.textContent||'').trim().replace(/\\s+/g,' ')).filter(Boolean)},
  inputs(){return [...document.querySelectorAll('input,textarea,select')].filter(__h.vis).map((e,i)=>({i,tag:e.tagName,type:e.type||'',ph:e.placeholder||'',v:e.value,lab:(e.closest('label')?.innerText||e.getAttribute('aria-label')||'').slice(0,20)}))},
  setByLabel(lab,v){const inps=[...document.querySelectorAll('input,textarea')].filter(__h.vis);const hit=inps.find(e=>(e.placeholder||'').includes(lab)||(e.closest('label')?.innerText||'').includes(lab)||(e.getAttribute('aria-label')||'').includes(lab));if(!hit)return 'NOFIELD:'+lab;__h.set(hit,v);return 'OK:'+lab},
  toast(){return [...document.querySelectorAll('.el-message,.el-notification,[class*=toast],[class*=Toast],[role=alert]')].map(e=>e.innerText.trim()).filter(Boolean)},
  text(){return document.body.innerText},
  overflow(){const o=[];document.querySelectorAll('body *').forEach(e=>{const b=e.getBoundingClientRect();if(b.width>0&&b.height>0&&b.right>innerWidth+1&&getComputedStyle(e).position!=='fixed')o.push(e.tagName+'.'+String(e.className||'').split(' ').slice(0,2).join('.')+'@'+Math.round(b.right))});return {sw:document.documentElement.scrollWidth,iw:innerWidth,n:o.length,top:o.slice(0,5)}},
  rows(){return document.querySelectorAll('.el-table__row,tbody tr,[class*=row][class*=table]').length},
  scopeRoot(){
    const c=[...document.querySelectorAll('.glass-sheet,.glass-modal,[role=dialog],[class*=sheet],[class*=Sheet],[class*=dialog],[class*=Dialog],[class*=modal],[class*=Modal],[class*=drawer]')]
      .filter(__h.vis).filter(e=>{const r=e.getBoundingClientRect();if(!(r.width>280&&r.width<innerWidth-40&&r.height>140))return false;return !!e.querySelector('input,textarea,select,button')});
    if(!c.length)return document;
    return c.sort((a,b)=>b.getBoundingClientRect().width-a.getBoundingClientRect().width)[0];
  },
  pick(lab, sel){
    const target=lab.replace(/\\s+/g,'');
    const root=__h.scopeRoot();
    const els=[...root.querySelectorAll(sel)].filter(__h.vis).filter(e=>!['range','checkbox','radio'].includes(e.type));
    let best=null,bd=-1,bl=1e9;
    for(const e of els){
      let n=e,d=0;
      while(n&&d<6){
        const t=(n.innerText||'').replace(/\\s+/g,'');
        if(t.includes(target)&&t.length<180){ if(d>bd||(d===bd&&t.length<bl)){best=e;bd=d;bl=t.length} break }
        n=n.parentElement;d++;
      }
    }
    return best;
  },
  fillLab(lab,val){
    const root=__h.scopeRoot();
    const els=[...root.querySelectorAll('input,textarea')].filter(__h.vis).filter(e=>!['range','checkbox','radio'].includes(e.type));
    const exact=els.filter(e=>{const w=e.parentElement;const t=((w&&w.innerText)||'').replace(/\s+/g,'');const l=lab.replace(/\s+/g,'');return t.startsWith(l)&&t.length<l.length+12});
    if(exact.length){__h.set(exact[0],val);return 'OK'}
    const e=__h.pick(lab,'input,textarea');if(!e)return 'NOFIELD:'+lab;__h.set(e,val);return 'OK'
  },
  fillIdx(i,val){const root=__h.scopeRoot();const els=[...root.querySelectorAll('input,textarea')].filter(__h.vis).filter(e=>!['range','checkbox','radio'].includes(e.type));const e=els[i];if(!e)return 'NOIDX:'+i;__h.set(e,val);return 'OK'},
  selIdx(i,opt){const root=__h.scopeRoot();const ss=[...root.querySelectorAll('select')].filter(__h.vis);const s=ss[i];if(!s)return 'NOIDX:'+i;const o=[...s.options].find(x=>x.text.includes(opt));if(!o)return 'NOOPT:'+opt;s.value=o.value;s.dispatchEvent(new Event('change',{bubbles:true}));return 'OK'},
  fillDate(lab,val){
    if(lab){const e=__h.pick(lab,'input[type=date]');if(e){__h.set(e,val);return 'OK'}}
    const e=[...document.querySelectorAll('input[type=date]')].filter(__h.vis).find(x=>!x.value||x.value===''||true);
    if(!e)return 'NODATE';
    const empty=[...document.querySelectorAll('input[type=date]')].filter(__h.vis).filter(x=>!x.value);const t=empty[0]||e;__h.set(t,val);return 'OK'
  },
  selByOpt(lab,opt){
    const root=__h.scopeRoot();
    let list=[...root.querySelectorAll('select')].filter(__h.vis).filter(e=>[...e.options].some(o=>o.text.trim()===opt));
    if(!list.length) list=[...document.querySelectorAll('select')].filter(__h.vis).filter(e=>[...e.options].some(o=>o.text.trim()===opt));
    if(!list.length)return 'NOOPT:'+opt;
    let target=list[0];
    if(lab){const l=lab.replace(/\s+/g,'');const withLab=list.filter(e=>{let n=e,d=0;while(n&&d<6){const t=(n.innerText||'').replace(/\s+/g,'');if(t.includes(l)&&t.length<180)return true;n=n.parentElement;d++}return false});if(withLab.length)target=withLab[0]}
    const o=[...target.options].find(x=>x.text.trim()===opt);target.value=o.value;target.dispatchEvent(new Event('change',{bubbles:true}));return 'OK'
  },
  selLab(lab,opt){
    const e=__h.pick(lab,'select');if(!e)return 'NOSELECT:'+lab;
    const o=[...e.options].find(x=>x.text.trim().includes(opt));if(!o)return 'NOOPT:'+opt+' in '+[...e.options].map(x=>x.text).join('|');
    e.value=o.value;e.dispatchEvent(new Event('change',{bubbles:true}));return 'OK'
  },
  selText(opt){const ss=[...document.querySelectorAll('select')].filter(__h.vis);for(const s of ss){const o=[...s.options].find(x=>x.text.trim()===opt);if(o){s.value=o.value;s.dispatchEvent(new Event('change',{bubbles:true}));return 'OK'}}return 'NOOPT:'+opt},
  save(re){
    const list=__h.clickable().filter(e=>{const t=(e.innerText||'').replace(/\\s+/g,'');if(!t||t.length>12)return false;return re?new RegExp(re).test(t):/^(保存|确认|提交|创建|添加|确定)/.test(t)&&!/取消|关闭|删除/.test(t)});
    if(!list.length)return 'NOSAVE';
    const e=list[list.length-1];e.scrollIntoView({block:'center'});e.click();return 'OK:'+e.innerText.trim()
  },
  dlg(){const c=[...document.querySelectorAll('[class*=dialog],[class*=modal],[class*=sheet],[class*=drawer]')].filter(__h.vis).map(e=>e.innerText.replace(/\\s+/g,' ').trim());return c.sort((a,b)=>b.length-a.length)[0]||''},
  dialogs(){return [...document.querySelectorAll('[class*=dialog],[class*=modal],[class*=sheet],[class*=drawer]')].filter(__h.vis).length},
  blank(){const t=document.body.innerText.replace(/\\s+/g,'');return t.length}
}
`

export async function open({ width = 1440, height = 900, mobile = false, dpr = 1, tag = 'e2e' } = {}) {
  const PORT = 9500 + (Date.now() % 400), PROFILE = `/tmp/${tag}${Date.now()}`
  const chrome = spawn('/usr/local/bin/chromium', [
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`, '--remote-allow-origins=*',
    '--headless=new', '--ignore-certificate-errors', '--allow-insecure-localhost', '--no-sandbox',
    '--disable-gpu', '--disable-dev-shm-usage', `--window-size=${width},${height}`, 'about:blank',
  ], { stdio: 'ignore' })

  const getJSON = (p) => new Promise((res, rej) => http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)) } catch (e) { rej(e) } }) }).on('error', rej))
  let target
  for (let i = 0; i < 80; i++) { try { const l = await getJSON('/json/list'); target = l.find((t) => t.type === 'page'); if (target) break } catch { } await sleep(400) }
  if (!target) throw new Error('chrome not ready')

  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((r) => (ws.onopen = r))
  let id = 0; const pending = new Map()
  const events = []          // {kind, text, url}
  let stepName = 'boot'
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails
      events.push({ kind: 'exc', step: stepName, text: String(d.exception?.description || d.text).slice(0, 800) })
    }
    if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) {
      const t = m.params.args.map((a) => String(a.value ?? a.description ?? '')).join(' ').slice(0, 500)
      if (t.trim()) events.push({ kind: 'con-' + m.params.type, step: stepName, text: t })
    }
    if (m.method === 'Page.javascriptDialogOpening') {
      events.push({ kind: 'dialog', step: stepName, text: m.params.type + ' ' + m.params.message })
      ws.send(JSON.stringify({ id: ++id, method: 'Page.handleJavaScriptDialog', params: { accept: true } }))
    }
    if (m.method === 'Network.responseReceived' && /\/api\//.test(m.params.response.url)) {
      const s = m.params.response.status
      if (s >= 400) events.push({ kind: 'http', step: stepName, text: s + ' ' + m.params.response.url.replace(BASE, '') })
    }
    if (m.method === 'Network.loadingFailed' && !/ERR_ABORTED/.test(m.params.errorText)) {
      events.push({ kind: 'netfail', step: stepName, text: m.params.errorText + ' ' + (m.params.requestId || '') })
    }
  }
  const cmd = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })) })
  const ev = async (expr) => {
    const r = await cmd('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
    if (r.result?.exceptionDetails) return 'EVAL_ERR ' + (r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text).slice(0, 400)
    return r.result?.result?.value
  }

  await cmd('Page.enable'); await cmd('Runtime.enable'); await cmd('Network.enable')
  await cmd('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile })
  if (mobile) await cmd('Emulation.setTouchEmulationEnabled', { enabled: true })

  const api = {
    cmd, ev, events, chrome, ws,
    setStep(n) { stepName = n },
    async inject() { return ev(HELPERS) },
    async goto(hash, wait = 3500) { await cmd('Page.navigate', { url: BASE + '/?#' + hash }); await sleep(wait); await ev(HELPERS) },
    async inApp(hash, wait = 3000) { await ev(`location.hash = ${JSON.stringify('#' + hash)}`); await sleep(wait) },
    async shot(file) { const s = await cmd('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }); fs.writeFileSync(file, Buffer.from(s.result.data, 'base64')) },
    async upload(selector, file) {
      const doc = await cmd('DOM.getDocument', { depth: 1 })
      const q = await cmd('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector })
      if (!q.result?.nodeId) return 'NONODE'
      await cmd('DOM.setFileInputFiles', { files: [file], nodeId: q.result.nodeId })
      return 'OK'
    },
    async login(user = 'admin', pw = 'Xm@2026#Gc') {
      await cmd('Page.navigate', { url: BASE + '/login.html#/login' }); await sleep(6000)
      await ev(HELPERS)
      await ev(`(()=>{const set=(el,v)=>{const d=Object.getOwnPropertyDescriptor(el.constructor.prototype,'value').set;d.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))};const ins=[...document.querySelectorAll('input')];set(ins[0],${JSON.stringify(user)});set(ins[1],${JSON.stringify(pw)});const b=[...document.querySelectorAll('button')].find(x=>/登\\s*录/.test(x.textContent));b&&b.click()})()`)
      await sleep(7000)
      await ev(HELPERS)
      return ev('location.href')
    },
    close() { try { ws.close() } catch { } try { chrome.kill('SIGKILL') } catch { } },
  }
  await ev(HELPERS)
  return api
}

export function summarize(events) {
  const out = {}
  for (const e of events) {
    const k = e.step || 'boot'
    ;(out[k] ||= []).push(`${e.kind}: ${e.text}`)
  }
  return out
}