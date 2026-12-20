/**
 * 跨平台路径收口
 *
 * 历史上数据目录默认写死 `/var/lib/projectos`（Linux 约定）。
 * 拿到 Windows 上跑时，如果安装脚本漏设 PROJECTOS_DATA_DIR，
 * 程序会去 C:\var\lib\projectos 建库——不报错、但数据落在一个没人会备份的地方。
 * 所以默认值按平台给，安装包与环境变量都只是覆盖，不再是唯一依赖。
 */
import path from 'node:path'

/** 默认数据根目录：Linux 沿用 /var/lib/projectos，Windows 用 ProgramData */
export function defaultDataDir(): string {
  if (process.platform === 'win32') {
    return path.join(process.env.ProgramData ?? 'C:\\ProgramData', 'ProjectOS')
  }
  return '/var/lib/projectos'
}

/** 数据根目录（读环境变量的唯一入口） */
export function dataDir(): string {
  return process.env.PROJECTOS_DATA_DIR ?? defaultDataDir()
}