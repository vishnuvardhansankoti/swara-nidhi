// Device-level markers and the "wipe this device" operation (PRD.md §10.4/§10.5).
import { clearAllData } from './indexedDb'

const KEY_PREFIX = 'swaranidhi:'
const SIGNED_IN_KEY = 'swaranidhi:signedIn:v1'
const NO_ACCESS_KEY = 'swaranidhi:noAccess:v1'
const LEGACY_ROOT_FOLDERS_KEY = 'swaranidhi:rootFolders:v1'

export function hasSignedInBefore(): boolean {
  return localStorage.getItem(SIGNED_IN_KEY) === '1'
}

export function markSignedIn(): void {
  localStorage.setItem(SIGNED_IN_KEY, '1')
  localStorage.removeItem(NO_ACCESS_KEY)
}

/** The account that was last refused access, or null. `''` means refused but email unknown. */
export function getNoAccessEmail(): string | null {
  return localStorage.getItem(NO_ACCESS_KEY)
}

export function removeLegacyRootFolders(): void {
  localStorage.removeItem(LEGACY_ROOT_FOLDERS_KEY)
}

/**
 * Removes everything this app stored on this device: the IndexedDB library index and
 * every `swaranidhi:*` localStorage key (playback session, markers). Optionally records
 * the account that was refused access so the no-access screen survives the reload.
 */
export async function wipeDevice(opts: { noAccessEmail?: string | null } = {}): Promise<void> {
  await clearAllData()
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(KEY_PREFIX)) localStorage.removeItem(key)
  }
  if (opts.noAccessEmail !== undefined) {
    localStorage.setItem(NO_ACCESS_KEY, opts.noAccessEmail ?? '')
  }
}
