// Where agy keeps its login in a file (SSH, WSL, containers, Linux without a session bus), it reads
// it from the app data folder it runs with: `<home>/antigravity-acp/antigravity-oauth-token` on an
// Orca home, never agy's own `~/.gemini/antigravity-cli/…`. A copy, refreshed at each chat start,
// lets the login agy signs in with serve Orca's homes too. Not a link: agy rewrites the file in
// place on refresh, and through a link a running chat would write its login back into `~/.gemini`,
// undoing a logout or an account switch.

import { randomUUID } from 'node:crypto'
import { chmod, lstat, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ANTIGRAVITY_ACP_HOME } from '../../shared/agent-session/lifecycle/provider-handles/antigravity-session-origin'
import {
  hasCrossProcessAntigravityCredentialSwitch,
  waitForAntigravityCredentialSwitchSettlement
} from './native-file-credential-switch-wait'
import { reconcileAbandonedAntigravityCredentialSwitch } from './native-file-credentials'

import {
  AGY_TOKEN_FILES,
  AGY_TOKEN_TEMP_PATTERN,
  AGY_UNIFIED_SESSION_MARKER_FILE
} from './agy-token-files'

/** agy's login when it is whole: a file mid-rewrite (agy truncates, then writes) reads as empty or
 *  cut short, and must not replace a good copy. */
function wholeLogin(login: Buffer | null): Buffer | null | 'unreadable' {
  if (login === null) {
    return null
  }
  try {
    JSON.parse(login.toString('utf8'))
    return login
  } catch {
    return 'unreadable'
  }
}

/** Temp files a crash left between write and rename hold the login too. */
async function sweepTemps(folder: string): Promise<void> {
  const names = await readdir(folder).catch(() => [])
  await Promise.all(
    names
      .filter((name) => AGY_TOKEN_TEMP_PATTERN.test(name))
      .map((name) => rm(join(folder, name), { force: true, maxRetries: 3 }))
  )
}

/** Removes any copied agy login files and their staging temps from an app-data folder. */
export async function removeAgyLoginFromAppDataDir(folder: string): Promise<void> {
  await Promise.all([
    ...AGY_TOKEN_FILES.map((name) => rm(join(folder, name), { force: true, maxRetries: 3 })),
    rm(join(folder, AGY_UNIFIED_SESSION_MARKER_FILE), { force: true, maxRetries: 3 }),
    sweepTemps(folder)
  ])
}

/** Keeps an Orca home holding a private copy of agy's own login file for a Google method, and none
 *  for a key or gcloud, which mustn't find one, nor once agy has no login (signed out). Orca's
 *  server never wrote this file, so whatever is there is Orca's copy. Keyring hosts have no login
 *  file and share the OS login. Never fails the launch; false when the home may not hold agy's
 *  current login. */
export function copyAgyLoginIntoOrcaHome(
  chatHome: string,
  userHome: string,
  google: boolean
): Promise<boolean | 'pending'> {
  return copyAgyLoginIntoAppDataDir(join(chatHome, ANTIGRAVITY_ACP_HOME), userHome, google)
}

async function syncSingleAgyLoginFile(
  folder: string,
  userHome: string,
  google: boolean,
  tokenFileName: string
): Promise<boolean | 'pending'> {
  const file = join(folder, tokenFileName)
  const target = join(userHome, '.gemini', 'antigravity-cli', tokenFileName)
  let recoveredFromSwitch = false
  let staleCopyNeedsReplacement = false
  try {
    const entry = await lstat(file).catch(() => null)
    const readTarget = () =>
      readFile(target).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') {
          return null
        }
        throw error
      })
    // Only a missing file means agy has no login; any other read error keeps the copy as it is.
    let source = google ? await readTarget() : null
    if (google && source === null && process.platform !== 'win32') {
      const settlement = await waitForAntigravityCredentialSwitchSettlement(target)
      if (settlement === 'conflict') {
        return 'pending'
      }
      if (settlement === 'pending') {
        const recovery = await reconcileAbandonedAntigravityCredentialSwitch(target)
        if (recovery.status !== 'reconciled') {
          return 'pending'
        }
        recoveredFromSwitch = recovery.contents !== null
        source = await readTarget()
      } else if (settlement === 'settled') {
        source = await readTarget()
      } else {
        return false
      }
      if (source === null && (await hasCrossProcessAntigravityCredentialSwitch(target))) {
        return 'pending'
      }
    }
    const login = wholeLogin(source)
    if (login === 'unreadable') {
      return false
    }
    if (!login) {
      if (entry) {
        staleCopyNeedsReplacement = true
        await rm(file, { force: true })
      }
      return true
    }
    if (entry?.isFile() && (await readFile(file)).equals(login)) {
      await chmod(file, 0o600)
      return true
    }
    if (entry) {
      staleCopyNeedsReplacement = true
    }
    // Written aside and renamed in, so an agy reading it never sees half a file; a link is replaced.
    const temp = `${file}.${process.pid}-${randomUUID()}.tmp`
    await writeFile(temp, login, { mode: 0o600 })
    await rename(temp, file).catch(async (error: unknown) => {
      await rm(temp, { force: true })
      throw error
    })
    return true
  } catch (error) {
    console.warn("[antigravity] agy's login not copied into the chat home:", error)
    return recoveredFromSwitch || staleCopyNeedsReplacement ? 'pending' : false
  }
}

async function syncUnifiedSessionMarker(
  folder: string,
  userHome: string,
  google: boolean
): Promise<void> {
  const dest = join(folder, AGY_UNIFIED_SESSION_MARKER_FILE)
  const src = join(userHome, '.gemini', 'antigravity-cli', AGY_UNIFIED_SESSION_MARKER_FILE)
  if (!google) {
    await rm(dest, { force: true })
    return
  }
  const contents = await readFile(src).catch((error: NodeJS.ErrnoException) =>
    error.code === 'ENOENT' ? null : Promise.reject(error)
  )
  if (contents === null) {
    await rm(dest, { force: true })
    return
  }
  await writeFile(dest, contents, { mode: 0o600 })
  await chmod(dest, 0o600)
}

/** Keeps an app-data folder holding private copies of agy's login files for a Google method. */
export async function copyAgyLoginIntoAppDataDir(
  folder: string,
  userHome: string,
  google: boolean
): Promise<boolean | 'pending'> {
  await sweepTemps(folder)
  let ok = true
  for (const tokenFileName of AGY_TOKEN_FILES) {
    const result = await syncSingleAgyLoginFile(folder, userHome, google, tokenFileName)
    if (result === 'pending') {
      return 'pending'
    }
    if (!result) {
      ok = false
    }
  }
  await syncUnifiedSessionMarker(folder, userHome, google).catch((error: unknown) => {
    console.warn("[antigravity] agy's unified session marker not copied:", error)
  })
  return ok
}
