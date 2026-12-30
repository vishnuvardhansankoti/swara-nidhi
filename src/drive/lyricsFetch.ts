import { driveFetch, DriveApiError } from './driveFetch'
import { getCachedLyrics } from '../db/indexedDb'

/** Fetches a lyrics companion file's raw text content. PRD.md §9.6 / Appendix C.4. */
export async function fetchLyricsTextFromDrive(fileId: string, signal?: AbortSignal): Promise<string> {
  const url = `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`
  const res = await driveFetch(url, { signal })
  if (!res.ok) throw await DriveApiError.fromResponse(res)
  return res.text()
}

/** Lyrics text, from the offline copy if one was saved (PRD.md §12), else from Drive. */
export async function fetchLyricsText(fileId: string): Promise<string> {
  const cached = await getCachedLyrics(fileId).catch(() => undefined)
  if (cached) return cached.text
  return fetchLyricsTextFromDrive(fileId)
}
