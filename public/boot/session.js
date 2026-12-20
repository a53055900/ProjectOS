/* 统一登录入口（r207 外置）：只看服务端会话是否 401。
   不依赖 sessionStorage —— iOS 新建标签页/主屏图标打开时它常为空，会造成反复跳登录。
   403（比如还没设密码）必须交给应用处理，否则来回踢成死循环。
   手机端防抖：8 秒内只允许自动跳一次，第二跳直接放行给应用，绝不成环。 */
(function () {
  try {
    var KEY = 'projectos.bootJumpAt'
    var now = Date.now()
    var last = 0
    try { last = Number(localStorage.getItem(KEY) || 0) } catch (e) {}
    if (now - last < 8000) return
    fetch('/api/v1/auth/session', { credentials: 'include', cache: 'no-store' })
      .then(function (r) {
        if (r.status === 401) {
          try { localStorage.setItem(KEY, String(Date.now())) } catch (e) {}
          try {
            sessionStorage.removeItem('projectos.server.session')
            sessionStorage.removeItem('projectos.server.csrf')
          } catch (e) {}
          location.replace('/login.html?next=' + encodeURIComponent(location.pathname + location.hash))
        } else {
          try { localStorage.removeItem(KEY) } catch (e) {}
        }
      })
      .catch(function () { /* 断网交给应用外壳与离线队列 */ })
  } catch (e) {}
})()
