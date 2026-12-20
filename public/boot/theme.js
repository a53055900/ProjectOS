/* 首屏防闪烁：在 CSS 应用前确定主题（r207 从 index.html 内联脚本外置，为 CSP 去掉 unsafe-inline） */
(function () {
  try {
    var mode = localStorage.getItem('theme') || 'system'
    var dark = mode === 'dark' || (mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
    var root = document.documentElement
    root.setAttribute('data-theme', dark ? 'dark' : 'light')
    root.style.colorScheme = dark ? 'dark' : 'light'
  } catch (e) {}
})()
