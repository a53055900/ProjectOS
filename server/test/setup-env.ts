// 每个测试进程使用独立临时库，避免污染真实部署数据目录
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'projectos-test-'))
process.env.PROJECTOS_DATA_DIR = dir
process.env.PROJECTOS_DB_PATH = path.join(dir, 'test.db')
process.env.PROJECTOS_FILES_DIR = path.join(dir, 'uploads')
process.env.PROJECTOS_BACKUP_DIR = path.join(dir, 'backups')
fs.mkdirSync(process.env.PROJECTOS_FILES_DIR, { recursive: true })
// Legacy contract tests exercise business handlers directly; auth boundary has dedicated tests.
process.env.PROJECTOS_TEST_AUTH_BYPASS = '1'
