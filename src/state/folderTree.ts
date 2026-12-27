import type { IndexedDBLyricsOnlyRecord, IndexedDBTrackRecord } from '../types'

export interface FolderNode {
  key: string
  name: string
  trackIds: string[] // direct tracks in this folder, sorted by display name
  lyricsOnlyIds: string[] // direct lyrics-only entries in this folder, sorted by name (PRD.md §9.5)
  children: FolderNode[] // subfolders, sorted by name
  allTrackIds: string[] // this folder's tracks + every descendant's, in play order (audio only — never lyrics-only)
}

interface MutableNode {
  name: string
  key: string
  trackIds: string[]
  lyricsOnlyIds: string[]
  children: Map<string, MutableNode>
}

function displayName(track: IndexedDBTrackRecord): string {
  return track.tags.title ?? track.name
}

/**
 * Builds a navigable folder tree from each track's/lyrics-only entry's `folderPath`
 * breadcrumb — derived from already-loaded data rather than a separate `folders` store
 * join, so folders with no indexed content are naturally omitted. One root node per
 * configured Drive root folder (keyed by rootFolderId so same-named roots never collide).
 * "Play"/"Shuffle" at any level act on `allTrackIds` (recursive, audio-only — lyrics-only
 * entries never enter a queue, PRD.md §9.5).
 */
export function buildFolderTree(
  tracks: IndexedDBTrackRecord[],
  lyricsOnly: IndexedDBLyricsOnlyRecord[] = [],
): FolderNode[] {
  const tracksById = new Map(tracks.map((t) => [t.id, t]))
  const lyricsOnlyById = new Map(lyricsOnly.map((l) => [l.id, l]))
  const roots = new Map<string, MutableNode>()

  const getOrCreateNode = (rootFolderId: string, rootName: string, folderPath: string[]): MutableNode => {
    let node = roots.get(rootFolderId)
    if (!node) {
      node = { name: rootName, key: rootFolderId, trackIds: [], lyricsOnlyIds: [], children: new Map() }
      roots.set(rootFolderId, node)
    }
    for (let i = 1; i < folderPath.length; i++) {
      const segment = folderPath[i]
      const parent: MutableNode = node
      let child = parent.children.get(segment)
      if (!child) {
        child = { name: segment, key: `${parent.key}/${segment}`, trackIds: [], lyricsOnlyIds: [], children: new Map() }
        parent.children.set(segment, child)
      }
      node = child
    }
    return node
  }

  for (const track of tracks) {
    if (track.folderPath.length === 0) continue
    const node = getOrCreateNode(track.rootFolderId, track.folderPath[0], track.folderPath)
    node.trackIds.push(track.id)
  }

  for (const entry of lyricsOnly) {
    if (entry.folderPath.length === 0) continue
    const node = getOrCreateNode(entry.rootFolderId, entry.folderPath[0], entry.folderPath)
    node.lyricsOnlyIds.push(entry.id)
  }

  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name)
  const byDisplayName = (idA: string, idB: string) =>
    displayName(tracksById.get(idA)!).localeCompare(displayName(tracksById.get(idB)!))
  const byLyricsOnlyName = (idA: string, idB: string) =>
    lyricsOnlyById.get(idA)!.name.localeCompare(lyricsOnlyById.get(idB)!.name)

  const finalize = (node: MutableNode): FolderNode => {
    const children = Array.from(node.children.values()).map(finalize).sort(byName)
    const trackIds = [...node.trackIds].sort(byDisplayName)
    const lyricsOnlyIds = [...node.lyricsOnlyIds].sort(byLyricsOnlyName)
    return {
      key: node.key,
      name: node.name,
      trackIds,
      lyricsOnlyIds,
      children,
      allTrackIds: [...trackIds, ...children.flatMap((c) => c.allTrackIds)],
    }
  }

  return Array.from(roots.values()).map(finalize).sort(byName)
}
