import { defineConfig } from 'vitest/config'
import path from 'node:path'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/setup-env.ts'],
    // 每个测试文件用独立的临时 SQLite，避免跨文件污染
    pool: 'forks',
    poolOptions: { forks: { singleFork: false } },
    testTimeout: 30_000,
  },
  resolve: {
    alias: [
      { find: /^@\/database$/, replacement: path.resolve(__dirname, 'src/bridge/database.ts') },
      { find: /^@\/utils$/, replacement: path.resolve(__dirname, '../src/utils/index.ts') },
      { find: /^@\/constants$/, replacement: path.resolve(__dirname, '../src/constants/index.ts') },
      { find: /^@\/constants\/(.*)$/, replacement: path.resolve(__dirname, '../src/constants/$1') },
      { find: /^@\/models$/, replacement: path.resolve(__dirname, '../src/models/index.ts') },
      { find: /^@\/metrics\/(.*)$/, replacement: path.resolve(__dirname, '../src/metrics/$1') },
      { find: /^@\/automation\/rules$/, replacement: path.resolve(__dirname, '../src/automation/rules.ts') },
      { find: /^@\/automation\/engine$/, replacement: path.resolve(__dirname, '../src/automation/engine.ts') },
      { find: /^@\/services\/auditService$/, replacement: path.resolve(__dirname, 'src/bridge/services.ts') },
    ],
  },
})
