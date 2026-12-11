/* ProjectOS 离线壳：页面导航走网络优先（断网回落到缓存壳），静态资源走缓存优先
 *
 * 关键约束：导航响应只有「未被重定向的 200」才能写进 index.html 缓存。
 * 否则登录闸门把 / 302 到 /login.html 时，登录页会被当成应用壳缓存下来，
 * 手机上每次打开就都像"回登录页 / 一直在刷新"。 */
const CACHE = 'projectos-shell-v3'
const SHELL = ['./', './index.html', './manifest.webmanifest']

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL).catch(() => undefined))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api/')) return

  // 页面导航：网络优先，断网时给回缓存的应用壳
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          // 只缓存真正的应用壳：非重定向、非错误、同源基础响应
          if (res.ok && !res.redirected && res.type === 'basic') {
            const copy = res.clone()
            caches.open(CACHE).then((c) => c.put('./index.html', copy)).catch(() => undefined)
          }
          return res
        })
        .catch(() => caches.match('./index.html').then((hit) => hit || caches.match('./'))),
    )
    return
  }

  // 静态资源：缓存优先，后台更新
  event.respondWith(
    caches.match(req).then((hit) => {
      if (hit) {
        fetch(req)
          .then((res) => res.ok && caches.open(CACHE).then((c) => c.put(req, res.clone())))
          .catch(() => undefined)
        return hit
      }
      return fetch(req)
        .then((res) => {
          if (res.ok && /\.(js|css|woff2?|png|jpg|jpeg|svg|webp|ico)$/i.test(url.pathname)) {
            const copy = res.clone()
            caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => undefined)
          }
          return res
        })
        .catch(() => hit)
    }),
  )
})