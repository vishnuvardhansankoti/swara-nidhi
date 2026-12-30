import { useCallback, useEffect, useRef, useState } from 'react'
import { scanRootFolder } from '../drive/scan'
import { runTagExtractionQueue } from '../drive/tags'
import { checkLibraryAccess, type AccessResult } from '../drive/access'
import {
  getAllTracks,
  putTracks,
  putFolders,
  deleteTracksByIds,
  getTracksForRoot,
  putScanState,
  getScanState,
  getAllLyricsOnly,
  getLyricsOnlyForRoot,
  putLyricsOnly,
  deleteLyricsOnlyByIds,
  purgeRootsOtherThan,
} from '../db/indexedDb'
import { removeLegacyRootFolders } from '../db/localState'
import { AUTO_RESCAN_INTERVAL_MS, ROOT_FOLDER_ID } from '../config'
import type { IndexedDBLyricsOnlyRecord, IndexedDBTrackRecord, ScanState } from '../types'

export interface LibraryState {
  tracks: IndexedDBTrackRecord[]
  lyricsOnly: IndexedDBLyricsOnlyRecord[]
  scanState: ScanState | null
  /** Access check + rescan. Resolves with the access result so callers can react to 'denied'. */
  rescan: () => Promise<AccessResult | null>
  /** True when the library has never been scanned or the last scan is older than 12h. */
  isStale: () => boolean
  error: string | null
}

/**
 * The single configured library (PRD.md §10.2). Every rescan runs the root-folder access
 * check first (§10.4); on 'denied' it does not scan — the caller wipes the device.
 */
export function useLibrary(): LibraryState {
  const [tracks, setTracks] = useState<IndexedDBTrackRecord[]>([])
  const [lyricsOnly, setLyricsOnly] = useState<IndexedDBLyricsOnlyRecord[]>([])
  const [scanState, setScanState] = useState<ScanState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const tagCancelRef = useRef<{ cancel: () => void } | null>(null)
  const scanStateRef = useRef<ScanState | null>(null)
  const rescanInFlightRef = useRef<Promise<AccessResult | null> | null>(null)

  // Started once on first render (lazy initializer); state setters run asynchronously.
  const [loaded] = useState(() =>
    (async () => {
      removeLegacyRootFolders()
      await purgeRootsOtherThan(ROOT_FOLDER_ID)
      const [t, l, st] = await Promise.all([getAllTracks(), getAllLyricsOnly(), getScanState(ROOT_FOLDER_ID)])
      setTracks(t)
      setLyricsOnly(l)
      setScanState(st ?? null)
    })(),
  )

  useEffect(() => {
    scanStateRef.current = scanState
  }, [scanState])

  useEffect(() => () => tagCancelRef.current?.cancel(), [])

  const updateScanState = useCallback(async (state: ScanState) => {
    await putScanState(state)
    scanStateRef.current = state
    setScanState(state)
  }, [])

  const isStale = useCallback(() => {
    const last = scanStateRef.current?.lastScannedAtEpochMs
    return last == null || Date.now() - last > AUTO_RESCAN_INTERVAL_MS
  }, [])

  const doRescan = useCallback(async (): Promise<AccessResult | null> => {
    await loaded
    setError(null)
    const rootFolderId = ROOT_FOLDER_ID
    const previousName = scanStateRef.current?.rootFolderName ?? 'Library'

    let access: AccessResult
    try {
      access = await checkLibraryAccess()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      return null
    }
    if (access.status === 'denied') return access

    const rootName = access.rootFolderName || previousName
    await updateScanState({
      rootFolderId,
      rootFolderName: rootName,
      lastScannedAtEpochMs: scanStateRef.current?.lastScannedAtEpochMs ?? null,
      status: 'scanning',
    })

    try {
      const existing = await getTracksForRoot(rootFolderId)
      const existingById = new Map(existing.map((t) => [t.id, t]))
      const existingLyricsOnly = await getLyricsOnlyForRoot(rootFolderId)

      const { folders, tracks: scanned, lyricsOnly: scannedLyricsOnly } = await scanRootFolder(rootFolderId, rootName)

      const scannedIds = new Set(scanned.map((t) => t.id))
      const staleIds = existing.filter((t) => !scannedIds.has(t.id)).map((t) => t.id)
      if (staleIds.length) await deleteTracksByIds(staleIds)

      const scannedLyricsOnlyIds = new Set(scannedLyricsOnly.map((l) => l.id))
      const staleLyricsOnlyIds = existingLyricsOnly.filter((l) => !scannedLyricsOnlyIds.has(l.id)).map((l) => l.id)
      if (staleLyricsOnlyIds.length) await deleteLyricsOnlyByIds(staleLyricsOnlyIds)

      const toExtractTags = scanned.filter((t) => {
        const prev = existingById.get(t.id)
        return !prev || prev.modifiedTime !== t.modifiedTime
      })
      const toExtractIds = new Set(toExtractTags.map((t) => t.id))

      const merged: IndexedDBTrackRecord[] = scanned.map((t) => ({
        ...t,
        rootFolderId,
        tags: toExtractIds.has(t.id) ? t.tags : existingById.get(t.id)!.tags,
      }))
      const mergedById = new Map(merged.map((t) => [t.id, t]))
      const mergedLyricsOnly: IndexedDBLyricsOnlyRecord[] = scannedLyricsOnly.map((l) => ({ ...l, rootFolderId }))

      await putFolders(rootFolderId, folders)
      await putTracks(merged)
      await putLyricsOnly(mergedLyricsOnly)

      setTracks(merged)
      setLyricsOnly(mergedLyricsOnly)

      await updateScanState({ rootFolderId, rootFolderName: rootName, lastScannedAtEpochMs: Date.now(), status: 'idle' })

      tagCancelRef.current?.cancel()
      tagCancelRef.current = runTagExtractionQueue(toExtractTags, (trackId, tags) => {
        setTracks((prev) => prev.map((t) => (t.id === trackId ? { ...t, tags } : t)))
        const base = mergedById.get(trackId)
        if (base) void putTracks([{ ...base, tags }])
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      await updateScanState({
        rootFolderId,
        rootFolderName: rootName,
        lastScannedAtEpochMs: scanStateRef.current?.lastScannedAtEpochMs ?? null,
        status: 'error',
        lastError: message,
      })
      setError(message)
    }
    return access
  }, [loaded, updateScanState])

  // Coalesce overlapping rescans (e.g. auto-rescan racing a manual tap).
  const rescan = useCallback(() => {
    if (!rescanInFlightRef.current) {
      rescanInFlightRef.current = doRescan().finally(() => {
        rescanInFlightRef.current = null
      })
    }
    return rescanInFlightRef.current
  }, [doRescan])

  return { tracks, lyricsOnly, scanState, rescan, isStale, error }
}
