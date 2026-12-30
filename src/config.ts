// Build-time configuration (PRD.md §10.2).

/** The single library root every signed-in user sees. Set VITE_ROOT_FOLDER_ID in .env. */
export const ROOT_FOLDER_ID: string = import.meta.env.VITE_ROOT_FOLDER_ID ?? ''

/** Auto-rescan runs at most once per session, and only if the last scan is older than this (PRD.md §10.3). */
export const AUTO_RESCAN_INTERVAL_MS = 12 * 60 * 60 * 1000
