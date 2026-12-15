import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { WorkspaceStore } from '../src/db/workspaces.js'

const roots: string[] = []

function tempRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'projectos-workspaces-'))
  roots.push(root)
  return root
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

describe('WorkspaceStore', () => {
  it('creates isolated databases for generated workspace ids', () => {
    const store = new WorkspaceStore(tempRoot())
    const first = store.create('North')
    const second = store.create('South')

    first.db.exec('CREATE TABLE sample (value TEXT)')
    first.db.prepare('INSERT INTO sample VALUES (?)').run('north-only')
    second.db.exec('CREATE TABLE sample (value TEXT)')

    expect(second.db.prepare('SELECT value FROM sample').all()).toEqual([])
    expect(first.id).not.toBe(second.id)
    store.close()
  })

  it('rejects unknown and path-like workspace ids', () => {
    const store = new WorkspaceStore(tempRoot())
    expect(() => store.resolve('missing')).toThrow(/workspace/i)
    expect(() => store.resolve('../outside')).toThrow(/workspace/i)
    store.close()
  })

  it('registers a legacy database in place without changing its bytes', () => {
    const root = tempRoot()
    const legacyDb = path.join(root, 'projectos.db')
    const legacyFiles = path.join(root, 'uploads')
    const originalDb = new Database(legacyDb)
    originalDb.exec("CREATE TABLE sentinel (value TEXT); INSERT INTO sentinel VALUES ('preserved')")
    originalDb.close()
    fs.mkdirSync(legacyFiles)
    fs.writeFileSync(path.join(legacyFiles, 'photo.bin'), Buffer.from([1, 2, 3]))
    const beforePhoto = fs.readFileSync(path.join(legacyFiles, 'photo.bin'))

    const store = new WorkspaceStore(root)
    const legacy = store.adoptLegacy(legacyDb, legacyFiles)

    expect(legacy.id).toBe('legacy')
    expect(legacy.db.prepare('SELECT value FROM sentinel').get()).toEqual({ value: 'preserved' })
    expect(fs.readFileSync(path.join(legacyFiles, 'photo.bin'))).toEqual(beforePhoto)
    store.close()
  })
})
