import type { ScanState } from '../types'

interface Props {
  scanState: ScanState | null
  email: string | null
  error: string | null
  onRescan: () => void
  offlineTrackCount: number
  offlineBytes: number
  offlineBusy: boolean
  onRemoveAllOffline: () => void
  onSignOut: () => void
  onClose: () => void
}

function scanStatusText(scan: ScanState | null): string {
  if (!scan) return 'Not scanned yet'
  if (scan.status === 'scanning') return 'Scanning…'
  if (scan.status === 'error') return `Error: ${scan.lastError}`
  return scan.lastScannedAtEpochMs
    ? `Last scanned ${new Date(scan.lastScannedAtEpochMs).toLocaleString()}`
    : 'Not scanned yet'
}

/** Settings (PRD.md §10.3/§10.5): library status, Rescan and Sign out — the same for every user. */
export function SettingsPanel({
  scanState,
  email,
  error,
  onRescan,
  offlineTrackCount,
  offlineBytes,
  offlineBusy,
  onRemoveAllOffline,
  onSignOut,
  onClose,
}: Props) {
  const scanning = scanState?.status === 'scanning'
  return (
    <div className="fixed inset-0 z-20 flex items-start justify-center bg-black/60 p-4 pt-16">
      <div className="w-full max-w-lg rounded-2xl bg-slate-900 p-6 shadow-xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Settings</h2>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-200">✕</button>
        </div>

        <div className="mb-4 flex items-center justify-between rounded-lg bg-slate-800/60 px-3 py-2">
          <div>
            <p className="text-sm font-medium">{scanState?.rootFolderName ?? 'Library'}</p>
            <p className="text-xs text-slate-400">{scanStatusText(scanState)}</p>
          </div>
          <button
            onClick={onRescan}
            disabled={scanning}
            className="rounded-md bg-slate-700 px-3 py-1 text-sm hover:bg-slate-600 disabled:opacity-50"
          >
            {scanning ? 'Scanning…' : 'Rescan library'}
          </button>
        </div>

        {error && <p className="mb-4 text-sm text-red-400">{error}</p>}

        <div className="mb-4 flex items-center justify-between rounded-lg bg-slate-800/60 px-3 py-2">
          <div>
            <p className="text-sm font-medium">✈ Saved offline</p>
            <p className="text-xs text-slate-400">
              {offlineTrackCount === 0
                ? 'Nothing yet — use ✈ on a track or folder'
                : `${offlineTrackCount} track${offlineTrackCount === 1 ? '' : 's'} · ${(offlineBytes / (1024 * 1024)).toFixed(0)} MB on this device`}
            </p>
          </div>
          {offlineTrackCount > 0 && (
            <button
              onClick={() => {
                if (window.confirm('Remove every offline copy from this device?')) onRemoveAllOffline()
              }}
              disabled={offlineBusy}
              className="rounded-md bg-slate-700 px-3 py-1 text-sm hover:bg-slate-600 disabled:opacity-50"
            >
              Remove all
            </button>
          )}
        </div>

        <div className="flex items-center justify-between rounded-lg bg-slate-800/60 px-3 py-2">
          <p className="text-sm text-slate-300">
            {email ? (
              <>
                Signed in as <span className="font-medium text-slate-100">{email}</span>
              </>
            ) : (
              'Signed in with Google'
            )}
          </p>
          <button
            onClick={onSignOut}
            className="rounded-md bg-slate-700 px-3 py-1 text-sm text-red-300 hover:bg-slate-600"
          >
            Sign out
          </button>
        </div>
      </div>
    </div>
  )
}
