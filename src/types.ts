// Core domain types — PRD.md Appendix A.

export interface AuthState {
  status: 'signed-out' | 'authenticating' | 'signed-in' | 'expired'
  accessToken: string | null // in-memory only — never persisted to localStorage/IndexedDB/sessionStorage
  tokenExpiresAtEpochMs: number | null
  scope: 'https://www.googleapis.com/auth/drive.readonly'
  lastError: { code: number; message: string } | null
}

export interface DriveFolderNode {
  id: string
  name: string
  parentId: string | null
  isRoot: boolean
  modifiedTime: string // RFC3339
}

export interface TrackTags {
  title: string | null
  artist: string | null
  album: string | null
  durationSeconds: number | null
  albumArtDataUrl: string | null // downscaled (<=512x512) data: URI, from ID3v2 APIC frame
  tagExtractionStatus: 'pending' | 'success' | 'no-tags-found' | 'failed'
}

export type LyricsExtension = 'txt' | 'lrc'

export interface Track {
  id: string // Drive file ID
  name: string // raw Drive filename, fallback display
  mimeType: string
  sizeBytes: number
  parentFolderId: string
  folderPath: string[] // breadcrumb from root to file
  modifiedTime: string // RFC3339 — drives rescan staleness detection
  isLargeFile: boolean // sizeBytes > LARGE_FILE_THRESHOLD_BYTES
  availability: 'available' | 'unavailable'
  tags: TrackTags
  // v1.1 — PRD.md §9.4: paired by same-folder + same-base-filename; .txt wins over .lrc if both exist
  lyricsFileId: string | null
  lyricsFileExtension: LyricsExtension | null
}

// v1.1 — PRD.md §9.4: a .txt/.lrc with no matching audio file. Never enters a queue.
export interface LyricsOnlyEntry {
  id: string // Drive file ID of the .txt/.lrc itself
  name: string
  parentFolderId: string
  folderPath: string[]
  modifiedTime: string
  availability: 'available' | 'unavailable'
  lyricsFileExtension: LyricsExtension
}

export interface QueueEntry {
  trackId: string
  queuePosition: number // stable original (non-shuffled) order
}

export type RepeatMode = 'off' | 'one' | 'all'

export interface PlaybackSession {
  version: 1
  queue: QueueEntry[]
  shuffledOrder: string[] | null
  currentTrackId: string | null
  positionSeconds: number
  volume: number // 0.0–1.0
  shuffle: boolean
  repeatMode: RepeatMode
  lyricsPanelVisible: boolean // v1.1 — PRD.md §9.6: sticky across track changes within a session
  updatedAtEpochMs: number
}

export interface IndexedDBTrackRecord extends Track {
  rootFolderId: string
}

export interface IndexedDBLyricsOnlyRecord extends LyricsOnlyEntry {
  rootFolderId: string
}

// v1.1 — PRD.md §9.5: what library views (LibraryBrowser, FoldersBrowser) actually render.
export type LibraryEntry =
  | { kind: 'track'; track: IndexedDBTrackRecord }
  | { kind: 'lyrics-only'; entry: IndexedDBLyricsOnlyRecord }

export interface ScanState {
  rootFolderId: string
  rootFolderName: string
  lastScannedAtEpochMs: number | null
  status: 'idle' | 'scanning' | 'error'
  lastError?: string
}

// Offline audio copies (PRD.md §5.6 / §12), stored in IndexedDB `blobCache`.
export interface CacheEntry {
  key: string // trackId
  blob: Blob
  sizeBytes: number
  lastAccessedEpochMs: number
  sourceModifiedTime: string
}

// Offline lyrics text (PRD.md §12), stored in IndexedDB `lyricsCache`.
export interface CachedLyricsRecord {
  fileId: string
  text: string
}

export interface CacheProvider {
  getTrackBlob(trackId: string): Promise<Blob | null>
  putTrackBlob(trackId: string, blob: Blob, sourceModifiedTime: string): Promise<void>
  evictLeastRecentlyUsed(targetFreeBytes: number): Promise<void>
}

export const LARGE_FILE_THRESHOLD_BYTES = 30 * 1024 * 1024
