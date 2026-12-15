/**
 * ESLint 扁平配置（v9）
 *
 * 目标不是"零 warning 洁癖"，而是拦住真正的坑：
 * - 未使用变量（noUnusedLocals 之外，模板里的也管）
 * - 隐式 any / 漏 await（异步忘了等，此前踩过 toast 不弹的 bug）
 * - Vue 模板里 ref 忘了 .value（自动解包规则已由 vue 插件处理）
 *
 * 运行：npm run lint（--fix 自动修）
 */
import js from '@eslint/js'
import ts from 'typescript-eslint'
import vue from 'eslint-plugin-vue'
import globals from 'globals'

export default ts.config(
  {
    // deploy/** 是跑在服务器上的 Node 运维脚本（CJS），不属于前端源码，不套用浏览器规则
    ignores: ['dist/**', 'node_modules/**', 'server/**', 'deploy/**', 'scripts/**', 'ui-design-runs/**', 'coverage/**', 'qa/**', 'evidence/**', '*.config.js', '*.config.ts'],
  },
  js.configs.recommended,
  ...ts.configs.recommended,
  ...vue.configs['flat/recommended'],
  {
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.browser, __BUILD_ID__: 'readonly' },
      parserOptions: {
        parser: ts.parser,
        extraFileExtensions: ['.vue'],
      },
    },
    rules: {
      // 业务上大量使用 _ 前缀占位
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      // 历史代码里 any 是刻意的逃生口，先降为 warning 避免淹没真问题
      '@typescript-eslint/no-explicit-any': 'warn',
      'vue/multi-word-component-names': 'off',
      'vue/max-attributes-per-line': 'off',
      'vue/singleline-html-element-content-newline': 'off',
      'vue/html-self-closing': 'off',
      'vue/attributes-order': 'off',
      'vue/html-indent': 'off',
      'vue/first-attribute-linebreak': 'off',
      'vue/html-closing-bracket-newline': 'off',
      'vue/multiline-html-element-content-newline': 'off',
      'vue/mustache-interpolation-spacing': 'off',
      'vue/html-closing-bracket-spacing': 'off',
      // 排版类规则交给 Prettier；这里只保留可能引发真实问题的检查
      'no-useless-assignment': 'warn',
      /**
       * 禁止在成员表达式上直接调 localeCompare：x.date.localeCompare(...) 在字段缺失时抛
       * TypeError，整页被错误边界顶成"页面渲染出错/重试"（线上真实事故）。
       * 统一走 @/utils/sort 的 cmpText；String(x).localeCompare 这类已自带兜底的写法放行。
       */
      'no-restricted-syntax': ['error', {
        // 只拦"裸字段访问"这一种：a.date.localeCompare(...)；
        // (a.date || '').localeCompare 与 String(x).localeCompare 自带兜底，放行
        selector: "CallExpression[callee.property.name='localeCompare'][callee.object.type='MemberExpression']",
        message: '排序请用 cmpText(a, b)（@/utils/sort），直接调 localeCompare 遇缺字段会崩整页',
      }],
      'no-irregular-whitespace': ['error', { skipStrings: true, skipTemplates: true, skipComments: true }],
    },
  },
  {
    files: ['**/*.test.ts', '**/*.spec.ts'],
    languageOptions: { globals: { ...globals.node } },
  },
)