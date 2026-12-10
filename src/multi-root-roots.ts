/**
 * Additional workspace roots registered by the DSH multi-root workspace plugin
 * (`@dsh-electron/dsh-plugin-multi-root-workspace`).
 *
 * That plugin widens the sandbox to N extra directories per session, but it
 * publishes them only to its own services. Everything here resolves paths from
 * the session cwd, so a hub session — the cwd is a container, the repositories
 * are registered beside it — discovers no repository at all and the Git tab
 * comes up empty. This module reads the same store the registry writes and
 * hands those directories to the repository scan.
 *
 * Read-only and fail-soft: an absent, unreadable or foreign store yields no
 * roots, and the plugin behaves exactly as before without the multi-root
 * bundle. Nothing here grants access — the sandbox already did; a root only
 * becomes a candidate for the scan, and git still has to confirm it.
 */
import { readFile, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Ceiling for one store read: the document is a few hundred bytes in practice. */
const STORE_MAX_BYTES = 1024 * 1024

/** Ceiling for the roots one session may add. The registry itself caps at 16. */
const MAX_ROOTS = 64

/** One stored registration, as far as this module reads it. */
interface StoredRoot {
  readonly path?: unknown
  readonly recordedPath?: unknown
  readonly withheld?: unknown
}

/** Windows path comparison is case-insensitive; POSIX is not. */
export function samePath(a: string, b: string): boolean {
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

/** `dshHomePath('storages')` plus the registry's file name. `DSH_HOME` is how
 *  the host itself resolves the home, so a custom home is followed. */
export function multiRootStorePath(): string {
  const home = process.env.DSH_HOME !== undefined && process.env.DSH_HOME !== ''
    ? process.env.DSH_HOME
    : join(homedir(), '.dsh')
  return join(home, 'storages', 'multi_root_workspace.json')
}

/**
 * The registrations stored for one primary root.
 *
 * Keyed by the primary root exactly as the registry persisted it. An
 * unparsable document, an absent table or a missing key all mean "nothing
 * registered" — this source is additive, so none of them is worth failing a
 * repository scan over.
 */
export function parseStoredRoots(text: string, primaryRoot: string): readonly StoredRoot[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return []
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return []
  const tables = (parsed as { tables?: unknown }).tables
  if (tables === null || typeof tables !== 'object' || Array.isArray(tables)) return []
  const roots = (tables as { roots?: unknown }).roots
  if (roots === null || typeof roots !== 'object' || Array.isArray(roots)) return []
  const record = (roots as Record<string, unknown>)[primaryRoot]
  if (record === null || typeof record !== 'object' || Array.isArray(record)) return []
  const list = (record as { roots?: unknown }).roots
  return Array.isArray(list) ? list as readonly StoredRoot[] : []
}

/**
 * Repository candidates the multi-root registry has registered for `cwd`.
 *
 * A withheld registration is skipped — the registry stopped granting it (moved,
 * missing, or resolving somewhere else), so offering it would name a repository
 * the sandbox refuses. `path` is where the registration resolves today and
 * `recordedPath` what was granted; when both are present they must still agree,
 * which is the registry's own redirect guard mirrored here. A directory with no
 * `.git` entry is dropped too: the scan treats that entry as what makes a
 * directory a repository, and a candidate the rest of this module cannot use
 * would only make `repoRoot` answer with a directory git then rejects.
 */
export async function registeredRoots(cwd: string): Promise<string[]> {
  let text: string
  try {
    const raw = await readFile(multiRootStorePath())
    if (raw.byteLength > STORE_MAX_BYTES) return []
    text = raw.toString('utf8')
  } catch {
    // No store, no read permission, a directory in its place: the multi-root
    // bundle is simply not part of this composition.
    return []
  }
  // The registry keys its table by the canonical primary root.
  const primaryRoot = await realpath(cwd).catch(() => cwd)
  const out: string[] = []
  for (const entry of parseStoredRoots(text, primaryRoot)) {
    if (out.length >= MAX_ROOTS) break
    if (entry.withheld === true) continue
    const recorded = typeof entry.recordedPath === 'string' && entry.recordedPath !== '' ? entry.recordedPath : undefined
    const current = typeof entry.path === 'string' && entry.path !== '' ? entry.path : recorded
    if (current === undefined) continue
    const real = await realpath(current).catch(() => null)
    if (real === null) continue
    if (recorded !== undefined && !samePath(real, recorded)) continue
    try {
      await stat(join(real, '.git'))
    } catch {
      continue
    }
    if (!out.some((existing) => samePath(existing, real))) out.push(real)
  }
  return out
}
