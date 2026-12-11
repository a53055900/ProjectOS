const LEGACY_DATABASE_PREFIX = 'projectos-construction'
const SYNC_DATABASE_NAME = 'projectos-sync'

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error ?? new Error(`无法删除本地数据库 ${name}`))
    request.onblocked = () => reject(new Error(`本地数据库 ${name} 仍被其他标签页占用，请关闭旧版 ProjectOS 后重试`))
  })
}

/** Remove legacy browser business records and queued offline writes after server login. */
export async function clearLocalBusinessData(): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  const names = typeof indexedDB.databases === 'function'
    ? (await indexedDB.databases()).map((database) => database.name).filter((name): name is string => !!name)
    : [LEGACY_DATABASE_PREFIX, SYNC_DATABASE_NAME]
  const targets = names.filter((name) => name === SYNC_DATABASE_NAME || name.startsWith(LEGACY_DATABASE_PREFIX))
  for (const name of targets) await deleteDatabase(name)
  localStorage.removeItem('projectos.database.name')
  localStorage.removeItem('projectos.database.workspaces')
  localStorage.removeItem('projectos.database.initialized')
}
