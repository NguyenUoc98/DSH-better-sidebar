/**
 * The shared git-status store's MULTI-ROOT contract.
 *
 * A container workspace (a hub directory whose repositories sit beside it) is
 * not a repository, so the server answers `git.status` with the FIRST
 * repository it discovered. The file tree draws the rows of every registered
 * repository and the editor's gutter addresses a file by absolute path, so
 * both ask for `multiRoot: true` — the store then reads each other repository
 * through its own sibling slot and merges the PATH INDEX. `snapshot` stays the
 * primary repository's answer: the changes page reads it as one repository's
 * list, and a consumer that did not ask for siblings (that page) must keep
 * paying for one fetch.
 */
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement, useEffect, type ReactNode } from 'react'
import { act } from 'react-dom/test-utils'
import type { GitStatusResult, SessionScope } from '../src/client/api.ts'

const { gitStatus, sessionCwd } = vi.hoisted(() => ({
  gitStatus: vi.fn(),
  sessionCwd: vi.fn(async () => ({ roots: [] as string[] })),
}))

vi.mock('../src/client/api.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/client/api.ts')>()
  return { ...actual, api: { ...actual.api, gitStatus, sessionCwd } }
})

import { renderRoot, setupReactAct } from './test-utils.ts'
import { invalidateGitStatus, useGitStatus, type GitStatusView } from '../src/client/ui/git-status.ts'

setupReactAct()

const CONTAINER = '/hub'

/** What the host reports as the roots registered beside the session cwd. */
const REGISTERED_ROOTS = async (): Promise<{ roots: string[] }> => ({ roots: ['/hub/api', '/hub/web'] })

/** What the server answers for the container itself: one repository of two. */
const PRIMARY: GitStatusResult = {
  isRepo: true,
  root: '/hub/api',
  repositories: ['/hub/api', '/hub/web'],
  entries: [{ path: 'config/app.php', xy: '.M' }],
}

/** …and for the repository beside it, once the request names it. */
const SIBLING: GitStatusResult = {
  isRepo: true,
  root: '/hub/web',
  repositories: ['/hub/api', '/hub/web'],
  entries: [{ path: 'src/page.tsx', xy: '.M' }],
}

/** One repository on its own, for a scope that is already inside it. */
const SINGLE: GitStatusResult = {
  isRepo: true,
  root: '/hub/api',
  repositories: ['/hub/api'],
  entries: PRIMARY.entries,
}

/** Answer per requested repository, exactly like the host route does. */
function serveByRepository(scope: { cwd?: string; repoRoot?: string }): Promise<GitStatusResult> {
  if (scope.repoRoot === '/hub/web') return Promise.resolve(SIBLING)
  if (scope.cwd === '/hub/api') return Promise.resolve(SINGLE)
  return Promise.resolve(PRIMARY)
}

/** The view the probe most recently received. */
let latest: GitStatusView | null = null

function Probe(props: { scope: SessionScope; multiRoot?: boolean }): ReactNode {
  const view = useGitStatus(props.scope, { multiRoot: props.multiRoot })
  useEffect(() => {})
  latest = view
  return createElement('span')
}

async function flush(): Promise<void> {
  await act(async () => {
    // One hop for the roots read, one for the status read, and one for the
    // render each of them notifies.
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

let mounted: ReturnType<typeof renderRoot> | null = null
afterEach(() => {
  mounted?.unmount()
  mounted = null
  latest = null
  gitStatus.mockReset()
  sessionCwd.mockReset()
  sessionCwd.mockImplementation(async () => ({ roots: [] }))
})

describe('the shared git status store across a container workspace', () => {
  it('inks a path from the SECOND repository for a multiRoot consumer', async () => {
    gitStatus.mockImplementation(serveByRepository)
    sessionCwd.mockImplementation(REGISTERED_ROOTS)
    mounted = renderRoot(createElement(Probe, {
      scope: { sessionId: 'multi-root', cwd: CONTAINER },
      multiRoot: true,
    }))
    await flush()

    // The primary repository's own answer, plus the sibling's.
    expect(latest?.statusOf('/hub/api/config/app.php')?.tone).toBe('modified')
    expect(latest?.statusOf('/hub/web/src/page.tsx')?.tone).toBe('modified')
    // A directory row of the second repository takes the tone of the change
    // below it (the tree draws one row per registered root).
    expect(latest?.dirTone('/hub/web')).toBe('modified')
    // `snapshot` is still ONE repository's answer — the changes page's list.
    expect(latest?.snapshot?.root).toBe('/hub/api')
    expect(gitStatus).toHaveBeenCalledTimes(2)
  })

  it('leaves a consumer that did not ask for siblings on one repository', async () => {
    gitStatus.mockImplementation(serveByRepository)
    sessionCwd.mockImplementation(REGISTERED_ROOTS)
    mounted = renderRoot(createElement(Probe, {
      scope: { sessionId: 'single-root', cwd: CONTAINER },
    }))
    await flush()

    expect(latest?.statusOf('/hub/api/config/app.php')?.tone).toBe('modified')
    expect(latest?.statusOf('/hub/web/src/page.tsx')).toBeUndefined()
    expect(gitStatus).toHaveBeenCalledTimes(1)
    // A consumer that draws one repository's rows asks for no roots at all.
    expect(sessionCwd).not.toHaveBeenCalled()
  })

  it('re-reads the sibling repository when a save invalidates the session', async () => {
    gitStatus.mockImplementation(serveByRepository)
    sessionCwd.mockImplementation(REGISTERED_ROOTS)
    mounted = renderRoot(createElement(Probe, {
      scope: { sessionId: 'multi-root-save', cwd: CONTAINER },
      multiRoot: true,
    }))
    await flush()
    expect(gitStatus).toHaveBeenCalledTimes(2)

    // The editor chunk's copy of the store broadcasts this on a save.
    await act(async () => {
      window.dispatchEvent(new CustomEvent('dsh-sidebar:git-invalidate', { detail: 'multi-root-save' }))
    })
    await flush()
    expect(gitStatus).toHaveBeenCalledTimes(4)
    const repos = gitStatus.mock.calls.map(call => (call[0] as { repoRoot?: string }).repoRoot ?? '')
    expect(repos).toContain('/hub/web')
  })

  it('never asks for a sibling when the scope is one repository', async () => {
    gitStatus.mockImplementation(serveByRepository)
    sessionCwd.mockResolvedValue({ roots: ['/hub/api'] })
    mounted = renderRoot(createElement(Probe, {
      scope: { sessionId: 'plain-repo', cwd: '/hub/api' },
      multiRoot: true,
    }))
    await flush()

    expect(gitStatus).toHaveBeenCalledTimes(1)
    expect(latest?.statusOf('/hub/api/config/app.php')?.tone).toBe('modified')
  })
})

describe('the multi-root invalidate fan-out', () => {
  it('reaches the store copy that holds the tree', async () => {
    gitStatus.mockImplementation(serveByRepository)
    mounted = renderRoot(createElement(Probe, {
      scope: { sessionId: 'fan-out', cwd: CONTAINER },
      multiRoot: true,
    }))
    await flush()
    const before = gitStatus.mock.calls.length
    await act(async () => { invalidateGitStatus('fan-out') })
    await flush()
    expect(gitStatus.mock.calls.length).toBeGreaterThan(before)
  })
})
