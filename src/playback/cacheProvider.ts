import { deleteCacheEntries, getAllCacheEntries, getCacheEntry, putCacheEntry } from '../db/indexedDb'
import type { CacheProvider } from '../types'

/**
 * IndexedDB-backed implementation of the CacheProvider extension point (PRD.md §5.6 / §12).
 * Only tracks the user explicitly saves offline are stored (see src/offline/) — streaming
 * a track never writes it here, so the cache never grows behind the user's back.
 */
export const cacheProvider: CacheProvider = {
  async getTrackBlob(trackId) {
    const entry = await getCacheEntry(trackId).catch(() => undefined)
    if (!entry) return null
    void putCacheEntry({ ...entry, lastAccessedEpochMs: Date.now() }).catch(() => {})
    return entry.blob
  },

  async putTrackBlob(trackId, blob, sourceModifiedTime) {
    await putCacheEntry({
      key: trackId,
      blob,
      sizeBytes: blob.size,
      lastAccessedEpochMs: Date.now(),
      sourceModifiedTime,
    })
  },

  async evictLeastRecentlyUsed(targetFreeBytes) {
    const entries = (await getAllCacheEntries()).sort((a, b) => a.lastAccessedEpochMs - b.lastAccessedEpochMs)
    const toDelete: string[] = []
    let freed = 0
    for (const entry of entries) {
      if (freed >= targetFreeBytes) break
      toDelete.push(entry.key)
      freed += entry.sizeBytes
    }
    if (toDelete.length) await deleteCacheEntries(toDelete)
  },
}
