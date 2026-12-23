/**
 * Normalize a user-supplied redirect target to a safe internal-only path.
 *
 * Blocks open-redirect vectors:
 *   - Non-absolute paths (no leading `/`)            → fallback `/`
 *   - Protocol-relative URLs (e.g. `//evil.com`)     → fallback `/`
 *   - Backslash bypass (e.g. `/\evil.com`)           → fallback `/`
 *   - Control characters anywhere (e.g. `/\t/evil.com`, `/\n/evil.com`),
 *     raw or percent-encoded (`%00`–`%1F`, `%7F`)    → fallback `/`
 *   - Encoded slash / backslash right after the leading `/`
 *     (e.g. `/%2F/evil.com`, `/%5Cevil.com`)        → fallback `/`
 *
 * The backslash variant is critical because most browsers normalize `/\foo`
 * to `//foo` when the URL is set via Location header — silently turning a
 * blocked `//` into an allowed prefix without this check.
 *
 * Control characters matter for the same reason: the URL parser strips tab
 * and newline before parsing, so `/<TAB>/evil.com` becomes `//evil.com`.
 * A legitimate internal path never contains them, so any occurrence is
 * rejected outright instead of being cleaned up.
 *
 * Used by auth actions (login, signup) and the OAuth callback route to
 * ensure attacker-controlled `?redirect=` / `?next=` cannot send users to
 * arbitrary external hosts after authentication.
 */
const CONTROL_CHAR = /[\u0000-\u001f\u007f]/
const ENCODED_CONTROL_CHAR = /%(?:[01][0-9a-f]|7f)/i
const ENCODED_SLASH_PREFIX = /^\/(?:%2f|%5c)/i

export function safePath(path: string | undefined | null): string {
  if (!path) return '/'
  if (!path.startsWith('/')) return '/'
  if (CONTROL_CHAR.test(path)) return '/'
  if (ENCODED_CONTROL_CHAR.test(path)) return '/'
  if (path.startsWith('//')) return '/'
  if (path.startsWith('/\\')) return '/'
  if (ENCODED_SLASH_PREFIX.test(path)) return '/'
  return path
}
