import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type {
  CachedLyricsRecord,
  CacheEntry,
  DriveFolderNode,
  IndexedDBLyricsOnlyRecord,
  IndexedDBTrackRecord,
  ScanState,
} from '../types'

const DB_NAME = 'swaranidhi'
const DB_VERSION = 3

interface SwaranidhiDB extends DBSchema {
  tracks: {
    key: string
    value: IndexedDBTrackRecord
    indexes: { 'by-root': string }
  }
  folders: {
    key: string
    value: DriveFolderNode & { rootFolderId: string }
    indexes: { 'by-root': string }
  }
  scanState: {
    key: string // rootFolderId
    value: ScanState
  }
  // v1.1 — PRD.md §9.4: .txt/.lrc files with no matching audio file.
  lyricsOnly: {
    key: string
    value: IndexedDBLyricsOnlyRecord
    indexes: { 'by-root': string }
  }
  // v1.3 — PRD.md §5.6 / §12: audio saved for offline playback, keyed by Drive file ID.
  blobCache: {
    key: string
    value: CacheEntry
  }
  // v1.3 — PRD.md §12: lyrics text saved for offline viewing, keyed by Drive file ID.
  lyricsCache: {
    key: string
    value: CachedLyricsRecord
  }
}

const ALL_STORES = ['tracks', 'folders', 'scanState', 'lyricsOnly', 'blobCache', 'lyricsCache'] as const

let dbPromise: Promise<IDBPDatabase<SwaranidhiDB>> | null = null

function getDb() {
  // Schema is intentionally versioned from day one — each bump only adds stores it
  // needs (guarded by objectStoreNames.contains), never recreates existing ones, so
  // upgrading never touches previously-indexed data. See PRD.md section 4.4 / 5.6 / 9.4.
  if (!dbPromise) {
    dbPromise = openDB<SwaranidhiDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('tracks')) {
          const tracks = db.createObjectStore('tracks', { keyPath: 'id' })
          tracks.createIndex('by-root', 'rootFolderId')
        }

        if (!db.objectStoreNames.contains('folders')) {
          const folders = db.createObjectStore('folders', { keyPath: 'id' })
          folders.createIndex('by-root', 'rootFolderId')
        }

        if (!db.objectStoreNames.contains('scanState')) {
          db.createObjectStore('scanState', { keyPath: 'rootFolderId' })
        }

        if (!db.objectStoreNames.contains('lyricsOnly')) {
          const lyricsOnly = db.createObjectStore('lyricsOnly', { keyPath: 'id' })
          lyricsOnly.createIndex('by-root', 'rootFolderId')
        }

        if (!db.objectStoreNames.contains('blobCache')) {
          db.createObjectStore('blobCache', { keyPath: 'key' })
        }

        if (!db.objectStoreNames.contains('lyricsCache')) {
          db.createObjectStore('lyricsCache', { keyPath: 'fileId' })
        }
      },
    })
  }
  return dbPromise
}

export async function putTracks(tracks: IndexedDBTrackRecord[]): Promise<void> {
  const db = await getDb()
  const tx = db.transaction('tracks', 'readwrite')
  await Promise.all([...tracks.map((t) => tx.store.put(t)), tx.done])
}

export async function putFolders(rootFolderId: string, folders: DriveFolderNode[]): Promise<void> {
  const db = await getDb()
  const tx = db.transaction('folders', 'readwrite')
  await Promise.all([...folders.map((f) => tx.store.put({ ...f, rootFolderId })), tx.done])
}

export async function getAllTracks(): Promise<IndexedDBTrackRecord[]> {
  const db = await getDb()
  return db.getAll('tracks')
}

export async function getTracksForRoot(rootFolderId: string): Promise<IndexedDBTrackRecord[]> {
  const db = await getDb()
  return db.getAllFromIndex('tracks', 'by-root', rootFolderId)
}

export async function deleteTracksByIds(trackIds: string[]): Promise<void> {
  const db = await getDb()
  const tx = db.transaction('tracks', 'readwrite')
  await Promise.all([...trackIds.map((id) => tx.store.delete(id)), tx.done])
}

export async function putScanState(state: ScanState): Promise<void> {
  const db = await getDb()
  await db.put('scanState', state)
}

export async function getScanState(rootFolderId: string): Promise<ScanState | undefined> {
  const db = await getDb()
  return db.get('scanState', rootFolderId)
}

export async function getAllScanStates(): Promise<ScanState[]> {
  const db = await getDb()
  return db.getAll('scanState')
}

export async function deleteRoot(rootFolderId: string): Promise<void> {
  const db = await getDb()
  const trackIds = (await getTracksForRoot(rootFolderId)).map((t) => t.id)
  const folderIds = (await db.getAllFromIndex('folders', 'by-root', rootFolderId)).map((f) => f.id)
  const lyricsOnlyIds = (await getLyricsOnlyForRoot(rootFolderId)).map((l) => l.id)
  const tx = db.transaction(['tracks', 'folders', 'scanState', 'lyricsOnly'], 'readwrite')
  await Promise.all([
    ...trackIds.map((id) => tx.objectStore('tracks').delete(id)),
    ...folderIds.map((id) => tx.objectStore('folders').delete(id)),
    ...lyricsOnlyIds.map((id) => tx.objectStore('lyricsOnly').delete(id)),
    tx.objectStore('scanState').delete(rootFolderId),
    tx.done,
  ])
}

export async function putLyricsOnly(entries: IndexedDBLyricsOnlyRecord[]): Promise<void> {
  const db = await getDb()
  const tx = db.transaction('lyricsOnly', 'readwrite')
  await Promise.all([...entries.map((e) => tx.store.put(e)), tx.done])
}

export async function getAllLyricsOnly(): Promise<IndexedDBLyricsOnlyRecord[]> {
  const db = await getDb()
  return db.getAll('lyricsOnly')
}

export async function getLyricsOnlyForRoot(rootFolderId: string): Promise<IndexedDBLyricsOnlyRecord[]> {
  const db = await getDb()
  return db.getAllFromIndex('lyricsOnly', 'by-root', rootFolderId)
}

export async function deleteLyricsOnlyByIds(ids: string[]): Promise<void> {
  const db = await getDb()
  const tx = db.transaction('lyricsOnly', 'readwrite')
  await Promise.all([...ids.map((id) => tx.store.delete(id)), tx.done])
}

/** Empties every store (offline audio and lyrics included) — used by sign-out and access-revocation wipes (PRD.md §10.4). */
export async function clearAllData(): Promise<void> {
  const db = await getDb()
  const tx = db.transaction([...ALL_STORES], 'readwrite')
  await Promise.all([...ALL_STORES.map((name) => tx.objectStore(name).clear()), tx.done])
}

/** v1.2 migration: drop data for any root other than the configured one (PRD.md §10.2). */
export async function purgeRootsOtherThan(keepRootFolderId: string): Promise<void> {
  const states = await getAllScanStates()
  const tracks = await getAllTracks()
  const lyrics = await getAllLyricsOnly()
  const roots = new Set([
    ...states.map((s) => s.rootFolderId),
    ...tracks.map((t) => t.rootFolderId),
    ...lyrics.map((l) => l.rootFolderId),
  ])
  for (const root of roots) {
    if (root !== keepRootFolderId) await deleteRoot(root)
  }
}

// --- Offline copies (PRD.md §12) ------------------------------------------------------

export async function getCacheEntry(key: string): Promise<CacheEntry | undefined> {
  const db = await getDb()
  return db.get('blobCache', key)
}

export async function putCacheEntry(entry: CacheEntry): Promise<void> {
  const db = await getDb()
  await db.put('blobCache', entry)
}

/** Every saved entry. Blobs read from IndexedDB are disk-backed handles, not loaded into memory. */
export async function getAllCacheEntries(): Promise<CacheEntry[]> {
  const db = await getDb()
  return db.getAll('blobCache')
}

export async function deleteCacheEntries(keys: string[]): Promise<void> {
  const db = await getDb()
  const tx = db.transaction('blobCache', 'readwrite')
  await Promise.all([...keys.map((k) => tx.store.delete(k)), tx.done])
}

export async function getCachedLyrics(fileId: string): Promise<CachedLyricsRecord | undefined> {
  const db = await getDb()
  return db.get('lyricsCache', fileId)
}

export async function putCachedLyrics(record: CachedLyricsRecord): Promise<void> {
  const db = await getDb()
  await db.put('lyricsCache', record)
}

export async function getAllCachedLyricsIds(): Promise<string[]> {
  const db = await getDb()
  return db.getAllKeys('lyricsCache')
}

export async function deleteCachedLyrics(fileIds: string[]): Promise<void> {
  const db = await getDb()
  const tx = db.transaction('lyricsCache', 'readwrite')
  await Promise.all([...fileIds.map((id) => tx.store.delete(id)), tx.done])
}

export async function clearOfflineCopies(): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(['blobCache', 'lyricsCache'], 'readwrite')
  await Promise.all([tx.objectStore('blobCache').clear(), tx.objectStore('lyricsCache').clear(), tx.done])
}
