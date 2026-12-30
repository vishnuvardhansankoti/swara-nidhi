import { useCallback, useRef, useState } from 'react'
import {
  getDownloadStrategy,
  pickDestinationFolder,
  runDownload,
  type DownloadItem,
  type DownloadProgressInfo,
  type DownloadResult,
  type DownloadTarget,
} from '../download/localDownload'

/** 'device' = real files on the device (folder picker or browser download); 'app' = offline in the app. */
export type DownloadDestination = 'device' | 'app'

export type DownloadJob =
  | { status: 'running'; label: string; destination: DownloadDestination; destinationName: string | null; progress: DownloadProgressInfo }
  | {
      status: 'done'
      label: string
      destination: DownloadDestination
      destinationName: string | null
      result: DownloadResult
      cancelled: boolean
    }
  | { status: 'error'; label: string; destination: DownloadDestination; message: string }

export interface StartDownloadOptions {
  label: string
  destination: DownloadDestination
  buildItems: () => DownloadItem[]
  /** Runs after the job ends (also when cancelled or failed), e.g. to refresh offline state. */
  onFinished?: () => void
  /** Background jobs (offline-copy updates) don't open the status card unless something fails. */
  quiet?: boolean
}

/** One save job at a time; see src/download/localDownload.ts. */
export function useDownloads() {
  const [job, setJob] = useState<DownloadJob | null>(null)
  const [isRunning, setIsRunning] = useState(false)
  const controllerRef = useRef<AbortController | null>(null)
  const strategy = getDownloadStrategy()

  /**
   * Call directly from a click handler: the folder picker needs the user gesture, so it is
   * opened before anything else is awaited. `buildItems` runs only after a folder was chosen.
   * Resolves false if the job did not start (another job running, picker dismissed, …).
   */
  const startDownload = useCallback(
    async ({ label, destination, buildItems, onFinished, quiet }: StartDownloadOptions): Promise<boolean> => {
      if (controllerRef.current) return false // a job is already running
      let target: DownloadTarget
      try {
        if (destination === 'app') {
          target = { kind: 'app' }
          // Ask the browser not to evict offline copies under storage pressure.
          void navigator.storage?.persist?.().catch(() => false)
        } else if (strategy === 'folder-picker') {
          const handle = await pickDestinationFolder()
          if (!handle) return false // user dismissed the picker
          target = { kind: 'directory', handle }
        } else {
          target = { kind: 'browser' }
        }
      } catch (err) {
        setJob({ status: 'error', label, destination, message: err instanceof Error ? err.message : String(err) })
        return false
      }

      const items = buildItems()
      if (items.length === 0) {
        if (!quiet) setJob({ status: 'error', label, destination, message: 'Nothing to download here.' })
        return false
      }

      const controller = new AbortController()
      controllerRef.current = controller
      setIsRunning(true)
      const destinationName = target.kind === 'directory' ? target.handle.name : null
      try {
        const result = await runDownload({
          items,
          target,
          signal: controller.signal,
          onProgress: (progress) => {
            if (!quiet) setJob({ status: 'running', label, destination, destinationName, progress })
          },
        })
        if (!quiet || result.failed.length > 0) {
          setJob({ status: 'done', label, destination, destinationName, result, cancelled: controller.signal.aborted })
        }
      } catch (err) {
        setJob({ status: 'error', label, destination, message: err instanceof Error ? err.message : String(err) })
      } finally {
        controllerRef.current = null
        setIsRunning(false)
        onFinished?.()
      }
      return true
    },
    [strategy],
  )

  const cancel = useCallback(() => controllerRef.current?.abort(), [])
  const dismiss = useCallback(() => {
    if (!controllerRef.current) setJob(null)
  }, [])

  return { job, strategy, isRunning, startDownload, cancel, dismiss }
}
