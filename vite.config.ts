import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { LIMITS } from './src/constants/limits'

export default defineConfig({
  // 相对 base：dist 可在任意子路径/本地服务下运行，也支持直接双击 index.html 回退
  base: './',
  plugins: [vue(), tailwindcss()],
  resolve: {
    alias: {
      // 必须 decodeURIComponent：URL.pathname 会把中文路径转义成 %E5%8F...，导致解析失败
      '@': decodeURIComponent(new URL('./src', import.meta.url).pathname),
      // @lucide/vue ESM entry is missing in this environment; fall back to CJS build
      '@lucide/vue': decodeURIComponent(new URL('./node_modules/@lucide/vue/dist/cjs/lucide-vue.js', import.meta.url).pathname),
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
        manualChunks: {
          echarts: ['echarts'],
          vendor: ['vue', 'vue-router', 'pinia', 'dexie'],
        },
      },
    },
  },
})
