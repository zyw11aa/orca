// agy 1.5.30+ writes unified file-backed OAuth tokens to `antigravity-oauth-token-unified`
// on WSL/headless Linux hosts, while earlier versions wrote `antigravity-oauth-token`.

import { stat } from 'node:fs/promises'
import { join } from 'node:path'

export const AGY_LEGACY_TOKEN_FILE = 'antigravity-oauth-token'
export const AGY_UNIFIED_TOKEN_FILE = 'antigravity-oauth-token-unified'
export const AGY_UNIFIED_SESSION_MARKER_FILE = 'antigravity-oauth-token-unified-session'

/** Ordered by preference: unified token (agy 1.5.30+) first, then legacy token. */
export const AGY_TOKEN_FILES = [AGY_UNIFIED_TOKEN_FILE, AGY_LEGACY_TOKEN_FILE] as const

export const AGY_TOKEN_TEMP_PATTERN = /^antigravity-oauth-token(?:-unified)?\..+\.tmp$/

export async function agyTokenFileExists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false
  )
}

export async function resolveExistingAgyTokenPath(dir: string): Promise<string | null> {
  for (const name of AGY_TOKEN_FILES) {
    const candidate = join(dir, name)
    if (await agyTokenFileExists(candidate)) {
      return candidate
    }
  }
  return null
}
