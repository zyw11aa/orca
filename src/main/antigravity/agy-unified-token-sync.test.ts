import { existsSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { agyCredentialPresence } from './agy-credential-presence'
import { agyDiscoveryHomeArgs } from './agy-discovery-home'
import { copyAgyLoginIntoAppDataDir, removeAgyLoginFromAppDataDir } from './agy-login-copy'
import { agyLoginStores, readAgyLoginStoreSnapshot } from './agy-login-store-snapshot'
import { AGY_UNIFIED_SESSION_MARKER_FILE, AGY_UNIFIED_TOKEN_FILE } from './agy-token-files'

const UNIFIED_TOKEN = JSON.stringify({
  token: {
    access_token: 'ya29.test-unified-token',
    token_type: 'Bearer',
    refresh_token: '1//test-refresh-token',
    expiry: '2026-12-12T23:59:59Z'
  },
  auth_method: 'consumer',
  unified: true,
  id_token_email: 'user@example.com'
})

describe('agy 1.5.30+ unified file-backed OAuth token support', () => {
  const dirs: string[] = []

  async function makeTempDir(prefix: string): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), prefix))
    dirs.push(dir)
    return dir
  }

  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
  })

  it('copies and removes antigravity-oauth-token-unified in isolated session slots', async () => {
    const userHome = await makeTempDir('orca-agy-user-')
    const slotDir = await makeTempDir('orca-agy-slot-')
    const cliDir = join(userHome, '.gemini', 'antigravity-cli')
    await mkdir(cliDir, { recursive: true })
    await writeFile(join(cliDir, AGY_UNIFIED_TOKEN_FILE), UNIFIED_TOKEN, { mode: 0o600 })
    await writeFile(join(cliDir, AGY_UNIFIED_SESSION_MARKER_FILE), '', { mode: 0o600 })

    expect(await copyAgyLoginIntoAppDataDir(slotDir, userHome, true)).toBe(true)
    expect(readFileSync(join(slotDir, AGY_UNIFIED_TOKEN_FILE), 'utf8')).toBe(UNIFIED_TOKEN)
    expect(existsSync(join(slotDir, AGY_UNIFIED_SESSION_MARKER_FILE))).toBe(true)

    await removeAgyLoginFromAppDataDir(slotDir)
    expect(existsSync(join(slotDir, AGY_UNIFIED_TOKEN_FILE))).toBe(false)
    expect(existsSync(join(slotDir, AGY_UNIFIED_SESSION_MARKER_FILE))).toBe(false)
  })

  it('copies antigravity-oauth-token-unified into discovery homes', async () => {
    const userHome = await makeTempDir('orca-agy-disc-user-')
    const discoveryDir = await makeTempDir('orca-agy-disc-run-')
    const geminiDir = join(userHome, '.gemini')
    const cliDir = join(geminiDir, 'antigravity-cli')
    await mkdir(cliDir, { recursive: true })
    await writeFile(join(cliDir, AGY_UNIFIED_TOKEN_FILE), UNIFIED_TOKEN, { mode: 0o600 })
    await writeFile(join(cliDir, AGY_UNIFIED_SESSION_MARKER_FILE), '', { mode: 0o600 })

    await agyDiscoveryHomeArgs(discoveryDir, geminiDir)
    const copied = join(discoveryDir, 'agy-home', 'antigravity-cli', AGY_UNIFIED_TOKEN_FILE)
    expect(readFileSync(copied, 'utf8')).toBe(UNIFIED_TOKEN)
    expect(
      existsSync(join(discoveryDir, 'agy-home', 'antigravity-cli', AGY_UNIFIED_SESSION_MARKER_FILE))
    ).toBe(true)
  })

  it('detects credential presence and login snapshot from antigravity-oauth-token-unified', async () => {
    const userHome = await makeTempDir('orca-agy-pres-user-')
    const cliDir = join(userHome, '.gemini', 'antigravity-cli')
    await mkdir(cliDir, { recursive: true })
    await writeFile(join(cliDir, AGY_UNIFIED_TOKEN_FILE), UNIFIED_TOKEN, { mode: 0o600 })

    const presence = await agyCredentialPresence(userHome, {
      env: { WSL_DISTRO_NAME: 'Ubuntu' },
      trustKeyringFallbackMarker: false
    })
    expect(presence).toBe('present')

    const fileStore = agyLoginStores(userHome).find((store) => !store.keychain)!
    const snapshot = await readAgyLoginStoreSnapshot(fileStore)
    expect(snapshot.readable).toBe(true)
    expect(snapshot.grantId).toMatch(/^file:[0-9a-f]{64}$/)
  })
})
