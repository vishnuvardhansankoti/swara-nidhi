import { driveFetch, DriveApiError } from './driveFetch'

/** Fetches a lyrics companion file's raw text content. PRD.md §9.6 / Appendix C.4. */
export async function fetchLyricsText(fileId: string): Promise<string> {
  const url = `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`
  const res = await driveFetch(url)
  if (!res.ok) throw await DriveApiError.fromResponse(res)
  return res.text()
}
