// Root-folder access check (PRD.md §10.4).
import { driveFetch, DriveApiError, withRateLimitBackoff } from './driveFetch'
import { ROOT_FOLDER_ID } from '../config'

const FILES_ENDPOINT = 'https://www.googleapis.com/drive/v3/files'
const ABOUT_ENDPOINT = 'https://www.googleapis.com/drive/v3/about'
const FOLDER_MIME = 'application/vnd.google-apps.folder'

export type AccessResult =
  | { status: 'ok'; email: string | null; rootFolderName: string }
  | { status: 'denied'; email: string | null }

async function fetchSignedInEmail(): Promise<string | null> {
  try {
    const url = new URL(ABOUT_ENDPOINT)
    url.searchParams.set('fields', 'user(emailAddress)')
    const res = await driveFetch(url.toString())
    if (!res.ok) return null
    const body = (await res.json()) as { user?: { emailAddress?: string } }
    return body.user?.emailAddress ?? null
  } catch {
    return null
  }
}

/**
 * Confirms the signed-in account can read the configured root folder. Needed because
 * `files.list` on an unreadable folder returns an empty list rather than an error.
 * Returns 'denied' only for a definite 404 / 403 insufficientFilePermissions; any other
 * failure (network, 5xx, exhausted rate-limit backoff) is thrown as transient.
 */
export async function checkLibraryAccess(): Promise<AccessResult> {
  if (!ROOT_FOLDER_ID) {
    throw new Error('VITE_ROOT_FOLDER_ID is not configured (see .env.example)')
  }
  const email = await fetchSignedInEmail()
  const url = new URL(`${FILES_ENDPOINT}/${ROOT_FOLDER_ID}`)
  url.searchParams.set('fields', 'id,name,mimeType')
  try {
    const body = await withRateLimitBackoff(async () => {
      const res = await driveFetch(url.toString())
      if (!res.ok) throw await DriveApiError.fromResponse(res)
      return (await res.json()) as { id: string; name: string; mimeType: string }
    })
    if (body.mimeType !== FOLDER_MIME) {
      throw new Error('VITE_ROOT_FOLDER_ID does not point to a Drive folder.')
    }
    return { status: 'ok', email, rootFolderName: body.name }
  } catch (err) {
    if (err instanceof DriveApiError && err.isPermissionDenied) {
      return { status: 'denied', email }
    }
    throw err
  }
}
