import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  clearOfflineCopies,
  deleteCacheEntries,
  deleteCachedLyrics,
  getAllCacheEntries,
  getAllCachedLyricsIds,
} from '../db/indexedDb'
import type { DownloadItem } from '../download/localDownload'
import type { IndexedDBLyricsOnlyRecord, IndexedDBTrackRecord } from '../types'

interface OfflineAudioInfo {
  sourceModifiedTime: string
  sizeBytes: number
}

export interface OfflineLibraryState {
  /** Track IDs with an offline copy inside the app. */
  audio: Map<string, OfflineAudioInfo>
  /** Lyrics file IDs with an offline copy inside the app. */
  lyricsIds: Set<string>
  totalBytes: number
  isTrackOffline: (trackId: string) => boolean
  refresh: () => Promise<void>
  remove: (items: DownloadItem[]) => Promise<void>
  removeAll: () => Promise<void>
  /**
   * After a rescan: drops copies of files that are gone from Drive and returns tracks whose
   * Drive file changed since it was saved (their copy is kept until it is replaced).
   */
  reconcile: (tracks: IndexedDBTrackRecord[], lyricsOnly: IndexedDBLyricsOnlyRecord[]) => Promise<IndexedDBTrackRecord[]>
}

interface OfflineSnapshot {
  audio: Map<string, OfflineAudioInfo>
  lyricsIds: Set<string>
}

async function loadSnapshot(): Promise<OfflineSnapshot> {
  const [entries, lyrics] = await Promise.all([getAllCacheEntries(), getAllCachedLyricsIds()])
  return {
    audio: new Map(entries.map((e) => [e.key, { sourceModifiedTime: e.sourceModifiedTime, sizeBytes: e.sizeBytes }])),
    lyricsIds: new Set(lyrics),
  }
}

/** What is saved for offline playback inside the app (PRD.md §12). */
export function useOfflineLibrary(): OfflineLibraryState {
  const [audio, setAudio] = useState<Map<string, OfflineAudioInfo>>(new Map())
  const [lyricsIds, setLyricsIds] = useState<Set<string>>(new Set())

  const apply = useCallback((snapshot: OfflineSnapshot) => {
    setAudio(snapshot.audio)
    setLyricsIds(snapshot.lyricsIds)
  }, [])

  const refresh = useCallback(async () => apply(await loadSnapshot()), [apply])

  useEffect(() => {
    let cancelled = false
    void loadSnapshot().then((snapshot) => {
      if (!cancelled) apply(snapshot)
    })
    return () => {
      cancelled = true
    }
  }, [apply])

  const remove = useCallback(
    async (items: DownloadItem[]) => {
      await deleteCacheEntries(items.filter((i) => i.kind === 'audio').map((i) => i.fileId))
      await deleteCachedLyrics(items.filter((i) => i.kind === 'lyrics').map((i) => i.fileId))
      await refresh()
    },
    [refresh],
  )

  const removeAll = useCallback(async () => {
    await clearOfflineCopies()
    await refresh()
  }, [refresh])

  const reconcile = useCallback(
    async (tracks: IndexedDBTrackRecord[], lyricsOnly: IndexedDBLyricsOnlyRecord[]) => {
      const [entries, cachedLyricsIds] = await Promise.all([getAllCacheEntries(), getAllCachedLyricsIds()])
      const tracksById = new Map(tracks.map((t) => [t.id, t]))

      const goneAudio = entries.filter((e) => !tracksById.has(e.key)).map((e) => e.key)
      const changed = entries.flatMap((e) => {
        const track = tracksById.get(e.key)
        return track && track.modifiedTime !== e.sourceModifiedTime ? [track] : []
      })

      // Keep lyrics that still belong to a saved track or to an existing lyrics-only file.
      const keptAudio = new Set(entries.map((e) => e.key).filter((k) => !goneAudio.includes(k)))
      const wantedLyrics = new Set([
        ...lyricsOnly.map((l) => l.id),
        ...tracks.filter((t) => keptAudio.has(t.id) && t.lyricsFileId).map((t) => t.lyricsFileId!),
      ])
      const goneLyrics = cachedLyricsIds.filter((id) => !wantedLyrics.has(id))

      if (goneAudio.length) await deleteCacheEntries(goneAudio)
      if (goneLyrics.length) await deleteCachedLyrics(goneLyrics)
      if (goneAudio.length || goneLyrics.length) await refresh()
      return changed
    },
    [refresh],
  )

  const totalBytes = useMemo(() => [...audio.values()].reduce((sum, a) => sum + a.sizeBytes, 0), [audio])
  const isTrackOffline = useCallback((trackId: string) => audio.has(trackId), [audio])

  return { audio, lyricsIds, totalBytes, isTrackOffline, refresh, remove, removeAll, reconcile }
}
