import { useState } from 'react'
import type { IndexedDBLyricsOnlyRecord, IndexedDBTrackRecord } from '../types'
import { DownloadToDeviceButton, OfflineBadge, OfflineToggleButton, type SaveActions } from './SaveButtons'

interface Props {
  tracks: IndexedDBTrackRecord[]
  lyricsOnly: IndexedDBLyricsOnlyRecord[]
  currentTrackId: string | null
  onPlay: (trackIds: string[], startTrackId: string) => void
  onViewLyrics: (fileId: string, title: string, subtitle?: string) => void
  save: SaveActions
}

type Row =
  | { kind: 'track'; sortKey: string; track: IndexedDBTrackRecord }
  | { kind: 'lyrics-only'; sortKey: string; entry: IndexedDBLyricsOnlyRecord }

/**
 * Global, filename-based search across the whole library (not scoped to a folder) — a
 * single row per mp3+txt combination (a paired `Track` already carries `lyricsFileId`),
 * offering both "play" and "view lyrics" actions where available.
 */
export function SearchPanel({ tracks, lyricsOnly, currentTrackId, onPlay, onViewLyrics, save }: Props) {
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()

  const rows: Row[] = q
    ? [
        ...tracks
          .filter((t) => t.name.toLowerCase().includes(q))
          .map((track) => ({ kind: 'track' as const, sortKey: track.name, track })),
        ...lyricsOnly
          .filter((l) => l.name.toLowerCase().includes(q))
          .map((entry) => ({ kind: 'lyrics-only' as const, sortKey: entry.name, entry })),
      ].sort((a, b) => a.sortKey.localeCompare(b.sortKey))
    : []

  // Playing a result queues every track currently matched by the search (in displayed
  // order), not just the one clicked, so Next/Previous moves through the result set.
  const matchedTrackIds = rows.filter((r) => r.kind === 'track').map((r) => r.track.id)

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-slate-800 px-4 py-2">
        <input
          type="search"
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by file name…"
          className="w-full rounded-md bg-slate-800 px-3 py-1.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
        />
      </div>

      {!q && (
        <div className="flex h-full items-center justify-center text-sm text-slate-500">
          Type a file name to search your whole library.
        </div>
      )}
      {q && rows.length === 0 && (
        <div className="flex h-full items-center justify-center text-sm text-slate-500">
          No files match "{query}".
        </div>
      )}

      {q && rows.length > 0 && (
        <ul className="divide-y divide-slate-800 overflow-y-auto">
          {rows.map((row) => {
            if (row.kind === 'lyrics-only') {
              const { entry } = row
              return (
                <li key={entry.id} className="flex items-center gap-3 px-4 py-2">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded bg-slate-700 text-lg">
                    📄
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-slate-100">{entry.name}</p>
                    <p className="truncate text-xs text-slate-400">{entry.folderPath.join(' / ')}</p>
                  </div>
                  <button
                    onClick={() => onViewLyrics(entry.id, entry.name, entry.folderPath.join(' / '))}
                    className="shrink-0 rounded-full bg-slate-700 px-2 py-1 text-sm hover:bg-slate-600"
                    title="View lyrics"
                  >
                    📄
                  </button>
                </li>
              )
            }

            const { track } = row
            const isActive = track.id === currentTrackId
            return (
              <li
                key={track.id}
                className={`flex items-center gap-3 px-4 py-2 ${isActive ? 'bg-slate-800' : ''} ${
                  track.availability === 'unavailable' ? 'opacity-40' : ''
                }`}
              >
                <div className="h-10 w-10 shrink-0 overflow-hidden rounded bg-slate-700">
                  {track.tags.albumArtDataUrl ? (
                    <img src={track.tags.albumArtDataUrl} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-xs text-slate-500">♪</div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className={`truncate text-sm ${isActive ? 'text-emerald-400' : 'text-slate-100'}`}>
                    {track.name}
                    {save.isTrackOffline(track.id) && <OfflineBadge />}
                  </p>
                  <p className="truncate text-xs text-slate-400">{track.folderPath.join(' / ')}</p>
                </div>
                <button
                  onClick={() => onPlay(matchedTrackIds, track.id)}
                  className="shrink-0 rounded-full bg-slate-700 px-2 py-1 text-sm hover:bg-slate-600"
                  title="Play"
                >
                  ▶
                </button>
                {track.lyricsFileId && (
                  <button
                    onClick={() =>
                      onViewLyrics(track.lyricsFileId!, track.tags.title ?? track.name, track.tags.artist ?? undefined)
                    }
                    className="shrink-0 rounded-full bg-slate-700 px-2 py-1 text-sm hover:bg-slate-600"
                    title="View lyrics"
                  >
                    📄
                  </button>
                )}
                {track.availability === 'available' && (
                  <>
                    <OfflineToggleButton
                      status={save.isTrackOffline(track.id) ? 'all' : 'none'}
                      onClick={() => save.toggleTrackOffline(track)}
                      disabled={save.busy}
                    />
                    <DownloadToDeviceButton onClick={() => save.downloadTrack(track)} disabled={save.busy} />
                  </>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
