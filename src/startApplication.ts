import { createApp } from 'vue'
import { createPinia } from 'pinia'
import dayjs from 'dayjs'
import App from './App.vue'
import { router } from './router'
import { db, LEGACY_DATABASE_NAME, DATABASE_INITIALIZED_KEY } from './database'
import { seedIfEmpty } from './database/seed'
import { dataMode } from './data/mode'
import { toolService } from './services/toolService'
import { DEFAULT_SETTINGS, useSettingsStore } from './stores/settings'

dayjs.locale('zh-cn')

async function startApplication(): Promise<void> {
  try {
    if (dataMode.value === 'local' && db.name === LEGACY_DATABASE_NAME && !localStorage.getItem(DATABASE_INITIALIZED_KEY)) {
      if (!(await db.projects.count())) await seedIfEmpty()
      localStorage.setItem(DATABASE_INITIALIZED_KEY, '1')
    }
    if (dataMode.value !== 'local') await toolService.refreshOverdue()
  } catch (error) { console.error('[bootstrap] 初始化失败:', error) }

  const pinia = createPinia()
  if (dataMode.value === 'local') {
    try {
      const settings = await db.settings.get('app')
      useSettingsStore(pinia).settings = settings ? { ...DEFAULT_SETTINGS, ...settings } : { ...DEFAULT_SETTINGS }
    } catch (error) { console.error('[bootstrap] 设置水合失败:', error) }
  }

  const app = createApp(App)
  app.use(pinia)
  app.use(router)
  app.config.errorHandler = (error, _instance, info) => console.error('[app] runtime error:', error, info)
  app.mount('#app')
  if (dataMode.value === 'local') Object.assign(window, { __db: db })
}

void startApplication()
