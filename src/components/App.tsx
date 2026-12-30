import { useEffect, useMemo, useRef, useState } from 'react'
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
import type { IndexedDBLyricsOnlyRecord } from '../types'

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

      <main className="min-h-0 flex-1 overflow-y-auto">
        {tab === 'library' && (
          <LibraryBrowser
            tracks={library.tracks}
            lyricsOnly={library.lyricsOnly}
            currentTrackId={player.session.currentTrackId}
            onPlay={player.playFromLibrary}
            onShuffleAll={player.playShuffled}
            onOpenLyricsOnly={openLyricsOnlyEntry}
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
          />
        )}
        {tab === 'search' && (
          <SearchPanel
            tracks={library.tracks}
            lyricsOnly={library.lyricsOnly}
            currentTrackId={player.session.currentTrackId}
            onPlay={player.playFromLibrary}
            onViewLyrics={(fileId, title, subtitle) => setViewingLyrics({ fileId, title, subtitle })}
          />
        )}
        {tab === 'queue' && (
          <QueuePanel
            session={player.session}
            effectiveOrder={player.effectiveOrder}
            tracksById={tracksById}
            onReorder={player.reorderQueue}
            onRemove={player.removeFromQueue}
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

      {showSettings && (
        <SettingsPanel
          scanState={library.scanState}
          email={email}
          error={library.error}
          onRescan={() => void manualRescan()}
          onSignOut={() => void signOut()}
          onClose={() => setShowSettings(false)}
        />
      )}
    </div>
  )
}
