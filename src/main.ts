import { createApp, defineComponent, h } from 'vue'
import ConnectionGate from './components/auth/ConnectionGate.vue'
import './styles/index.css'

const Root = defineComponent({
  setup() {
    let running = false
    window.addEventListener('projectos:auth-expired', () => location.reload())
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
createApp(Root).mount('#app')
