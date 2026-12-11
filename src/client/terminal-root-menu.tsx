/**
 * The bottom terminal's workspace-root picker.
 *
 * A session can carry several workspace roots — the multi-root workspace plugin
 * registers the secondary ones beside the primary — and a shell that always
 * starts in the primary root forces a `cd` for every other one. The host
 * terminal service exposes no cwd (its client face is `view(sessionId, key,
 * contentId, terminalId?, shellPath?)`), so the choice is remembered on the tab
 * and applied by `TerminalView` as one `cd` once the shell attaches
 * (`terminal-client.ts`).
 *
 * The button labels itself with the directory's BASENAME: that is data, not a
 * translatable string, so the picker needs no locale key of its own. Nothing
 * renders in a single-root session, where there is nothing to choose.
 */
import { useCallback, useEffect, useState } from 'react'
import type { JSX } from 'react'
import { Menu } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Context } from '../context-types.ts'
import type { SidebarTab } from './state.ts'
import type { SessionScope } from './api.ts'
import { api } from './api.ts'
import { baseName } from './FileTree.tsx'
import { CWD_FIELD } from './terminal-client.ts'
import { t } from './locales.ts'
import css from './terminal.module.css'

/** The directory this tab's shell was told to start in. */
function chosenCwd(tab: SidebarTab, fallback: string | undefined): string | undefined {
  const meta = tab.meta !== null && typeof tab.meta === 'object' && !Array.isArray(tab.meta)
    ? tab.meta as Record<string, unknown>
    : {}
  const picked = meta[CWD_FIELD]
  return typeof picked === 'string' && picked !== '' ? picked : fallback
}

/**
 * Render the root picker for one terminal tab.
 * @param props - the client context, the tab's session scope and the tab.
 * @returns the picker button, or null when the session has a single root.
 */
export function TerminalRootMenu(props: {
  ctx: Context
  scope: SessionScope
  tab: SidebarTab
}): JSX.Element | null {
  const { ctx, scope, tab } = props
  const [extra, setExtra] = useState<readonly string[]>([])
  const [open, setOpen] = useState(false)

  // The roots ride the session-cwd answer the shell already polls, so opening
  // the picker costs no extra request. A failed read leaves the picker absent
  // rather than showing a menu with only the primary in it.
  useEffect(() => {
    let live = true
    const lifetime = new AbortController()
    api.sessionCwd({ sessionId: scope.sessionId }, lifetime.signal)
      .then((answer) => { if (live) setExtra(answer.roots ?? []) }, () => { /* no picker */ })
    return () => { live = false; lifetime.abort() }
  }, [scope.sessionId])

  const roots = [scope.cwd, ...extra].filter(
    (root, index, all): root is string => root !== undefined && root !== '' && all.indexOf(root) === index,
  )
  const current = chosenCwd(tab, scope.cwd)

  const select = useCallback((id: string) => {
    setOpen(false)
    const meta = tab.meta !== null && typeof tab.meta === 'object' && !Array.isArray(tab.meta)
      ? tab.meta as Record<string, unknown>
      : {}
    ctx.get('betterSidebar')?.updateTab(tab.id, { meta: { ...meta, [CWD_FIELD]: id } }, scope.sessionId)
  }, [ctx, scope.sessionId, tab])

  if (roots.length < 2) return null

  return (
    <Menu
      open={open}
      onClose={() => { setOpen(false) }}
      portal
      autoFocus
      align="end"
      items={roots.map(root => ({ id: root, label: baseName(root) }))}
      selectedId={current}
      onSelect={select}
      anchor={(
        <button
          type="button"
          className={css.action}
          title={current}
          aria-label={t('terminal')}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => { setOpen(value => !value) }}
        >
          {current === undefined ? t('terminal') : baseName(current)}
        </button>
      )}
    />
  )
}
