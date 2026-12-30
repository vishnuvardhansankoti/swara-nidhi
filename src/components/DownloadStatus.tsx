import type { DownloadJob } from '../state/useDownloads'
import type { DownloadStrategy } from '../download/localDownload'

interface Props {
  job: DownloadJob
  strategy: DownloadStrategy
  onCancel: () => void
  onDismiss: () => void
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** Floating card showing progress / outcome of the current "save to device" job. */
export function DownloadStatus({ job, strategy, onCancel, onDismiss }: Props) {
  const where =
    job.destination === 'app'
      ? 'for offline listening in the app'
      : job.status !== 'error' && job.destinationName
        ? `to “${job.destinationName}”`
        : strategy === 'browser-download'
          ? 'to your browser’s downloads'
          : ''

  return (
    <div className="fixed right-4 bottom-28 z-30 w-80 max-w-[calc(100vw-2rem)] rounded-xl bg-slate-800 p-4 text-sm shadow-xl ring-1 ring-slate-700">
      <div className="mb-1 flex items-start justify-between gap-2">
        <p className="min-w-0 truncate font-medium">
          {job.destination === 'app' ? '✈' : '⬇'} {job.label}
        </p>
        {job.status === 'running' ? (
          <button onClick={onCancel} className="shrink-0 text-xs text-slate-400 hover:text-slate-200">
            Cancel
          </button>
        ) : (
          <button onClick={onDismiss} className="shrink-0 text-slate-400 hover:text-slate-200">
            ✕
          </button>
        )}
      </div>

      {job.status === 'running' && <RunningBody job={job} where={where} />}

      {job.status === 'done' && (
        <div className="text-xs text-slate-300">
          <p>
            {job.cancelled ? 'Cancelled. ' : ''}
            Saved {job.result.savedFiles} file{job.result.savedFiles === 1 ? '' : 's'} {where}
            {job.result.skippedFiles > 0 && ` (${job.result.skippedFiles} already there)`}.
          </p>
          {job.result.failed.length > 0 && (
            <details className="mt-1 text-red-300">
              <summary className="cursor-pointer">{job.result.failed.length} failed</summary>
              <ul className="mt-1 max-h-32 overflow-y-auto">
                {job.result.failed.map((f) => (
                  <li key={f.fileName} className="truncate" title={f.message}>
                    {f.fileName}: {f.message}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {!job.cancelled && job.result.savedFiles + job.result.skippedFiles > 0 && (
            <p className="mt-1 text-slate-400">
              {job.destination === 'app'
                ? 'They play here even with no internet connection.'
                : 'Play them any time, offline, with your device’s music player.'}
            </p>
          )}
        </div>
      )}

      {job.status === 'error' && <p className="text-xs text-red-300">{job.message}</p>}
    </div>
  )
}

function RunningBody({ job, where }: { job: Extract<DownloadJob, { status: 'running' }>; where: string }) {
  const p = job.progress
  const filePct = p.currentFileTotalBytes ? Math.min(100, (p.currentFileLoadedBytes / p.currentFileTotalBytes) * 100) : 0
  const overallPct = p.totalFiles ? ((p.completedFiles + filePct / 100) / p.totalFiles) * 100 : 0
  return (
    <div className="text-xs text-slate-300">
      <p className="mb-2">
        File {Math.min(p.completedFiles + 1, p.totalFiles)} of {p.totalFiles} {where}
      </p>
      <div className="mb-2 h-1.5 overflow-hidden rounded-full bg-slate-700">
        <div className="h-full bg-emerald-500 transition-[width]" style={{ width: `${overallPct}%` }} />
      </div>
      {p.currentFileName && (
        <p className="truncate text-slate-400">
          {p.currentFileName}
          {p.currentFileTotalBytes
            ? ` — ${formatMb(p.currentFileLoadedBytes)} / ${formatMb(p.currentFileTotalBytes)}`
            : ''}
        </p>
      )}
    </div>
  )
}
