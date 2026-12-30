import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useAuth } from '../state/useAuth'
import { useLibrary } from '../state/useLibrary'
import { usePlayer } from '../state/usePlayer'
import { buildFolderTree } from '../state/folderTree'
import { SignInScreen } from './SignInScreen'
import { NoAccessScreen } from './NoAccessScreen'
import { checkLibraryAccess, type AccessResult } from '../drive/access'
import { getNoAccessEmail, hasSignedInBefore, markSignedIn, wipeDevice } from '../db/localState'
import { authClient } from '../auth/authClient'
import { SettingsPanel } from './SettingsPanel'
import { LibraryBrowser } from './LibraryBrowser'
import { FoldersBrowser } from './FoldersBrowser'
import { QueuePanel } from './QueuePanel'
import { PlayerBar } from './PlayerBar'
import { LyricsPanel } from './LyricsPanel'
import { SearchPanel } from './SearchPanel'
import { DownloadStatus } from './DownloadStatus'
import { useDownloads } from '../state/useDownloads'
import { useOfflineLibrary } from '../state/useOfflineLibrary'
import { buildFolderDownload, buildTracksDownload } from '../download/localDownload'
import type { SaveActions } from './SaveButtons'
import type { FolderNode } from '../state/folderTree'
import type { IndexedDBLyricsOnlyRecord, IndexedDBTrackRecord } from '../types'

function subscribeOnline(onChange: () => void) {
  window.addEventListener('online', onChange)
  window.addEventListener('offline', onChange)
  return () => {
    window.removeEventListener('online', onChange)
    window.removeEventListener('offline', onChange)
  }
}

function useIsOnline() {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine)
}

interface ViewingLyrics {
  fileId: string
  title: string
  subtitle?: string
}

export default function App() {
  const auth = useAuth()
  const library = useLibrary()
  const tracksById = useMemo(() => new Map(library.tracks.map((t) => [t.id, t])), [library.tracks])
  const lyricsOnlyById = useMemo(
    () => new Map(library.lyricsOnly.map((l) => [l.id, l])),
    [library.lyricsOnly],
  )
  const folderTree = useMemo(
    () => buildFolderTree(library.tracks, library.lyricsOnly),
    [library.tracks, library.lyricsOnly],
  )
  const player = usePlayer(tracksById)
  const downloads = useDownloads()
  const offline = useOfflineLibrary()
  const isOnline = useIsOnline()

  // PRD.md §12: "Download to device" (real files) and "Keep offline" (inside the app).
  const tracksOfflineStatus = (tracks: IndexedDBTrackRecord[]): 'none' | 'some' | 'all' => {
    const available = tracks.filter((t) => t.availability === 'available')
    const saved = available.filter((t) => offline.audio.has(t.id)).length
    if (available.length === 0 || saved === 0) return 'none'
    return saved === available.length ? 'all' : 'some'
  }
  const folderOfflineStatus = (node: FolderNode) =>
    tracksOfflineStatus(node.allTrackIds.map((id) => tracksById.get(id)).filter((t) => t != null))
  const refreshOffline = () => void offline.refresh()
  const save: SaveActions = {
    busy: downloads.isRunning,
    isTrackOffline: offline.isTrackOffline,
    folderOfflineStatus,
    tracksOfflineStatus,
    downloadTracks: (label, tracks) =>
      void downloads.startDownload({ label, destination: 'device', buildItems: () => buildTracksDownload(tracks) }),
    toggleTracksOffline: (label, tracks) => {
      const items = buildTracksDownload(tracks)
      if (tracksOfflineStatus(tracks) === 'all') {
        if (window.confirm(`Remove the offline copies of ${label.toLowerCase()} from this device?`)) {
          void offline.remove(items)
        }
        return
      }
      void downloads.startDownload({ label, destination: 'app', buildItems: () => items, onFinished: refreshOffline })
    },
    downloadTrack: (track) =>
      void downloads.startDownload({
        label: track.tags.title ?? track.name,
        destination: 'device',
        buildItems: () => buildTracksDownload([track]),
      }),
    downloadFolder: (node, depth) =>
      void downloads.startDownload({
        label: node.name,
        destination: 'device',
        buildItems: () => buildFolderDownload(node, depth, tracksById, lyricsOnlyById),
      }),
    toggleTrackOffline: (track) => {
      const items = buildTracksDownload([track])
      if (offline.isTrackOffline(track.id)) {
        void offline.remove(items)
        return
      }
      void downloads.startDownload({
        label: track.tags.title ?? track.name,
        destination: 'app',
        buildItems: () => items,
        onFinished: refreshOffline,
      })
    },
    toggleFolderOffline: (node, depth) => {
      const items = buildFolderDownload(node, depth, tracksById, lyricsOnlyById)
      if (folderOfflineStatus(node) === 'all') {
        if (window.confirm(`Remove the offline copy of “${node.name}” from this device?`)) void offline.remove(items)
        return
      }
      void downloads.startDownload({
        label: node.name,
        destination: 'app',
        buildItems: () => items,
        onFinished: refreshOffline,
      })
    },
  }

  // After each rescan in this session: drop offline copies of files gone from Drive, and
  // quietly re-save tracks whose Drive file changed (PRD.md §12). The value loaded at
  // startup is skipped — it reflects no new information about Drive.
  const lastScanAt = library.scanState?.status === 'idle' ? library.scanState.lastScannedAtEpochMs : null
  const initialScanAt = useRef<number | null | undefined>(undefined)
  useEffect(() => {
    if (initialScanAt.current === undefined) {
      initialScanAt.current = lastScanAt
      return
    }
    if (lastScanAt == null || lastScanAt === initialScanAt.current) return
    void offline.reconcile(library.tracks, library.lyricsOnly).then((changed) => {
      if (changed.length === 0) return
      void downloads.startDownload({
        label: 'Updating offline copies',
        destination: 'app',
        quiet: true,
        buildItems: () => buildTracksDownload(changed),
        onFinished: refreshOffline,
      })
    })
    // Keyed on the scan timestamp only: tracks/lyrics are read as of that scan.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastScanAt])
  const [showSettings, setShowSettings] = useState(false)
  const [tab, setTab] = useState<'library' | 'folders' | 'search' | 'queue'>('library')
  // Viewing lyrics directly (from a lyrics-only entry, or from Search) never touches
  // playback (PRD.md §9.5/§9.6) — it's independent state from the now-playing drawer below.
  const [viewingLyrics, setViewingLyrics] = useState<ViewingLyrics | null>(null)
  // Read once per page load; both are cleared/rewritten by wipeDevice()/markSignedIn() + reload.
  const [signedInBefore] = useState(hasSignedInBefore)
  const [noAccessEmail] = useState(getNoAccessEmail)
  const [email, setEmail] = useState<string | null>(null)
  const [accessOk, setAccessOk] = useState(false)
  const sessionCheckStarted = useRef(false)

  // PRD.md §10.4: 404 / 403 on the root folder → wipe this device and show the no-access
  // screen (which survives the reload via its marker). Reloading also stops playback and
  // resets every in-memory view of the old library.
  const handleAccess = async (access: AccessResult | null) => {
    if (!access) {
      // Inconclusive (network etc.) — never wipe; re-check on the next token.
      sessionCheckStarted.current = false
      return
    }
    if (access.status === 'denied') {
      authClient.signOut()
      await wipeDevice({ noAccessEmail: access.email })
      window.location.reload()
      return
    }
    setEmail(access.email)
    setAccessOk(true)
    markSignedIn()
  }

  // Once per session, as soon as a token exists (GIS needs a user gesture, so this follows
  // the first Sign in / Reconnect / Play tap): access check, plus auto-rescan if the last
  // scan is older than 12h (PRD.md §10.3). rescan() runs the access check itself.
  useEffect(() => {
    if (auth.status !== 'signed-in' || sessionCheckStarted.current) return
    sessionCheckStarted.current = true
    void (async () => {
      if (!signedInBefore || noAccessEmail !== null || library.isStale()) {
        await handleAccess(await library.rescan())
      } else {
        await handleAccess(await checkLibraryAccess().catch(() => null))
      }
    })()
    // Intentionally keyed on auth.status only: runs once per session when a token first exists.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.status])

  const signOut = async () => {
    authClient.signOut()
    await wipeDevice()
    window.location.reload()
  }

  const manualRescan = async () => {
    await handleAccess(await library.rescan())
  }

  const openLyricsOnlyEntry = (entry: IndexedDBLyricsOnlyRecord) =>
    setViewingLyrics({ fileId: entry.id, title: entry.name, subtitle: entry.folderPath.join(' / ') })

  // No token request is ever auto-triggered on mount: confirmed empirically that GIS's
  // requestAccessToken() always opens a popup internally — even with prompt:'' (silent) —
  // so it is popup-blocked without a direct user gesture regardless of prompt value. An
  // unattended attempt here can never succeed; it would only flash a spurious error. The
  // only entry points are the explicit "Connect"/"Reconnect" clicks below, which now use
  // `reconnect()` (silent-first, falls back to the consent screen only if that fails) so a
  // returning user with a still-valid Google session skips the account-chooser/consent UI
  // entirely — that forced full consent on every click was the actual "asking too often" bug.

  // PRD.md §10.5: sign-in page on first visit / after sign-out only; returning users see
  // their cached library immediately. The no-access screen persists until a different
  // account passes the access check. Neither gate lifts until that check has succeeded.
  const signInError = auth.lastError?.message ?? library.error
  if (noAccessEmail !== null && !accessOk) {
    return (
      <NoAccessScreen
        email={noAccessEmail || null}
        onSwitchAccount={() => void auth.selectAccount().catch(() => {})}
        isAuthenticating={auth.status === 'authenticating' || (auth.status === 'signed-in' && !library.error)}
        errorMessage={signInError}
      />
    )
  }
  if (!signedInBefore && !accessOk) {
    return (
      <SignInScreen
        onSignIn={() => void auth.selectAccount().catch(() => {})}
        isAuthenticating={auth.status === 'authenticating' || (auth.status === 'signed-in' && !library.error)}
        errorMessage={signInError}
      />
    )
  }

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <h1 className="text-lg font-semibold tracking-tight">swaranidhi</h1>
        <div className="flex items-center gap-3">
          {auth.status !== 'signed-in' && (
            <button
              onClick={() => void auth.reconnect()}
              disabled={auth.status === 'authenticating'}
              className="rounded-full bg-emerald-500 px-3 py-1 text-sm font-medium text-slate-950 disabled:opacity-50"
            >
              {auth.status === 'authenticating' ? 'Connecting…' : 'Reconnect Google Drive'}
            </button>
          )}
          <div className="flex rounded-lg bg-slate-800 p-0.5 text-sm">
            <button
              onClick={() => setTab('library')}
              className={`rounded-md px-3 py-1 ${tab === 'library' ? 'bg-slate-700' : ''}`}
            >
              Library
            </button>
            <button
              onClick={() => setTab('folders')}
              className={`rounded-md px-3 py-1 ${tab === 'folders' ? 'bg-slate-700' : ''}`}
            >
              Folders
            </button>
            <button
              onClick={() => setTab('search')}
              className={`rounded-md px-3 py-1 ${tab === 'search' ? 'bg-slate-700' : ''}`}
            >
              Search
            </button>
            <button
              onClick={() => setTab('queue')}
              className={`rounded-md px-3 py-1 ${tab === 'queue' ? 'bg-slate-700' : ''}`}
            >
              Queue
            </button>
          </div>
          <button onClick={() => setShowSettings(true)} className="text-sm text-slate-400 hover:text-slate-200">
            Settings
          </button>
        </div>
      </header>

      {!isOnline && (
        <p className="border-b border-slate-800 bg-slate-900 px-4 py-1.5 text-xs text-amber-300">
          No internet connection — tracks saved offline (✈) still play.
        </p>
      )}

      <main className="min-h-0 flex-1 overflow-y-auto">
        {tab === 'library' && (
          <LibraryBrowser
            tracks={library.tracks}
            lyricsOnly={library.lyricsOnly}
            currentTrackId={player.session.currentTrackId}
            onPlay={player.playFromLibrary}
            onShuffleAll={player.playShuffled}
            onOpenLyricsOnly={openLyricsOnlyEntry}
            save={save}
            offlineLyricsIds={offline.lyricsIds}
            defaultOfflineOnly={!isOnline}
          />
        )}
        {tab === 'folders' && (
          <FoldersBrowser
            tree={folderTree}
            tracksById={tracksById}
            lyricsOnlyById={lyricsOnlyById}
            currentTrackId={player.session.currentTrackId}
            onPlay={player.playFromLibrary}
            onShuffleFolder={player.playShuffled}
            onOpenLyricsOnly={openLyricsOnlyEntry}
            save={save}
          />
        )}
        {tab === 'search' && (
          <SearchPanel
            tracks={library.tracks}
            lyricsOnly={library.lyricsOnly}
            currentTrackId={player.session.currentTrackId}
            onPlay={player.playFromLibrary}
            onViewLyrics={(fileId, title, subtitle) => setViewingLyrics({ fileId, title, subtitle })}
            save={save}
          />
        )}
        {tab === 'queue' && (
          <QueuePanel
            session={player.session}
            effectiveOrder={player.effectiveOrder}
            tracksById={tracksById}
            onReorder={player.reorderQueue}
            onRemove={player.removeFromQueue}
            save={save}
          />
        )}
      </main>

      {player.currentTrack?.lyricsFileId && player.session.lyricsPanelVisible && (
        <LyricsPanel
          key={player.currentTrack.lyricsFileId}
          variant="drawer"
          fileId={player.currentTrack.lyricsFileId}
          title={player.currentTrack.tags.title ?? player.currentTrack.name}
          subtitle={player.currentTrack.tags.artist ?? undefined}
          onClose={player.toggleLyricsPanel}
        />
      )}

      <PlayerBar
        session={player.session}
        currentTrack={player.currentTrack}
        isPlaying={player.isPlaying}
        isLoading={player.isLoading}
        downloadProgress={player.downloadProgress}
        onTogglePlayPause={player.togglePlayPause}
        onNext={player.skipNext}
        onPrevious={player.skipPrevious}
        onSeek={player.seekTo}
        onVolume={player.setVolume}
        onToggleShuffle={player.toggleShuffle}
        onSetRepeat={player.setRepeatMode}
        lyricsAvailable={player.currentTrack?.lyricsFileId != null}
        lyricsPanelVisible={player.session.lyricsPanelVisible}
        onToggleLyrics={player.toggleLyricsPanel}
      />

      {viewingLyrics && (
        <LyricsPanel
          key={viewingLyrics.fileId}
          variant="modal"
          fileId={viewingLyrics.fileId}
          title={viewingLyrics.title}
          subtitle={viewingLyrics.subtitle}
          onClose={() => setViewingLyrics(null)}
        />
      )}

      {downloads.job && (
        <DownloadStatus
          job={downloads.job}
          strategy={downloads.strategy}
          onCancel={downloads.cancel}
          onDismiss={downloads.dismiss}
        />
      )}

      {showSettings && (
        <SettingsPanel
          scanState={library.scanState}
          email={email}
          error={library.error}
          onRescan={() => void manualRescan()}
          offlineTrackCount={offline.audio.size}
          offlineBytes={offline.totalBytes}
          offlineBusy={downloads.isRunning}
          onRemoveAllOffline={() => void offline.removeAll()}
          onSignOut={() => void signOut()}
          onClose={() => setShowSettings(false)}
        />
      )}
    </div>
  )
}
