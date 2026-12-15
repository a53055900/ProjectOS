/*
 * 已停用的 Service Worker（自毁版）。
 *
 * 原因：线上是自签证书的 HTTPS，iOS Safari 的 SW 内部 fetch 不认用户的证书例外，
 * 拦截导航后拿不到响应就会抛 "FetchEvent.respondWith received an error:
 * Returned response is null"，整站白屏打不开。
 * 另外发版会整体替换 assets（哈希文件名），旧缓存壳会指向已删除的文件。
 *
 * 因此这里不留任何离线能力：安装即激活，清空所有缓存并注销自己，
 * 之后所有请求直接走网络。
 */
self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(keys.map((k) => caches.delete(k)))
      await self.registration.unregister()
    })(),
  )
})

// 不拦截任何请求：交给网络
