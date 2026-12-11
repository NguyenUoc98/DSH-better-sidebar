/**
 * The line that moves a fresh shell into the tab's chosen workspace root.
 *
 * The host terminal service exposes no cwd, so this string is the whole
 * mechanism: it is sent verbatim to a shell, which makes the quoting the part
 * that must be pinned — a directory name carrying a quote, a newline or a
 * control character is a real filesystem name, not a hypothetical.
 */
import { describe, expect, it } from 'vitest'
import { cdCommandFor } from '../src/client/terminal-client.ts'

describe('cdCommandFor', () => {
  it('quotes a POSIX path and ends the line', () => {
    expect(cdCommandFor('/Users/me/Brand Portal')).toBe("cd '/Users/me/Brand Portal'\n")
  })

  it('closes and reopens the quote around an embedded quote', () => {
    expect(cdCommandFor("/a/it's here")).toBe("cd '/a/it'\\''s here'\n")
  })

  it('uses Set-Location for PowerShell, doubling an embedded quote', () => {
    expect(cdCommandFor('C:\\src\\app', '/opt/homebrew/bin/pwsh')).toBe("Set-Location -LiteralPath 'C:\\src\\app'\r")
    expect(cdCommandFor("C:\\it's", 'powershell.exe')).toBe("Set-Location -LiteralPath 'C:\\it''s'\r")
  })

  it('refuses a path carrying a control character, which could inject a command', () => {
    expect(cdCommandFor('/a\nrm -rf /')).toBeUndefined()
    expect(cdCommandFor('/a\u0000b')).toBeUndefined()
    expect(cdCommandFor('')).toBeUndefined()
  })
})
