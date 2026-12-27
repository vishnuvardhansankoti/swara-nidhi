import { driveFetch, DriveApiError, withRateLimitBackoff } from './driveFetch'
import {
  LARGE_FILE_THRESHOLD_BYTES,
  type DriveFolderNode,
  type LyricsExtension,
  type LyricsOnlyEntry,
  type Track,
} from '../types'

const FILES_ENDPOINT = 'https://www.googleapis.com/drive/v3/files'
const FOLDER_MIME = 'application/vnd.google-apps.folder'

interface RawDriveFile {
  id: string
  name: string
  mimeType: string
  size?: string
  parents?: string[]
  modifiedTime: string
}

interface FilesListPage {
  nextPageToken?: string
  files: RawDriveFile[]
}

async function listChildren(folderId: string, onRetry?: (attempt: number, delayMs: number) => void) {
  const results: RawDriveFile[] = []
  let pageToken: string | undefined

  do {
    const url = new URL(FILES_ENDPOINT)
    url.searchParams.set(
      'q',
      `'${folderId}' in parents and trashed = false and ` +
        `(mimeType = '${FOLDER_MIME}' or mimeType contains 'audio/' or ` +
        `mimeType = 'text/plain' or mimeType = 'application/octet-stream')`,
    )
    url.searchParams.set('fields', 'nextPageToken,files(id,name,mimeType,size,parents,modifiedTime)')
    url.searchParams.set('pageSize', '1000')
    if (pageToken) url.searchParams.set('pageToken', pageToken)

    const page = await withRateLimitBackoff(
      async () => {
        const res = await driveFetch(url.toString())
        if (!res.ok) throw await DriveApiError.fromResponse(res)
        return (await res.json()) as FilesListPage
      },
      { onRetry },
    )

    results.push(...page.files)
    pageToken = page.nextPageToken
  } while (pageToken)

  return results
}

/** Splits "01 Track.mp3" into { base: "01 Track", ext: "mp3" } (ext lowercased, null if no dot). */
function splitExtension(filename: string): { base: string; ext: string | null } {
  const idx = filename.lastIndexOf('.')
  if (idx <= 0) return { base: filename, ext: null }
  return { base: filename.slice(0, idx), ext: filename.slice(idx + 1).toLowerCase() }
}

function isLyricsExtension(ext: string | null): ext is LyricsExtension {
  return ext === 'txt' || ext === 'lrc'
}

export interface ScanResult {
  folders: DriveFolderNode[]
  tracks: Track[]
  lyricsOnly: LyricsOnlyEntry[]
}

export interface ScanOptions {
  onProgress?: (foldersScanned: number, tracksFound: number) => void
  onRetry?: (attempt: number, delayMs: number) => void
}

/**
 * Recursively walks a Drive folder tree (BFS) starting at rootFolderId,
 * collecting subfolders, audio files, and their optional lyrics companions
 * (PRD.md §9.2). See PRD.md section 4.2.
 */
export async function scanRootFolder(
  rootFolderId: string,
  rootFolderName: string,
  opts: ScanOptions = {},
): Promise<ScanResult> {
  const worklist: string[] = [rootFolderId]
  const folders: DriveFolderNode[] = [
    { id: rootFolderId, name: rootFolderName, parentId: null, isRoot: true, modifiedTime: new Date().toISOString() },
  ]
  const rawTracks: { file: RawDriveFile; parentFolderId: string; base: string }[] = []
  const rawLyrics: { file: RawDriveFile; parentFolderId: string; base: string; ext: LyricsExtension }[] = []
  let foldersScanned = 0

  while (worklist.length > 0) {
    const folderId = worklist.shift()!
    const children = await listChildren(folderId, opts.onRetry)
    foldersScanned += 1

    for (const f of children) {
      if (f.mimeType === FOLDER_MIME) {
        folders.push({ id: f.id, name: f.name, parentId: folderId, isRoot: false, modifiedTime: f.modifiedTime })
        worklist.push(f.id)
        continue
      }

      const { base, ext } = splitExtension(f.name)
      if (f.mimeType.includes('audio/')) {
        rawTracks.push({ file: f, parentFolderId: folderId, base })
      } else if (isLyricsExtension(ext)) {
        // `text/plain`/`application/octet-stream` in the query above are only a coarse
        // pre-filter — Drive has no registered mimeType for .lrc, so matching is done by
        // filename extension (PRD.md §9.3). Anything else matching that coarse filter
        // (a stray non-.txt/.lrc file) falls through and is discarded, not indexed.
        rawLyrics.push({ file: f, parentFolderId: folderId, base, ext })
      }
    }
    opts.onProgress?.(foldersScanned, rawTracks.length)
  }

  const folderById = new Map(folders.map((f) => [f.id, f]))
  const folderPathOf = (folderId: string): string[] => {
    const path: string[] = []
    let current: DriveFolderNode | undefined = folderById.get(folderId)
    while (current) {
      path.unshift(current.name)
      current = current.parentId ? folderById.get(current.parentId) : undefined
    }
    return path
  }

  // Pair lyrics to audio by same-folder + same-base-filename (PRD.md §9.2). If a base name
  // has both a .txt and a .lrc companion, .txt wins — only its content is used.
  const lyricsByKey = new Map<string, { file: RawDriveFile; parentFolderId: string; ext: LyricsExtension }>()
  for (const { file, parentFolderId, base, ext } of rawLyrics) {
    const key = `${parentFolderId}::${base}`
    const existing = lyricsByKey.get(key)
    if (!existing || (existing.ext === 'lrc' && ext === 'txt')) {
      lyricsByKey.set(key, { file, parentFolderId, ext })
    }
  }

  const consumedLyricsKeys = new Set(rawTracks.map((t) => `${t.parentFolderId}::${t.base}`))

  const tracks: Track[] = rawTracks.map(({ file, parentFolderId, base }) => {
    const sizeBytes = file.size ? Number(file.size) : 0
    const lyricsMatch = lyricsByKey.get(`${parentFolderId}::${base}`)
    return {
      id: file.id,
      name: file.name,
      mimeType: file.mimeType,
      sizeBytes,
      parentFolderId,
      folderPath: folderPathOf(parentFolderId),
      modifiedTime: file.modifiedTime,
      isLargeFile: sizeBytes > LARGE_FILE_THRESHOLD_BYTES,
      availability: 'available',
      tags: {
        title: null,
        artist: null,
        album: null,
        durationSeconds: null,
        albumArtDataUrl: null,
        tagExtractionStatus: 'pending',
      },
      lyricsFileId: lyricsMatch?.file.id ?? null,
      lyricsFileExtension: lyricsMatch?.ext ?? null,
    }
  })

  const lyricsOnly: LyricsOnlyEntry[] = [...lyricsByKey.entries()]
    .filter(([key]) => !consumedLyricsKeys.has(key))
    .map(([, { file, parentFolderId, ext }]) => ({
      id: file.id,
      name: file.name,
      parentFolderId,
      folderPath: folderPathOf(parentFolderId),
      modifiedTime: file.modifiedTime,
      availability: 'available',
      lyricsFileExtension: ext,
    }))

  return { folders, tracks, lyricsOnly }
}

/** Validates a pasted folder ID resolves to an accessible Drive folder before adding it as a root. */
export async function validateFolderId(folderId: string): Promise<{ id: string; name: string }> {
  const url = new URL(`${FILES_ENDPOINT}/${folderId}`)
  url.searchParams.set('fields', 'id,name,mimeType')
  const res = await driveFetch(url.toString())
  if (!res.ok) throw await DriveApiError.fromResponse(res)
  const body = (await res.json()) as { id: string; name: string; mimeType: string }
  if (body.mimeType !== FOLDER_MIME) {
    throw new Error('The pasted link does not point to a Drive folder.')
  }
  return { id: body.id, name: body.name }
}

const FOLDER_ID_PATTERN = /\/folders\/([a-zA-Z0-9_-]{10,})/

export function extractFolderId(input: string): string | null {
  const trimmed = input.trim()
  if (/^[a-zA-Z0-9_-]{10,}$/.test(trimmed)) return trimmed
  return trimmed.match(FOLDER_ID_PATTERN)?.[1] ?? null
}
