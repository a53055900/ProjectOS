import { defineStore } from 'pinia'
import { ref } from 'vue'
import { db } from '@/database'
import { createRepository } from '@/services/base'
import type { AppSettings } from '@/models'
import type { Role } from '@/constants/permissions'
import { getStoredServerSession } from '@/data/serverSession'
import { sanitizeOrgName } from '@/utils/orgName'
import { setExportOrgName } from '@/utils/exporters'
import { LOGO_MAX_BYTES, dataUrlBytes, formatBytes, isImageDataUrl } from '@/utils/logo'
import { SEAL_MAX_BYTES, isSealDataUrl } from '@/utils/seal'

export const DEFAULT_SETTINGS: AppSettings = {
  id: 'app',
  orgName: '天讯未来科技开发有限公司',
  theme: 'system',
  currentProjectId: '',
  sidebarCollapsed: false,
  density: 'comfortable',
  seededVersion: 1,
  currentRole: 'owner',
  /** 有章就默认自动盖，用户可在设置里关掉 */
  sealAutoStamp: true,
}

/** 历史公司名（改名前的旧值），用于 load 时一次性迁移 */
const LEGACY_ORG_NAMES = ['哈尔滨鑫海智能科技有限公司']

export { ORG_NAME_MAX, sanitizeOrgName } from '@/utils/orgName'

/** 设置领域：全局配置 + 持久化 */
export const useSettingsStore = defineStore('settings', () => {
  const settings = ref<AppSettings>({ ...DEFAULT_SETTINGS })
  /**
   * 服务端 settings 表是 key/value 结构（id + key + value），前端配置对象必须整体塞进 value。
   * 历史上这里直接把扁平对象当记录写入，服务端只认得 value 列，于是每次初始化都把 value 写成 NULL，
   * 手机端读不到配置、PATCH 还偶发空 body 400，最终表现为「一直没有数据 / 一直刷新」。
   */
  type SettingsRow = { id: string; key?: string; value?: AppSettings; createdAt: string; updatedAt: string }
  const repository = createRepository<SettingsRow>(db.settings as unknown as import('dexie').Table<SettingsRow, string>, 'set')

  async function load(): Promise<AppSettings | undefined> {
    if (getStoredServerSession()?.role === 'worker') return undefined
    const row = await repository.get('app')
    const cached = row?.value
    if (!cached || typeof cached !== 'object') return undefined
    const value = cached as AppSettings
    setExportOrgName(value.orgName)
    // 一次性品牌迁移：历史数据（本机 Dexie / 服务端 settings）里仍是旧公司名时升级为新名称。
    // 放在 load 里而不是只改默认值，是因为 init() 用「已存配置覆盖默认值」，
    // 老设备上那份旧配置会把新默认值盖掉。
    if (LEGACY_ORG_NAMES.includes(value.orgName)) {
      value.orgName = DEFAULT_SETTINGS.orgName
      try {
        await repository.update('app', { id: 'app', key: 'app', value } as never)
      } catch (e) {
        console.warn('[settings] 公司名迁移落库失败，本次先按新名称显示', e)
      }
    }
    return value
  }

  /**
   * 上一次成功落库的配置快照。切页会触发多次 persist（当前项目 + 侧栏 + 主题），
   * 内容没变就没必要再写一次库——线上实测每次切页会打 2~3 个 PATCH。
   */
  let lastPersisted = ''

  /**
   * 本会话是否亲手改过「公司名 / logo」。
   * 这两个字段只在设置页改，其它页面（切项目、换主题、开关侧栏）也会 persist 整份配置；
   * 如果这份快照是旧的（例如 GET 有 30 秒缓存、改之前就加载过），整份覆盖会把别人刚改的名字/logo 抹掉。
   * 所以没亲手改过时，写入前先以服务端现有值为准。
   */
  let identityEdited = false

  async function persist() {
    // 员工端的界面筛选、当前项目等状态只属于本次会话；
    // 不向服务端 settings 写入，避免把员工误当成管理员修改系统配置。
    if (getStoredServerSession()?.role === 'worker') return
    // 配置写失败不能拖垮启动流程：本机内存里的设置继续生效，下次操作再重试
    try {
      const snapshot = JSON.stringify(settings.value)
      if (snapshot === lastPersisted) return
      const existing = await repository.get('app')
      const value: AppSettings = { ...settings.value }
      if (getStoredServerSession()) {
        value.currentProjectId = existing?.value?.currentProjectId ?? ''
        value.currentRole = existing?.value?.currentRole ?? DEFAULT_SETTINGS.currentRole
      }
      if (!identityEdited) {
        // 没改过品牌信息：保留服务端最新值，避免旧快照把公司名/logo 覆盖成空
        const serverValue = existing?.value as AppSettings | undefined
        if (serverValue) {
          if (!value.vaultKey && serverValue.vaultKey) value.vaultKey = serverValue.vaultKey
          if (serverValue.orgName) value.orgName = serverValue.orgName
          if (serverValue.orgLogo) value.orgLogo = serverValue.orgLogo
          else delete value.orgLogo
        }
      }
      if (!value.orgLogo) delete value.orgLogo
      const payload = { id: 'app', key: 'app', value }
      if (existing) await repository.update('app', payload as never)
      else await repository.create(payload as never)
      lastPersisted = snapshot
    } catch (e) {
      console.warn('[settings] 配置同步失败，先按本机配置运行', e)
    }
  }
  /**
   * 打印页等「不在 MainLayout 里」的入口不会走到 app.init()，
   * 之前这些页面拿到的永远是 DEFAULT_SETTINGS —— 改了公司名/logo，单据上却不跟着变。
   * 这里提供一次性的补水入口：谁需要谁调，全局只读一次服务端。
   */
  let hydratePromise: Promise<void> | null = null
  async function hydrateOnce() {
    if (!hydratePromise) {
      hydratePromise = load()
        .then((loaded) => {
          if (loaded) {
            settings.value = { ...DEFAULT_SETTINGS, ...loaded }
            setExportOrgName(settings.value.orgName)
          }
        })
        .catch(() => undefined)
    }
    return hydratePromise
  }
  /**
   * 本窗口亲手选过的项目 —— sessionStorage 的**响应式镜像**。
   *
   * 为什么必须是 ref：projects.currentProject 的第一优先级是「本窗口选择」，
   * 之前它直接调 readSelection() 读 sessionStorage（非响应式）。只要这里返回了值，
   * computed 就提前 return，**再也读不到 settings.currentProjectId**，也就没把它记成依赖；
   * 于是用户切项目时 settings 变了、computed 却不失效，界面停在旧项目上
   * （线上现象：toast 提示「已切换到 xxx」，工作台详情一点没变，刷新后才对）。
   * 把镜像做成 ref，读它即建立依赖，切换才能驱动重算。
   */
  const windowSelection = ref<string | null>(null)

  // 项目筛选是窗口级状态；账号、公司切换后不能复用其它工作区的选择。
  function selectionKey() {
    const user = getStoredServerSession()
    return 'projectos.current.' + JSON.stringify([sessionStorage.getItem('projectos.server.workspace') || user?.workspaceId, user?.username])
  }
  /** 本窗口上一次选中的项目（多窗口互不影响）。读不到返回 null。 */
  function readSelection(): string | null {
    try { return sessionStorage.getItem(selectionKey()) } catch { return null }
  }
  /** 把 sessionStorage 里的选择同步进 ref；显式传值时直接采用（调用方刚写完库）。 */
  function syncWindowSelection(id?: string | null) {
    windowSelection.value = id === undefined ? readSelection() : id
  }
  function restoreSelection() {
    try {
      const id = sessionStorage.getItem(selectionKey())
      if (id !== null) {
        settings.value.currentProjectId = id
        windowSelection.value = id
      }
    } catch { /* 不可用时，沿用默认项目 */ }
  }
  async function setCurrentProject(id: string) {
    settings.value.currentProjectId = id
    windowSelection.value = id
    if (!getStoredServerSession()) return persist()
    try { sessionStorage.setItem(selectionKey(), id) } catch { /* 仅在内存保留 */ }
  }
  async function setTheme(theme: AppSettings['theme']) {
    settings.value.theme = theme
    await persist()
  }
  async function toggleSidebar(force?: boolean) {
    settings.value.sidebarCollapsed = force ?? !settings.value.sidebarCollapsed
    await persist()
  }
  async function setRole(role: Role) {
    if (getStoredServerSession()?.role === 'worker') return
    settings.value.currentRole = role
    if (!getStoredServerSession()) await persist()
  }
  async function setOrgName(name: string) {
    const next = sanitizeOrgName(name)
    if (next === null) throw new Error('公司名称需为 2–40 个字符')
    if (next === settings.value.orgName) return
    settings.value.orgName = next
    setExportOrgName(next)
    identityEdited = true
    await persist()
  }
  async function setOrgLogo(logo?: string) {
    const next = logo && isImageDataUrl(logo) && dataUrlBytes(logo) <= LOGO_MAX_BYTES ? logo : undefined
    if (logo && !next) throw new Error(`Logo 需为图片且不超过 ${formatBytes(LOGO_MAX_BYTES)}`)
    if (next === settings.value.orgLogo) return
    settings.value.orgLogo = next
    identityEdited = true
    await persist()
  }
  /** 电子签章：透明底 PNG，体积按 SEAL_MAX_BYTES 卡，超了说明前端压缩没到位 */
  async function setOrgSeal(seal?: string) {
    const next = seal && isSealDataUrl(seal) && dataUrlBytes(seal) <= SEAL_MAX_BYTES ? seal : undefined
    if (seal && !next) throw new Error(`签章需为透明底 PNG 且不超过 ${formatBytes(SEAL_MAX_BYTES)}`)
    if (next === settings.value.orgSeal) return
    settings.value.orgSeal = next
    identityEdited = true
    await persist()
  }
  /** 自动盖章开关（没有章时无意义，只影响有章的单据） */
  async function setSealAutoStamp(on: boolean) {
    settings.value.sealAutoStamp = on
    await persist()
  }
  async function setOperatorName(name: string) {
    settings.value.operatorName = name
    await persist()
  }

  /** 新增一个自定义设备类型；重名（忽略大小写与空格）直接返回 false，不重复写库 */
  async function addDeviceType(name: string): Promise<boolean> {
    const clean = name.trim().replace(/\s+/g, ' ')
    if (!clean) return false
    const list = settings.value.opsDeviceTypes ?? []
    if (list.some((x) => x.toLowerCase() === clean.toLowerCase())) return false
    settings.value = { ...settings.value, opsDeviceTypes: [...list, clean] }
    await persist()
    return true
  }

  async function removeDeviceType(name: string): Promise<void> {
    const list = settings.value.opsDeviceTypes ?? []
    settings.value = { ...settings.value, opsDeviceTypes: list.filter((x) => x !== name) }
    await persist()
  }

  return { settings, windowSelection, syncWindowSelection, load, hydrateOnce, persist, restoreSelection, readSelection, setCurrentProject, setTheme, toggleSidebar, setRole, setOrgName, setOrgLogo, setOrgSeal, setSealAutoStamp, setOperatorName, addDeviceType, removeDeviceType }
})
