import { useEffect, useState } from 'react'
import { fetchLyricsText } from '../drive/lyricsFetch'

interface Props {
  fileId: string
  title: string
  subtitle?: string
  onClose: () => void
  variant: 'drawer' | 'modal'
}

/** Renders a lyrics companion file's plain text content. Timestamps in .lrc files are not
 * parsed/sync-scrolled — both .txt and .lrc render identically in v1.1 (PRD.md §9.6/§9.7). */
export function LyricsPanel({ fileId, title, subtitle, onClose, variant }: Props) {
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    fetchLyricsText(fileId)
      .then((t) => {
        if (!cancelled) setText(t)
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      cancelled = true
    }
  }, [fileId])

  const content = (
    <>
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-slate-100">{title}</p>
          {subtitle && <p className="truncate text-xs text-slate-400">{subtitle}</p>}
        </div>
        <button onClick={onClose} className="shrink-0 px-2 text-lg text-slate-400 hover:text-slate-200" title="Close">
          ✕
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {error && <p className="text-sm text-rose-400">Couldn't load lyrics: {error}</p>}
        {!error && text === null && <p className="text-sm text-slate-500">Loading lyrics…</p>}
        {!error && text !== null && (
          <pre className="whitespace-pre-wrap font-sans text-sm text-slate-200">{text}</pre>
        )}
      </div>
    </>
  )

  if (variant === 'modal') {
    return (
      <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
        <div
          className="flex max-h-[80vh] w-full max-w-lg flex-col rounded-lg bg-slate-900 shadow-xl"
          onClick={(e) => e.stopPropagation()}
        >
          {content}
        </div>
      </div>
    )
  }

  return <div className="flex h-56 flex-col border-t border-slate-800 bg-slate-900">{content}</div>
}
