import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { multiRootStorePath, parseStoredRoots, registeredRoots } from '../src/multi-root-roots.ts'

const previousHome = process.env.DSH_HOME
let tmp: string
let hub: string

beforeAll(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bs-multiroot-')))
  hub = join(tmp, 'hub')
  mkdirSync(join(tmp, 'home', 'storages'), { recursive: true })
  mkdirSync(hub, { recursive: true })
  for (const name of ['api', 'web', 'plain']) mkdirSync(join(tmp, name), { recursive: true })
  // The scan's own rule: a `.git` entry is what makes a directory a repository.
  for (const name of ['api', 'web']) mkdirSync(join(tmp, name, '.git'), { recursive: true })
  process.env.DSH_HOME = join(tmp, 'home')
})

afterAll(() => {
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  rmSync(tmp, { recursive: true, force: true })
})

function writeStore(roots: unknown[]): void {
  writeFileSync(multiRootStorePath(), JSON.stringify({ tables: { roots: { [realpathSync(hub)]: { roots } } } }))
}

describe('registeredRoots', () => {
  it('reads the registrations stored for the session cwd', async () => {
    writeStore([{ path: join(tmp, 'api'), recordedPath: join(tmp, 'api') }])
    expect(await registeredRoots(hub)).toEqual([realpathSync(join(tmp, 'api'))])
  })

  it('skips a withheld registration, a redirected one and a non-repository', async () => {
    writeStore([
      { path: join(tmp, 'api'), recordedPath: join(tmp, 'api'), withheld: true },
      { path: join(tmp, 'web'), recordedPath: join(tmp, 'api') },
      { path: join(tmp, 'plain'), recordedPath: join(tmp, 'plain') },
    ])
    expect(await registeredRoots(hub)).toEqual([])
  })

  it('answers empty without a store, and never throws on a foreign one', async () => {
    rmSync(multiRootStorePath(), { force: true })
    expect(await registeredRoots(hub)).toEqual([])
    writeFileSync(multiRootStorePath(), 'not json')
    expect(await registeredRoots(hub)).toEqual([])
  })

  it('reads only the table entry of the primary root', () => {
    const text = JSON.stringify({ tables: { roots: { '/a': { roots: [{ path: '/x' }] } } } })
    expect(parseStoredRoots(text, '/a')).toEqual([{ path: '/x' }])
    expect(parseStoredRoots(text, '/other')).toEqual([])
    expect(parseStoredRoots('not json', '/a')).toEqual([])
    expect(parseStoredRoots(JSON.stringify({ tables: { roots: [] } }), '/a')).toEqual([])
  })
})
