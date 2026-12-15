import { createApp, defineComponent, h } from 'vue'
import ConnectionGate from './components/auth/ConnectionGate.vue'
import { logoutFromServer } from './data/serverSession'
import { setRemoteRecalc } from './automation/rules'
import { apiPost } from './data/remote'
import './styles/index.css'
import './styles/motion.css'
import './styles/ios26.css'
import './styles/field.css'

/* 数据层失败的统一出口：没有自带 try/catch 的卡片页/详情页，
   会让取数 Promise 变成未处理拒绝；这里只上网给类错误，业务校验错误不打扰用户。 */
const NETWORKISH = /failed to fetch|networkerror|load failed|timeout|timed out|econnrefused|bad gateway|gateway|429|502|503|504/i
function reportDataFail(msg: string) {
  window.dispatchEvent(new CustomEvent('projectos:data-error', { detail: msg }))
}
window.addEventListener('unhandledrejection', (e) => {
  const raw = e.reason as unknown
  const msg = raw instanceof Error ? raw.message : typeof raw === 'string' ? raw : ''
  if (msg && NETWORKISH.test(msg)) reportDataFail(msg.slice(0, 80))
})

const Root = defineComponent({
  setup() {
    let running = false
    /* 会话失效（任意业务请求 401）：一次性收敛到登录页，绝不整页 reload。
       原先用 location.reload()，而 nginx 只按「cookie 是否存在」放行，
       8 小时后服务端会话已过期但 cookie 还在 → 重载后依旧 401 → 再重载，
       手机上就表现为「页面一直在刷新」。 */
    window.addEventListener('projectos:auth-expired', () => {
      const KEY = 'projectos.authExpiredAt'
      let last = 0
      try { last = Number(sessionStorage.getItem(KEY) || 0) } catch { /* 隐私模式 */ }
      if (Date.now() - last < 10000) return
      try { sessionStorage.setItem(KEY, String(Date.now())) } catch { /* 隐私模式 */ }
      let jumped = false
      const go = (): void => {
        if (jumped) return
        jumped = true
        try {
          sessionStorage.removeItem('projectos.server.session')
          sessionStorage.removeItem('projectos.server.csrf')
          sessionStorage.removeItem('projectos.server.workspace')
        } catch { /* 隐私模式 */ }
        location.replace('/login.html?next=' + encodeURIComponent(location.pathname + location.hash))
      }
      /* 先让服务端把 HttpOnly cookie 清掉，nginx 的登录闸门才会放行登录页 */
      void logoutFromServer().catch(() => undefined).finally(go)
      window.setTimeout(go, 900)
    })
    async function start(): Promise<void> {
      if (running) return
      running = true
      const module = await import('./startApplication')
      void module
    }
    return () => h(ConnectionGate, { onReady: start })
  },
})

if (new URLSearchParams(location.search).get('perf') === 'lite') document.documentElement.dataset.perf = 'lite'
/* 进度重算交给服务端：前端只发一个「请重算」的请求，不再回写整条项目 */
setRemoteRecalc(async (projectId) => {
  const r = await apiPost<{ progress: number }>(`/projects/${encodeURIComponent(projectId)}/recalc`)
  return r.progress
})

const app = createApp(Root)

/**
 * 渲染期错误兜底：某个页面里一行数据格式不对，不应把整站变成白屏。
 * 记一条可读日志（生产也能在控制台/上报里看到），页面继续可用。
 */
app.config.errorHandler = (err, _instance, info) => {
  const msg = err instanceof Error ? err.message : String(err)
  console.error(`[vue] ${info}: ${msg}`, err)
  window.dispatchEvent(new CustomEvent('projectos:data-error', { detail: `页面渲染异常（${info}），可刷新重试` }))
}

app.mount('#app')

/* 离线壳：注册 Service Worker，断网时仍能打开应用外壳（数据仍走索引库/离线队列） */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js')
      // 手机端常驻标签页会长期用旧外壳：注册完主动查一次更新，拿到新版立即接管
      .then((reg) => reg.update().catch(() => undefined))
      .catch(() => undefined)
  })
}
