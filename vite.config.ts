import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { execSync } from 'node:child_process'
import { LIMITS } from './src/constants/limits'

/** 构建标识：时间戳 + git 短哈希（无 git 时只用时间戳），用于排查"线上跑的是哪一版" */
function buildId(): string {
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
  try {
    const sha = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
    return `${stamp}-${sha}`
  } catch {
    return stamp
  }
}

export default defineConfig({
  define: {
    __BUILD_ID__: JSON.stringify(buildId()),
  },
  // 相对 base：dist 可在任意子路径/本地服务下运行，也支持直接双击 index.html 回退
  base: './',
  plugins: [vue(), tailwindcss()],
  resolve: {
    alias: {
      // 必须 decodeURIComponent：URL.pathname 会把中文路径转义成 %E5%8F...，导致解析失败
      '@': decodeURIComponent(new URL('./src', import.meta.url).pathname),
    },
  },
  server: {
    host: true,
    port: 5173,
  },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: LIMITS.CHUNK_SIZE_WARNING_LIMIT,
    rollupOptions: {
      output: {
        /**
         * 分包策略：
         * - echarts / xlsx / jszip 体积大且只在特定页面用，独立成块按需加载；
         * - 图标包（@lucide/vue）走 ESM 入口可被 tree-shake，但默认会把每个图标拆成一个
         *   小 chunk（几十个请求），这里合并成单个 icons 块；
         * - vue 全家桶 + dexie 进 vendor，随首屏预加载。
         */
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return
          if (id.includes('@lucide/vue')) return 'icons'
          if (id.includes('/echarts/') || id.includes('zrender')) return 'echarts'
          if (id.includes('/xlsx/')) return 'xlsx'
          if (id.includes('jszip')) return 'jszip'
          if (id.includes('/animejs/')) return 'anime'
          if (/node_modules\/(vue|@vue|vue-router|pinia|dexie)\//.test(id)) return 'vendor'
          return
        },
      },
    },
  },
})
