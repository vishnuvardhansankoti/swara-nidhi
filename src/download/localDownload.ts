// Save tracks / folders from Drive for offline listening.
//
// Three targets:
//  - 'app' (every browser): audio and lyrics are kept inside the app (IndexedDB) and play in
//    swaranidhi with no connection — see PRD.md §12. Already-saved, unchanged files are skipped.
// For saving real files to the device ("Download to device"), one of two strategies is picked
// by browser capability:
//  - 'folder-picker' (Chromium desktop, some Android): the user picks any directory via the
//    File System Access API; files are streamed straight to disk (never held in memory) and
//    the Drive subfolder structure is recreated underneath it. Files already present with
//    the expected size are skipped, so re-running a folder download resumes it.
//  - 'browser-download' (Safari, Firefox, iOS): each file is fetched and handed to the
//    browser's normal download flow. Location is the browser's download folder (or wherever
//    the browser asks), and subfolders cannot be created — files land flat.

import { driveFetch, DriveApiError } from '../drive/driveFetch'
import { getCacheEntry, putCachedLyrics } from '../db/indexedDb'
import { cacheProvider } from '../playback/cacheProvider'
import type { FolderNode } from '../state/folderTree'
import type { IndexedDBLyricsOnlyRecord, IndexedDBTrackRecord } from '../types'

export interface DownloadItem {
  kind: 'audio' | 'lyrics'
  fileId: string
  mimeType: string | null
  /** Drive modifiedTime, so an unchanged offline copy is not fetched again; null if unknown. */
  sourceModifiedTime: string | null
  fileName: string
  /** Subfolders below the chosen destination, e.g. ["Album", "Disc 1"]. */
  relativeDir: string[]
  /** Known size in bytes, used to skip files already saved; null if unknown (lyrics). */
  expectedSizeBytes: number | null
}

export interface DownloadProgressInfo {
  completedFiles: number
  skippedFiles: number
  totalFiles: number
  currentFileName: string | null
  currentFileLoadedBytes: number
  currentFileTotalBytes: number | null
}

export type DownloadStrategy = 'folder-picker' | 'browser-download'

export type DownloadTarget =
  | { kind: 'directory'; handle: FileSystemDirectoryHandle }
  | { kind: 'browser' }
  | { kind: 'app' }

interface DirectoryPickerOptions {
  id?: string
  mode?: 'read' | 'readwrite'
  startIn?: 'music' | 'downloads' | 'documents' | 'desktop' | FileSystemHandle
}

type WindowWithPicker = Window & {
  showDirectoryPicker?: (options?: DirectoryPickerOptions) => Promise<FileSystemDirectoryHandle>
}

export function getDownloadStrategy(): DownloadStrategy {
  return typeof (window as WindowWithPicker).showDirectoryPicker === 'function' ? 'folder-picker' : 'browser-download'
}

/**
 * Must be called synchronously from a click handler (browsers require a user gesture).
 * Resolves null if the user dismissed the picker.
 */
export async function pickDestinationFolder(): Promise<FileSystemDirectoryHandle | null> {
  const picker = (window as WindowWithPicker).showDirectoryPicker
  if (!picker) return null
  try {
    // `id` makes the browser reopen the picker where the user last saved.
    return await picker({ id: 'swaranidhi-downloads', mode: 'readwrite', startIn: 'music' })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return null
    throw err
  }
}

// ---------------------------------------------------------------------------
// Building the list of files to save
// ---------------------------------------------------------------------------

/** Replaces characters that are illegal in file/folder names on Windows, macOS or Android. */
export function sanitizeFileName(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|]/g, '_')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f]/g, '')
    .replace(/[. ]+$/, '')
    .trim()
  return cleaned || 'untitled'
}

function lyricsFileNameFor(track: IndexedDBTrackRecord): string | null {
  if (!track.lyricsFileId || !track.lyricsFileExtension) return null
  const idx = track.name.lastIndexOf('.')
  const base = idx > 0 ? track.name.slice(0, idx) : track.name
  // Same base name as the audio file, so local players (VLC, Poweramp, …) pick up .lrc lyrics.
  return `${base}.${track.lyricsFileExtension}`
}

function itemsForTrack(track: IndexedDBTrackRecord, relativeDir: string[]): DownloadItem[] {
  const items: DownloadItem[] = [
    {
      kind: 'audio',
      fileId: track.id,
      mimeType: track.mimeType,
      sourceModifiedTime: track.modifiedTime,
      fileName: track.name,
      relativeDir,
      expectedSizeBytes: track.sizeBytes || null,
    },
  ]
  const lyricsName = lyricsFileNameFor(track)
  if (track.lyricsFileId && lyricsName) {
    items.push({
      kind: 'lyrics',
      fileId: track.lyricsFileId,
      mimeType: null,
      sourceModifiedTime: null,
      fileName: lyricsName,
      relativeDir,
      expectedSizeBytes: null,
    })
  }
  return items
}

/** Tracks (plus their lyrics files), saved directly into the chosen folder. */
export function buildTracksDownload(tracks: IndexedDBTrackRecord[]): DownloadItem[] {
  return tracks.filter((t) => t.availability === 'available').flatMap((t) => itemsForTrack(t, []))
}

export function buildLyricsOnlyDownload(entry: IndexedDBLyricsOnlyRecord, relativeDir: string[] = []): DownloadItem {
  return {
    kind: 'lyrics',
    fileId: entry.id,
    mimeType: null,
    sourceModifiedTime: entry.modifiedTime,
    fileName: entry.name,
    relativeDir,
    expectedSizeBytes: null,
  }
}

/**
 * Every track (with lyrics) and lyrics-only file under `node`, recursively. The folder
 * itself is recreated inside the destination, so picking "Music" for folder "Album"
 * yields Music/Album/....
 *
 * @param depth index of `node` within each entry's `folderPath` (0 for a root node).
 */
export function buildFolderDownload(
  node: FolderNode,
  depth: number,
  tracksById: Map<string, IndexedDBTrackRecord>,
  lyricsOnlyById: Map<string, IndexedDBLyricsOnlyRecord>,
): DownloadItem[] {
  const items: DownloadItem[] = []
  const visit = (n: FolderNode) => {
    for (const id of n.trackIds) {
      const track = tracksById.get(id)
      if (track && track.availability === 'available') {
        items.push(...itemsForTrack(track, track.folderPath.slice(depth)))
      }
    }
    for (const id of n.lyricsOnlyIds) {
      const entry = lyricsOnlyById.get(id)
      if (entry && entry.availability === 'available') {
        items.push(buildLyricsOnlyDownload(entry, entry.folderPath.slice(depth)))
      }
    }
    n.children.forEach(visit)
  }
  visit(node)
  return items
}

// ---------------------------------------------------------------------------
// Running a download
// ---------------------------------------------------------------------------

async function openDriveFile(fileId: string, signal: AbortSignal): Promise<Response> {
  const res = await driveFetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, { signal })
  if (!res.ok) throw await DriveApiError.fromResponse(res)
  return res
}

/** Wraps a response body so every chunk reports progress as it flows through. */
function withProgress(
  body: ReadableStream<Uint8Array>,
  onChunk: (bytes: number) => void,
): ReadableStream<Uint8Array> {
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        onChunk(chunk.byteLength)
        controller.enqueue(chunk)
      },
    }),
  )
}

async function getSubdirectory(root: FileSystemDirectoryHandle, segments: string[]) {
  let dir = root
  for (const segment of segments) {
    dir = await dir.getDirectoryHandle(sanitizeFileName(segment), { create: true })
  }
  return dir
}

async function alreadySaved(dir: FileSystemDirectoryHandle, name: string, expectedSize: number | null) {
  if (expectedSize == null) return false
  try {
    const existing = await (await dir.getFileHandle(name)).getFile()
    return existing.size === expectedSize
  } catch {
    return false // NotFoundError — not saved yet
  }
}

export interface RunDownloadOptions {
  items: DownloadItem[]
  target: DownloadTarget
  signal: AbortSignal
  onProgress: (info: DownloadProgressInfo) => void
}

export interface DownloadResult {
  savedFiles: number
  skippedFiles: number
  failed: { fileName: string; message: string }[]
}

/** Reports bytes of the current file as they arrive; `total` may be refined once known. */
interface ByteReporter {
  setTotal(total: number | null): void
  add(bytes: number): void
}

type Saver = (item: DownloadItem, fileName: string, signal: AbortSignal, bytes: ByteReporter) => Promise<'saved' | 'skipped'>

export async function runDownload({ items, target, signal, onProgress }: RunDownloadOptions): Promise<DownloadResult> {
  const save = saverFor(target)
  const result: DownloadResult = { savedFiles: 0, skippedFiles: 0, failed: [] }
  const progress: DownloadProgressInfo = {
    completedFiles: 0,
    skippedFiles: 0,
    totalFiles: items.length,
    currentFileName: null,
    currentFileLoadedBytes: 0,
    currentFileTotalBytes: null,
  }
  const report = () => onProgress({ ...progress })
  const bytes: ByteReporter = {
    setTotal(total) {
      progress.currentFileTotalBytes = total
      report()
    },
    add(n) {
      progress.currentFileLoadedBytes += n
      report()
    },
  }
  report()

  for (const item of items) {
    if (signal.aborted) break
    const fileName = sanitizeFileName(item.fileName)
    progress.currentFileName = fileName
    progress.currentFileLoadedBytes = 0
    progress.currentFileTotalBytes = item.expectedSizeBytes
    report()

    try {
      if ((await save(item, fileName, signal, bytes)) === 'skipped') {
        result.skippedFiles++
        progress.skippedFiles++
      } else {
        result.savedFiles++
      }
    } catch (err) {
      if (signal.aborted) break
      result.failed.push({ fileName, message: describeError(err) })
    }

    progress.completedFiles++
    report()
  }

  progress.currentFileName = null
  report()
  return result
}

function describeError(err: unknown): string {
  if (err instanceof DOMException && err.name === 'QuotaExceededError') {
    return 'Not enough storage space on this device.'
  }
  return err instanceof Error ? err.message : String(err)
}

function saverFor(target: DownloadTarget): Saver {
  switch (target.kind) {
    case 'directory':
      return (item, fileName, signal, bytes) => saveToDirectory(target.handle, item, fileName, signal, bytes)
    case 'browser':
      return saveViaBrowser
    case 'app':
      return saveInApp
  }
}

async function fetchWithProgress(item: DownloadItem, signal: AbortSignal, bytes: ByteReporter) {
  const res = await openDriveFile(item.fileId, signal)
  bytes.setTotal(Number(res.headers.get('Content-Length')) || item.expectedSizeBytes)
  const body = res.body ? withProgress(res.body, (n) => bytes.add(n)) : null
  return { res, body }
}

async function saveToDirectory(
  root: FileSystemDirectoryHandle,
  item: DownloadItem,
  fileName: string,
  signal: AbortSignal,
  bytes: ByteReporter,
): Promise<'saved' | 'skipped'> {
  const dir = await getSubdirectory(root, item.relativeDir)
  if (await alreadySaved(dir, fileName, item.expectedSizeBytes)) return 'skipped'

  const { res, body } = await fetchWithProgress(item, signal, bytes)
  const fileHandle = await dir.getFileHandle(fileName, { create: true })
  // createWritable writes to a temporary swap file; the real file only appears once the
  // stream closes, so a cancelled or failed download never leaves a truncated track behind.
  const writable = await fileHandle.createWritable()
  if (!body) {
    await writable.write(await res.blob())
    await writable.close()
  } else {
    await body.pipeTo(writable, { signal })
  }
  return 'saved'
}

async function saveViaBrowser(
  item: DownloadItem,
  fileName: string,
  signal: AbortSignal,
  bytes: ByteReporter,
): Promise<'saved'> {
  const { res, body } = await fetchWithProgress(item, signal, bytes)
  const blob = body ? await new Response(body).blob() : await res.blob()

  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  // Give the browser time to start reading the blob before releasing it.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return 'saved'
}

async function saveInApp(
  item: DownloadItem,
  _fileName: string,
  signal: AbortSignal,
  bytes: ByteReporter,
): Promise<'saved' | 'skipped'> {
  if (item.kind === 'audio') {
    const existing = await getCacheEntry(item.fileId)
    if (existing && existing.sourceModifiedTime === item.sourceModifiedTime) return 'skipped'
  }

  const { res, body } = await fetchWithProgress(item, signal, bytes)
  const response = body ? new Response(body) : res

  if (item.kind === 'lyrics') {
    await putCachedLyrics({ fileId: item.fileId, text: await response.text() })
  } else {
    const raw = await response.blob()
    const blob = item.mimeType && raw.type !== item.mimeType ? new Blob([raw], { type: item.mimeType }) : raw
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
    await cacheProvider.putTrackBlob(item.fileId, blob, item.sourceModifiedTime ?? '')
  }
  return 'saved'
}
