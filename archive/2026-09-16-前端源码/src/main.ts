import { createApp } from 'vue'
import { createPinia } from 'pinia'
import 'dayjs/locale/zh-cn'
import dayjs from 'dayjs'
import App from './App.vue'
import { router } from './router'
import './styles/index.css'
import { db } from './database'
import { seedIfEmpty } from './database/seed'
import { toolService } from './services/toolService'
import { DEFAULT_SETTINGS, useSettingsStore } from './stores/settings'

dayjs.locale('zh-cn')

/** 致命错误提示：bootstrap 失败时仍尽量挂载应用，避免整页白屏 */
function showFatalBanner(message: string) {
  const el = document.createElement('div')
  el.style.cssText =
    'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:9999;max-width:90vw;' +
    'padding:12px 16px;border-radius:14px;background:rgba(220,38,38,.92);color:#fff;' +
    'font:13px/1.5 -apple-system,"PingFang SC",sans-serif;' +
    'box-shadow:0 18px 44px -18px rgba(0,0,0,.8);backdrop-filter:blur(12px);'
  el.textContent = '初始化失败：' + message + '（数据可能为空，请刷新重试）'
  document.body.appendChild(el)
}

async function bootstrap() {
  try {
    // 首次运行生成演示数据（全部写入本地 IndexedDB）
    await seedIfEmpty()
    await toolService.refreshOverdue()
  } catch (e) {
    // 即便初始化失败也继续挂载应用，避免白屏；用可见提示代替静默崩溃
    console.error('[bootstrap] 初始化失败:', e)
    showFatalBanner(e instanceof Error ? e.message : String(e))
  }

  const pinia = createPinia()

  // 首个路由守卫需要真实角色：挂载前把持久化设置（含 currentRole）水合进 store，
  // 否则刷新时守卫会按默认「老板」放行，随后角色才生效 → 越权看到财务/成本页。
  try {
    const s = await db.settings.get('app')
    useSettingsStore(pinia).settings = s ? { ...DEFAULT_SETTINGS, ...s } : { ...DEFAULT_SETTINGS }
  } catch (e) {
    console.error('[bootstrap] 设置水合失败，角色回退为默认:', e)
  }

  const app = createApp(App)
  app.use(pinia)
  app.use(router)
  // 全局运行时错误兜底：渲染/生命周期钩子内的未捕获错误集中留痕，避免静默崩溃（局部由 ErrorBoundary 降级）
  app.config.errorHandler = (err, _instance, info) => {
    console.error('[app] 运行时错误：', err, '\ninfo:', info)
  }
  app.mount('#app')

  // 便于在控制台排查本地数据
  Object.assign(window, { __db: db })
}

void bootstrap()
