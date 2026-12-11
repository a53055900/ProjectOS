import { createApp } from 'vue'
import { createPinia } from 'pinia'
import dayjs from 'dayjs'
import App from './App.vue'
import { router } from './router'
import { toolService } from './services/toolService'
import { clearLocalBusinessData } from './data/clearLocalBusinessData'

dayjs.locale('zh-cn')

async function startApplication(): Promise<void> {
  try { await clearLocalBusinessData() }
  catch (error) { console.error('[bootstrap] 清理旧本地业务数据失败:', error) }
  try {
    await toolService.refreshOverdue()
  } catch (error) { console.error('[bootstrap] 初始化失败:', error) }

  const pinia = createPinia()
  // Settings are hydrated by the remote-backed app store after authentication.

  const app = createApp(App)
  app.use(pinia)
  app.use(router)
  app.config.errorHandler = (error, _instance, info) => console.error('[app] runtime error:', error, info)
  app.mount('#app')
}

void startApplication()
