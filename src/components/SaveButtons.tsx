import type { FolderNode } from '../state/folderTree'
import type { IndexedDBTrackRecord } from '../types'

/** Everything a library view needs to offer "Download to device" and "Keep offline in app". */
export interface SaveActions {
  /** True while a save job runs (only one at a time). */
  busy: boolean
  isTrackOffline: (trackId: string) => boolean
  downloadTrack: (track: IndexedDBTrackRecord) => void
  toggleTrackOffline: (track: IndexedDBTrackRecord) => void
  /** `depth` = index of the folder within each track's folderPath. */
  downloadFolder: (node: FolderNode, depth: number) => void
  toggleFolderOffline: (node: FolderNode, depth: number) => void
  folderOfflineStatus: (node: FolderNode) => 'none' | 'some' | 'all'
  /** Any list of tracks, e.g. the play queue (files land flat, no subfolders). */
  downloadTracks: (label: string, tracks: IndexedDBTrackRecord[]) => void
  toggleTracksOffline: (label: string, tracks: IndexedDBTrackRecord[]) => void
  tracksOfflineStatus: (tracks: IndexedDBTrackRecord[]) => 'none' | 'some' | 'all'
}

// Shown on hover with a mouse, always shown on touch screens.
export const ROW_ACTIONS =
  'flex shrink-0 items-center gap-2 opacity-0 transition-opacity group-hover:opacity-100 [@media(hover:none)]:opacity-100'

const BUTTON = 'rounded-full px-2 py-1 text-sm disabled:opacity-50'
const IDLE = 'bg-slate-700 hover:bg-slate-600'
const ACTIVE = 'bg-emerald-600 text-slate-950 hover:bg-emerald-500'

function stop(fn: () => void) {
  return (e: React.MouseEvent) => {
    e.stopPropagation()
    fn()
  }
}

export function DownloadToDeviceButton({ onClick, disabled }: { onClick: () => void; disabled: boolean }) {
  return (
    <button
      onClick={stop(onClick)}
      disabled={disabled}
      title="Download to device (choose a folder)"
      aria-label="Download to device"
      className={`${BUTTON} ${IDLE}`}
    >
      ⬇
    </button>
  )
}

export function OfflineToggleButton({
  status,
  onClick,
  disabled,
}: {
  status: 'none' | 'some' | 'all'
  onClick: () => void
  disabled: boolean
}) {
  const title =
    status === 'all'
      ? 'Saved offline in the app — click to remove'
      : status === 'some'
        ? 'Partly saved offline — click to save the rest'
        : 'Keep offline in the app (plays without internet)'
  return (
    <button
      onClick={stop(onClick)}
      disabled={disabled}
      title={title}
      aria-label={title}
      aria-pressed={status === 'all'}
      className={`${BUTTON} ${status === 'all' ? ACTIVE : status === 'some' ? 'bg-emerald-900 hover:bg-emerald-800' : IDLE}`}
    >
      ✈
    </button>
  )
}

/** Small marker next to a track title when it has an offline copy. */
export function OfflineBadge() {
  return (
    <span title="Saved offline" className="ml-1 text-xs text-emerald-400">
      ✈
    </span>
  )
}

export function TrackSaveButtons({ track, save }: { track: IndexedDBTrackRecord; save: SaveActions }) {
  if (track.availability !== 'available') return null
  return (
    <div className={ROW_ACTIONS}>
      <OfflineToggleButton
        status={save.isTrackOffline(track.id) ? 'all' : 'none'}
        onClick={() => save.toggleTrackOffline(track)}
        disabled={save.busy}
      />
      <DownloadToDeviceButton onClick={() => save.downloadTrack(track)} disabled={save.busy} />
    </div>
  )
}
