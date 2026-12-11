/**
 * A container workspace is not a repository: its repositories sit BESIDE the
 * session cwd. Every route that resolves a repository from the cwd alone used
 * to answer with the FIRST one, so a request about a file in the second
 * repository ran git in the wrong checkout — the editor's uncommitted-change
 * gutter found no diff and stayed blank, and the blame tooltip had nothing to
 * show.
 *
 * Pinned here on the two path-addressed reads the editor makes: with no
 * explicit repository, the containing root wins; with one, that one wins; and a
 * repository-relative path (no root contains it) keeps the default.
 *
 * `spawn` is mocked so the assertion is about the `-C` git was handed, and the
 * container is a real temporary directory tree (discovery reads the disk).
 */
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { spawnMock } = vi.hoisted(() => ({ spawnMock: vi.fn() }))

vi.mock('node:child_process', () => ({ spawn: spawnMock }))

import { blame, diffHead } from '../src/git.ts'

let container = ''
let first = ''
let second = ''

/** `-C <dir>` of one recorded spawn. */
function cwdOf(call: unknown[]): string {
  const args = call[1] as string[]
  return args[args.indexOf('-C') + 1] ?? ''
}

/**
 * A fake git: `rev-parse --show-toplevel` reports the directory it ran in — the
 * one probe repository discovery makes — and refuses everywhere the container
 * itself is asked, because a hub directory is not a checkout.
 */
function fakeGit(_file: string, args: string[]): EventEmitter {
  const child = new EventEmitter()
  const stdout = new PassThrough()
  const stderr = new PassThrough()
  Object.assign(child, { stdout, stderr, kill: vi.fn() })
  const cwd = cwdOf([_file, args])
  const revParse = args.includes('rev-parse')
  const isContainer = cwd === container
  queueMicrotask(() => {
    if (revParse && !isContainer) stdout.write(`${cwd}\n`)
    stderr.end()
    stdout.end()
    child.emit('close', revParse && isContainer ? 128 : 0)
  })
  return child
}

beforeEach(() => {
  // realpath: macOS hands out /var/... temp paths that resolve to /private/var,
  // and repository discovery stores the RESOLVED root.
  container = realpathSync.native(mkdtempSync(join(tmpdir(), 'dsh-multi-root-')))
  first = join(container, 'api')
  second = join(container, 'web')
  for (const root of [first, second]) {
    mkdirSync(root)
    mkdirSync(join(root, '.git'))
  }
  spawnMock.mockImplementation(fakeGit)
})

afterEach(() => {
  spawnMock.mockReset()
  rmSync(container, { recursive: true, force: true })
})

describe('a path-addressed git read in a container workspace', () => {
  it('runs diffHead in the repository that CONTAINS the file', async () => {
    await diffHead(container, join(second, 'src', 'page.tsx'))

    const diff = spawnMock.mock.calls.map(call => call[1] as string[]).find(args => args.includes('diff'))
    expect(diff).toBeDefined()
    expect(cwdOf([undefined, diff])).toBe(second)
  })

  it('runs blame in the repository that CONTAINS the file', async () => {
    await blame(container, join(second, 'src', 'page.tsx'), 1, 1)

    const blameArgs = spawnMock.mock.calls.map(call => call[1] as string[]).find(args => args.includes('blame'))
    expect(blameArgs).toBeDefined()
    expect(cwdOf([undefined, blameArgs])).toBe(second)
  })

  it('keeps the default repository for a repository-relative path', async () => {
    await diffHead(container, 'src/page.tsx')

    const diff = spawnMock.mock.calls.map(call => call[1] as string[]).find(args => args.includes('diff'))
    expect(cwdOf([undefined, diff])).toBe(first)
  })

  it('obeys an explicitly named repository over the path', async () => {
    await diffHead(container, join(second, 'src', 'page.tsx'), first)

    const diff = spawnMock.mock.calls.map(call => call[1] as string[]).find(args => args.includes('diff'))
    expect(cwdOf([undefined, diff])).toBe(first)
  })
})
