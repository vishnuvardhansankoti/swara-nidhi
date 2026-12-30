# swaranidhi — Product Requirements Document

**Status:** v1 — implementation-ready
**Owner:** shankotai@gmail.com
**Date:** 2026-10-04
**Addenda:** v1.1 — Lyrics companion files (see §9), added 2026-12-27. v1.2 — Family sharing: single configured library, sign-in gate, access check (see §10), added 2026-12-29. Video playback (new-reqts.md #3) remains explicitly deferred.

> **v1.2 supersedes** the per-device, paste-a-folder library model described in §0, §1, §2.3, §4.1, §4.5 and §7.1. Where those sections conflict with §10, §10 wins; superseded rows are marked inline.

---

## 0. Resolved Design Decisions (reference table)

| Axis | Decision | Rationale (short) |
|---|---|---|
| Audience | Owner + a few family members, each manually added as an OAuth test user **and** given Viewer access to the library folder (v1.2) | Avoids Google app-verification entirely |
| Drive scope | `https://www.googleapis.com/auth/drive.readonly` | Enables automatic recursive discovery; risk acceptable for trusted-few, single-token-per-browser model |
| Discovery | One owner-configured root folder (v1.2: `VITE_ROOT_FOLDER_ID`), recursive BFS scan | Folder hierarchy becomes free album/artist structure; avoids indexing unrelated audio (voice memos, etc.) |
| Root folder selection | ~~Manual paste of Drive folder URL/ID~~ **v1.2: fixed in build config** (`VITE_ROOT_FOLDER_ID`); no in-app folder management | One library for every user; guests need zero setup (§10.2) |
| Metadata | Range-fetch + client-side ID3v2 parse (title/artist/album/embedded art) | Needed for a real library browser and for MediaSession lock-screen artwork on mobile |
| Streaming (v1) | Whole-file `fetch` → `Blob` → `URL.createObjectURL`; no MSE | Actual library tops out at ~50–100MB (MP3/AAC); MSE complexity not justified |
| Large-file threshold | 30MB (`LARGE_FILE_THRESHOLD_BYTES`) | Matches point at which prefetch-induced double-blob memory becomes a concern |
| Prefetch | Gapless prefetch of next track, skipped when current or next exceeds threshold | Gapless UX for common case; bounds worst-case peak memory |
| Offline audio caching | Deferred (v2); metadata-only caching in v1 | Core use case is online streaming; full LRU blob cache deferred behind a stable interface (`CacheProvider`) |
| Platforms | Desktop + mobile (iOS/Android), MediaSession required | Stated use case: desk + commute listening |
| Settings sync | Per-device (`localStorage`), no `drive.appdata` | v1.2: nothing left to sync — the library folder comes from build config |
| Playback session | Persisted across reloads (queue, position, volume, shuffle, repeat) | Mobile tabs get reclaimed; instant resume from `localStorage` matters |
| Token storage | In-memory only, never persisted | Matches "zero-leakage" security posture; silent renewal cost is sub-second |
| Stack | React + Vite | Mature PWA tooling (`vite-plugin-pwa`), component model fits queue/player UI complexity |
| Lyrics companion files (v1.1) | Paired to an audio file by same-folder, same-base-filename convention (`.txt`/`.lrc`); no in-app upload, no new Drive scope | Keeps the "Drive is the backend" model intact; avoids broadening OAuth scope for what is fundamentally a text-display feature |
| Lyrics-only entries (v1.1) | A `.txt`/`.lrc` with no matching audio becomes its own standalone row in the library (tap → lyrics reader, no transport controls) | Explicit requirement: lyrics must be viewable even without a paired audio file |
| Lyrics file format precedence (v1.1) | Both `.txt` and `.lrc` supported; if both exist for the same base name, `.txt` wins | `.lrc` kept for future-proofing (timestamp sync), but v1.1 doesn't parse timestamps, so `.txt` is the more predictable default |
| Lyrics rendering (v1.1) | Plain static text for both `.txt` and `.lrc`; `.lrc` timestamps stripped/ignored, no sync-scroll/highlight | Sync-highlighting is a materially bigger feature than "display lyrics with a hide option"; deferred, not implied by the requirement |
| Lyrics panel visibility (v1.1) | Sticky per session — persists across track changes, toggled from `PlayerBar`, not reset per-track | Matches reading lyrics across a whole album/session rather than re-opening the panel on every track |
| Roles (v1.2) | None — every signed-in user is equal | The app is read-only for everyone (`drive.readonly`); Drive's own sharing is the only access control (§10.1) |
| Access check (v1.2) | `files.get` on the root folder after each sign-in and before each rescan; 403/404 → wipe device cache + "no access" screen | A plain `files.list` on an unshared folder returns an empty list, not an error, so it can't be trusted to detect revocation (§10.4) |
| Rescan (v1.2) | Automatic once per session after the first token, if last scan > 12h ago; plus a manual Rescan button for everyone | The index is per-device; each device must rescan to see new subfolders (§10.3) |
| Sign-in gate (v1.2) | Sign-in page on first visit and after sign-out only; Sign out wipes the device's cached library | Fast reopen on phones; clean hand-off on shared devices (§10.5) |
| Video playback (v1.1 / deferred) | Scanner stays completely blind to `video/*`; no placeholder rows | Explicit future-phase item (new-reqts.md #3); avoids placeholder UI states that would be redone once real playback lands |

---

## 1. Executive Summary & Core Objectives

**Vision.** swaranidhi turns one or more folders in a user's private Google Drive into a personal, cross-device streaming music player — installable as a PWA, with no server component anywhere in the request path. The user's Drive *is* the backend: there is no media server, no user database, no analytics pipeline, and no third-party storage of any kind. All state that must persist (library index, playback queue, settings) lives in the user's own browser (`localStorage` / `IndexedDB`); all state that must stay secret (the OAuth access token) lives only in JS memory and never touches disk.

**Primary use cases:**
1. **Desk listening** — desktop browser, stable network, long sessions (multi-hour), queue built from one or more full albums.
2. **On-the-go listening** — mobile browser (iOS Safari / Android Chrome), intermittent network, lock-screen/notification playback controls, app backgrounded for most of the session.
3. **Library curation** — the owner adds subfolders/files inside the configured root folder directly in Drive; every user's device picks them up on its next (automatic or manual) rescan, with correct metadata and artwork. *(v1.2 — §10.3; previously: user pastes new root folders in-app.)*
4. **Family listening (v1.2)** — a family member the owner has shared the folder with signs in with their own Google account and browses/plays the same library, read-only (§10).

**Strict non-goals (v1):**
- No server-side audio transcoding, proxying, or any compute in the request path — Firebase Hosting serves only static assets (HTML/JS/CSS/manifest/service worker); no Cloud Functions, no Cloud Run.
- No relational or document database of any kind; no user accounts beyond individually Google-OAuth-granted access; no analytics/telemetry backend.
- No public or anonymous access. The OAuth consent screen remains in **Testing** publishing status with a manually curated list of test users (≤100). This is a product decision, not just a configuration default — it is what allows `drive.readonly` (a restricted scope) to be used without triggering Google's verification/CASA process.
- No MediaSource Extensions / chunked-Range streaming engine in v1. The library's largest files (~50–100MB MP3/AAC) are handled by the simple blob-fetch path; true lossless/FLAC support is explicitly deferred (see §5.5).
- No offline audio caching in v1 — only library *metadata* (not audio bytes) is cached locally for fast reload.
- No Google Picker integration and (v1.2) no in-app root folder selection at all — the root folder ID is fixed in build config.
- No cross-device settings sync — (v1.2) there is no per-user library configuration left to sync.
- (v1.2) No roles, no allowlist beyond the OAuth test-user list, no first-party user records — access is exactly "is this Google account a test user **and** can it read the root folder".

---

## 2. Architecture & System Flow

### 2.1 System components

```
┌─────────────────┐    ┌──────────────────────┐    ┌────────────────────┐    ┌─────────────────────┐
│ Firebase Hosting │    │   Browser Client     │    │ Google Identity     │    │  Google Drive API    │
│ (static only)    │    │   (swaranidhi SPA)   │    │ Services (GIS)      │    │  v3 (REST)           │
└────────┬─────────┘    └──────────┬───────────┘    └──────────┬──────────┘    └──────────┬───────────┘
         │                         │                            │                           │
         │  GET / (index.html,     │                            │                           │
         │  JS/CSS bundle,         │                            │                           │
         │  manifest, sw.js)       │                            │                           │
         │────────────────────────>│                            │                           │
         │                         │                            │                           │
         │                         │  load gsi/client script    │                           │
         │                         │───────────────────────────>│                           │
         │                         │                            │                           │
         │                         │  initTokenClient(...)      │                           │
         │                         │───────────────────────────>│                           │
         │                         │                            │                           │
         │                         │  requestAccessToken        │                           │
         │                         │  ({prompt:'consent'})      │                           │
         │                         │  [first run only]          │                           │
         │                         │───────────────────────────>│                           │
         │                         │                            │  user consent popup       │
         │                         │                            │  (one-time, out of band)  │
         │                         │  access_token (TTL 3600s)  │                           │
         │                         │<───────────────────────────│                           │
         │                         │  [held in-memory only]     │                           │
         │                         │                            │                           │
         │                         │  restore PlaybackSession   │                           │
         │                         │  + library index from      │                           │
         │                         │  localStorage/IndexedDB    │                           │
         │                         │  (instant, no network)     │                           │
         │                         │                            │                           │
         │                         │  files.list (recursive BFS scan of root folder(s))      │
         │                         │─────────────────────────────────────────────────────────>│
         │                         │  {nextPageToken, files[]}                               │
         │                         │<─────────────────────────────────────────────────────────│
         │                         │                            │                           │
         │                         │  files.get?alt=media        │                           │
         │                         │  Range: bytes=0-1048575     │                           │
         │                         │  (per-track ID3 tag fetch) │                           │
         │                         │─────────────────────────────────────────────────────────>│
         │                         │  206 Partial Content         │                           │
         │                         │<─────────────────────────────────────────────────────────│
         │                         │  parse ID3v2 → Track.tags   │                           │
         │                         │  persist to IndexedDB       │                           │
         │                         │                            │                           │
         │                         │  [user presses Play]       │                           │
         │                         │  files.get?alt=media         │                           │
         │                         │  (full track fetch)         │                           │
         │                         │─────────────────────────────────────────────────────────>│
         │                         │  200 OK, streamed bytes      │                           │
         │                         │<─────────────────────────────────────────────────────────│
         │                         │  Blob → createObjectURL     │                           │
         │                         │  → <audio>.src = blob:...   │                           │
         │                         │  → playback starts          │                           │
         │                         │                            │                           │
         │                         │  [token nears/past 3600s TTL on NEXT Drive call]          │
         │                         │  requestAccessToken({prompt:''})                         │
         │                         │───────────────────────────>│                           │
         │                         │  new access_token (silent, no UI) [in-memory swap]       │
         │                         │<───────────────────────────│                           │
         │                         │  retry original 401'd request transparently              │
         │                         │─────────────────────────────────────────────────────────>│
         │                         │                            │                           │
         │                         │  [track ends / user skips → revoke old blob URL,        │
         │                         │   advance queue, repeat full-track-fetch step]           │
```

### 2.2 Key architectural insight: playback is immune to token expiry

Once a track's bytes are fetched into a `Blob` and assigned via `URL.createObjectURL`, the `<audio>` element plays entirely from local memory — **no further network or Drive API calls occur for a track that has already finished downloading**, including seeking within it. This means the 60-minute OAuth token TTL can *only* ever surface as a 401 on:
1. A library-scan `files.list` call (paginating through folders), or
2. A `files.get?alt=media` call for the *next* track (prefetch or on-demand).

It can never interrupt audio that is already playing. The 401 interceptor (§3.3) therefore only needs to guard Drive API calls, not the `<audio>` element itself — this materially simplifies the "critical bottleneck" framing of token renewal vs. active playback.

### 2.3 End-to-end data lifecycle

1. **Boot** — Firebase Hosting serves the static SPA bundle (cached by the service worker after first load). App reads `localStorage` (`PlaybackSession`, sign-in marker — v1.2) and `IndexedDB` (track/folder metadata index) synchronously-ish on startup — the UI renders the full library and the last queue/position **before** any network call completes.
2. **Authentication** — GIS `initTokenClient` is initialized with the OAuth client ID and `drive.readonly` scope. First-ever use triggers `prompt: 'consent'` (one-time Google popup). Subsequent app loads attempt `prompt: ''` (silent) the first time a Drive API call is actually needed (not eagerly on boot, since the user may just be browsing a cached library view).
3. **Discovery** — (v1.2: preceded by the root-folder access check, §10.4.) For the configured root folder, a BFS walk of the folder tree runs via paginated `files.list` calls, collecting both subfolders (to continue the walk) and audio files (to index). Results merge into the IndexedDB track/folder store, diffed against the previous scan by `modifiedTime` and file ID presence.
4. **Metadata extraction** — For every newly discovered (or changed) audio file, a single `Range: bytes=0-1048575` request pulls the leading 1MB, which is parsed client-side for ID3v2 tags and embedded album art. Extraction never blocks discovery of subsequent files — it runs as a background queue.
5. **Playback** — On Play, the engine resolves the current track to a full `files.get?alt=media` fetch (or reuses a prefetched `Blob` if one exists), creates an object URL, assigns it to the `<audio>` element, and starts playback. The previous track's object URL is revoked on transition (never before the new one is playing, to avoid any audible gap from premature GC).
6. **Cache invalidation** — Library metadata is invalidated on rescan: automatically once per session if the last scan is older than 12h, or on an explicit "Rescan" (v1.2 — §10.3; previously manual-only). A track whose `modifiedTime` changed is re-fetched for tags; a track no longer returned by the scan is removed from the index; a track that 403/404s at *playback* time (not just scan time) is marked unavailable immediately and skipped, independent of the next rescan.

---

## 3. Authentication & Session Resilience

### 3.1 GIS initialization lifecycle

```ts
const tokenClient = google.accounts.oauth2.initTokenClient({
  client_id: import.meta.env.VITE_GOOGLE_OAUTH_CLIENT_ID,
  scope: 'https://www.googleapis.com/auth/drive.readonly',
  callback: (response) => { /* resolves a pending Promise<AuthState> */ },
  error_callback: (error) => { /* surfaces to AuthState.lastError */ },
});
```

- **First-ever sign-in** (no prior grant in this browser profile): `tokenClient.requestAccessToken({ prompt: 'consent' })`. Shows Google's account chooser + consent screen once.
- **Every subsequent app load**: `tokenClient.requestAccessToken({ prompt: '' })`. Succeeds silently (no popup, no visible UI) as long as the user has an active Google session in that browser and has not revoked the grant. This typically resolves in 200–500ms.
- **Silent renewal failure** (grant revoked, third-party cookies blocked, no active Google session): falls back to `prompt: 'consent'`, surfacing a visible "Sign in to Drive" action to the user. `AuthState.status` transitions to `'expired'` in this case so the UI can show an explicit re-auth prompt rather than silently failing.

### 3.2 Google Cloud Console configuration

- **OAuth consent screen**: External, **Testing** publishing status. Test users: the manually curated allowlist (`shankotai@gmail.com` + trusted few). This status never triggers Google's verification review regardless of scope sensitivity, provided the test-user list stays ≤100.
- **OAuth 2.0 Client ID**: type "Web application". Authorized JavaScript origins:
  - `https://swaranidhi.web.app`
  - `https://swaranidhi.firebaseapp.com`
  - `http://localhost:5173` (Vite dev server)
  - `http://localhost:5000` (Firebase Hosting emulator)
- No authorized redirect URIs are needed — `initTokenClient` uses the implicit/token flow entirely in-page, no redirect round-trip.

### 3.3 401 interceptor pattern

All Drive API calls go through a single wrapper:

```ts
async function driveFetch(input: RequestInfo, init: RequestInit): Promise<Response> {
  const attempt = async () => fetch(input, {
    ...init,
    headers: { ...init.headers, Authorization: `Bearer ${authState.accessToken}` },
  });

  let response = await attempt();
  if (response.status === 401) {
    await renewTokenSilently(); // requestAccessToken({ prompt: '' }), updates authState.accessToken in place
    response = await attempt(); // retried exactly once
  }
  return response;
}
```

Because of §2.2, this retry is invisible to playback — it only delays a scan page or a next-track prefetch by the renewal round-trip (~200–500ms), never the currently-playing audio.

### 3.4 CORS and origin policy

Google Drive API v3 and GIS both support CORS natively for browser-based clients from the authorized origins listed in §3.2 — no proxy or CORS workaround is required. Firebase Hosting serves the SPA itself with no CORS concerns (same-origin asset loading); cross-origin requests are strictly outbound to `accounts.google.com` and `www.googleapis.com`, both of which are GIS/Drive-API-sanctioned CORS origins when the calling origin is registered on the OAuth client.

---

## 4. Google Drive Ingestion & Metadata Pipeline

### 4.1 Root folder registration (manual paste) — superseded in v1.2

> **v1.2:** the paste flow below is removed. The root folder ID comes from `VITE_ROOT_FOLDER_ID` at build time (§10.2). The `files.get` validation call survives as the access check (§10.4). Kept for history.

User pastes a Drive folder URL (e.g., `https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp...`) into a settings field. Client-side regex extracts the folder ID:

```ts
const FOLDER_ID_PATTERN = /\/folders\/([a-zA-Z0-9_-]{10,})/;
function extractFolderId(input: string): string | null {
  const trimmed = input.trim();
  if (/^[a-zA-Z0-9_-]{10,}$/.test(trimmed)) return trimmed; // raw ID pasted directly
  return trimmed.match(FOLDER_ID_PATTERN)?.[1] ?? null;
}
```

A lightweight `files.get` call (`fields=id,name,mimeType`) validates the ID resolves to an accessible folder before it's added to the root list, surfacing a clear error ("not found or not accessible") otherwise.

### 4.2 Recursive discovery: BFS scan

Recursive scanning (chosen over flat whole-Drive indexing, per §0) requires explicit tree traversal — Drive API's `q` parameter only supports direct-parent matching (`'<folderId>' in parents`), not "anywhere under this subtree." The scan therefore maintains an explicit worklist:

```ts
async function scanRootFolder(rootFolderId: string): Promise<{ folders: DriveFolderNode[]; tracks: Track[] }> {
  const worklist: string[] = [rootFolderId];
  const folders: DriveFolderNode[] = [];
  const tracks: Track[] = [];

  while (worklist.length > 0) {
    const folderId = worklist.shift()!;
    let pageToken: string | undefined;
    do {
      const url = new URL('https://www.googleapis.com/drive/v3/files');
      url.searchParams.set('q',
        `'${folderId}' in parents and trashed = false and ` +
        `(mimeType = 'application/vnd.google-apps.folder' or mimeType contains 'audio/')`);
      url.searchParams.set('fields', 'nextPageToken,files(id,name,mimeType,size,parents,modifiedTime)');
      url.searchParams.set('pageSize', '1000');
      if (pageToken) url.searchParams.set('pageToken', pageToken);

      const res = await driveFetch(url.toString(), { method: 'GET' });
      if (!res.ok) throw await DriveApiError.fromResponse(res);
      const body = await res.json();

      for (const f of body.files) {
        if (f.mimeType === 'application/vnd.google-apps.folder') {
          folders.push({ id: f.id, name: f.name, parentId: folderId, isRoot: false, modifiedTime: f.modifiedTime });
          worklist.push(f.id);
        } else {
          tracks.push(toTrack(f, folderId));
        }
      }
      pageToken = body.nextPageToken;
    } while (pageToken);
  }
  return { folders, tracks };
}
```

`pageSize: 1000` (API maximum) minimizes round-trips; `fields` filtering keeps each response small. `orderBy=folder,name` is intentionally **not** used here since it does not affect correctness and adds server-side sort cost for a client that reorders in-memory anyway.

### 4.3 Metadata (ID3) extraction — Range-based, non-blocking

For each newly discovered or `modifiedTime`-changed track, a background worker queue (concurrency-limited to 4 in-flight requests, to stay well under Drive's per-user QPS burst limits) issues:

```
GET https://www.googleapis.com/drive/v3/files/{fileId}?alt=media
Authorization: Bearer {accessToken}
Range: bytes=0-1048575
```

The first 1MB covers the vast majority of ID3v2 tag blocks including embedded album art (APIC frames larger than this are rare for typical rips). The response (206 Partial Content) is parsed with `music-metadata-browser`'s buffer parser. Embedded art is downscaled client-side (max 512×512, canvas-based resize) and stored as a `data:` URI directly on the `Track` record — this keeps artwork available for MediaSession without a second fetch at playback time and without needing Blob storage/revocation bookkeeping for something that's reused across the whole app lifetime.

If parsing fails or no ID3v2 header is found (`tagExtractionStatus: 'no-tags-found'`), the UI falls back to displaying the raw filename and folder breadcrumb as title/artist/album — never a blank entry.

### 4.4 IndexedDB schema (metadata only — no audio bytes in v1)

| Object store | Key | Value | Purpose |
|---|---|---|---|
| `tracks` | `id` (Drive file ID) | `IndexedDBTrackRecord` | Full track + tag metadata, keyed for instant lookup |
| `folders` | `id` (Drive folder ID) | `DriveFolderNode` | Folder tree snapshot, used for breadcrumb rendering and rescans |
| `scanState` | `rootFolderId` | `ScanState` | Last-scanned timestamp and status per configured root |

This store is intentionally schema-versioned (`IDBOpenDBRequest.onupgradeneeded`) from day one so the v2 offline blob cache (§5.6) can add an additional `blobCache` object store without a destructive migration of existing data.

### 4.5 Rescan / cache invalidation

~~Rescanning is user-triggered only.~~ **v1.2:** rescanning runs automatically at most once per session (after the first token is acquired, if the last scan is > 12h old) and on an explicit "Rescan library" action available to every user (§10.3). Every rescan first runs the access check (§10.4). A rescan re-walks the tree (§4.2), then reconciles:
- New file IDs → inserted, tags extracted.
- Existing file IDs with changed `modifiedTime` → tags re-extracted (file content may have changed).
- Previously-indexed file IDs no longer returned → removed from `tracks` and purged from any active queue.
- A **playback-time** 403/404 (not just scan-time) immediately marks that specific track `tagExtractionStatus`-independent as unavailable and skips it in the queue, without waiting for the next full rescan.

---

## 5. Streaming Engine & Memory Architecture

### 5.1 Why blob-fetch-only is sufficient for this library

The original architectural question (MSE vs. chunked-Range streaming for "large audio") is resolved by the actual library composition: the longest files are ~1-hour MP3/AAC recordings, which land at roughly 50–100MB — well within what a modern browser tab can hold as a single in-memory `Blob` without heap exhaustion risk, even on mid-range mobile devices. MediaSource Extensions, AudioWorklet-based chunked decoding, and resumable partial-range reconstruction are **not implemented in v1** and are documented as future work (§5.5), gated on the library ever acquiring genuinely large (FLAC/lossless, multi-hundred-MB) files.

### 5.2 Core streaming pipeline

```ts
const LARGE_FILE_THRESHOLD_BYTES = 30 * 1024 * 1024; // 30MB

async function fetchTrackBlob(track: Track, signal: AbortSignal): Promise<Blob> {
  const url = `https://www.googleapis.com/drive/v3/files/${track.id}?alt=media`;
  const res = await driveFetch(url, { method: 'GET', signal });
  if (!res.ok) throw await DriveApiError.fromResponse(res);
  return res.blob();
}

async function playTrack(track: Track) {
  revokeCurrentObjectUrlAfterPlaybackStarts(); // old URL revoked only once the new one is actually playing
  const blob = prefetchedBlobs.get(track.id) ?? await fetchTrackBlob(track, currentAbortController.signal);
  const objectUrl = URL.createObjectURL(blob);
  audioElement.src = objectUrl;
  audioElement.addEventListener('loadedmetadata', () => {
    audioElement.currentTime = restoredPositionForTrack(track.id) ?? 0;
  }, { once: true });
  await audioElement.play();
  maybePrefetchNext();
}
```

### 5.3 Threshold-gated gapless prefetch

```ts
function maybePrefetchNext() {
  const current = getCurrentTrack();
  const next = getNextTrackInQueue();
  if (!next || prefetchedBlobs.has(next.id)) return;
  if (current.sizeBytes > LARGE_FILE_THRESHOLD_BYTES || next.sizeBytes > LARGE_FILE_THRESHOLD_BYTES) {
    return; // skip prefetch: avoid holding two large blobs simultaneously; accept a transition gap instead
  }
  fetchTrackBlob(next, prefetchAbortController.signal).then(blob => prefetchedBlobs.set(next.id, blob));
}
```

This bounds worst-case concurrent blob memory to `2 × 30MB = 60MB` for the prefetch-active case, while the rare >30MB file is always fetched on-demand alone (peak ~100MB for that single track, never doubled).

Switching tracks while a prefetch is in-flight aborts it via `AbortController` and discards the partial fetch — no orphaned blobs or dangling object URLs accumulate.

### 5.4 Memory ceiling targets

| Scenario | Target peak JS heap |
|---|---|
| Normal queue (all tracks < 30MB), prefetch active | < 120MB |
| Playing one of the rare ~100MB large files | < 180MB (single blob + library index + UI) |
| Library index in memory (thousands of tracks, each with a downscaled `data:` URI album art thumbnail) | < 40MB, independent of playback state |

### 5.5 Explicitly out of scope for v1 (future work)

MediaSource Extensions / chunked `Range`-fetch streaming becomes necessary only if the library acquires files that make whole-blob loading impractical (roughly: lossless FLAC rips, or anything approaching/exceeding ~300MB). If that happens, the extension point is the `fetchTrackBlob` call site in §5.2 — it would be replaced by a `MediaSource`/`SourceBuffer`-backed progressive loader without touching the queue, prefetch, or UI logic around it.

### 5.6 Offline / local caching — deferred, interface reserved now

v1 ships **metadata-only** caching (§4.4). Full audio blob LRU caching is deferred, but the streaming pipeline is written against a `CacheProvider` interface (Appendix A) from day one:

```ts
const cacheProvider: CacheProvider = {
  async getTrackBlob() { return null; },   // v1: always miss
  async putTrackBlob() {},                  // v1: no-op
  async evictLeastRecentlyUsed() {},        // v1: no-op
};
```

`fetchTrackBlob` checks `cacheProvider.getTrackBlob(track.id)` before hitting the network. Introducing the v2 IndexedDB-backed LRU cache means implementing this interface for real and adding a `blobCache` object store (§4.4) — no call site elsewhere in the app changes.

---

## 6. Functional & UI/UX Requirements

### 6.1 Media Session integration (mobile-critical)

```ts
navigator.mediaSession.metadata = new MediaMetadata({
  title: track.tags.title ?? track.name,
  artist: track.tags.artist ?? 'Unknown Artist',
  album: track.tags.album ?? track.folderPath.at(-1) ?? '',
  artwork: track.tags.albumArtDataUrl
    ? [{ src: track.tags.albumArtDataUrl, sizes: '512x512', type: 'image/png' }]
    : [],
});
navigator.mediaSession.setActionHandler('play', () => audioElement.play());
navigator.mediaSession.setActionHandler('pause', () => audioElement.pause());
navigator.mediaSession.setActionHandler('previoustrack', () => queue.skipPrevious());
navigator.mediaSession.setActionHandler('nexttrack', () => queue.skipNext());
navigator.mediaSession.setActionHandler('seekto', (details) => { audioElement.currentTime = details.seekTime ?? 0; });
```

Lock-screen/notification controls are a v1 requirement (not optional) given the confirmed mobile use case.

### 6.2 Core playback controls

- Continuous queue playback with automatic advance on `ended`.
- Drag-to-reorder queue (pointer + touch), persisted immediately to `PlaybackSession.queue`.
- Shuffle: Fisher-Yates-shuffled `shuffledOrder` computed once on toggle-on, persisted so a reload doesn't re-shuffle; toggling off restores original `queue` order from `queuePosition`.
- Repeat: `'off' | 'one' | 'all'`.
- Persistent volume, restored from `PlaybackSession.volume` on load.
- **Progress indicator semantics**: because playback is blob-based, the standard "network-buffered ranges" concept (`HTMLMediaElement.buffered`) is not meaningful post-load (the whole file is already local once playback starts). Instead, the UI shows a distinct **download progress bar** (bytes received / `Content-Length`) while the `fetchTrackBlob` request is in flight, which disappears once the blob is ready and normal playback-position scrubbing takes over.

### 6.3 Persisted PlaybackSession

Written to `localStorage` under key `swaranidhi:playbackSession:v1`:
- On every track change (immediate).
- On pause (immediate).
- On `visibilitychange`/`pagehide` (immediate — catches mobile backgrounding before possible tab reclaim).
- Throttled to once per 5 seconds during active playback (position updates only).

On load, the UI restores the full queue and shows the last track/position **instantly** (no network dependency) in a paused state; pressing Play triggers silent token renewal (if needed) followed by the normal fetch-and-play flow (§2.3 step 5), seeking to the restored position once `loadedmetadata` fires (free, local-blob seek — no re-fetch required).

### 6.4 Error states

| Condition | UI behavior |
|---|---|
| 403 quota exhaustion during scan | Scan pauses, shows "Retrying in Ns…" with exponential backoff + jitter |
| 403 insufficient permissions on a specific file (revoked share, moved out of folder) | Track marked unavailable in library + auto-skipped if in queue; toast notification |
| Network drop mid-fetch | Retry banner with manual "Retry" button; no partial-blob resumption in v1 (whole fetch restarts) |
| (v1.2) Root folder not readable by this account (403/404 on access check) | Device's cached library + playback session wiped; "no access" screen naming the signed-in account, with **Switch account** (§10.4) |
| Silent token renewal fails (grant revoked / no Google session) | `AuthState.status = 'expired'`; visible "Sign in to Drive" banner, playback of already-loaded blobs unaffected |

---

## 7. Security, Privacy & PII Boundary

### 7.1 Data residency map

| Data | Storage location | Persisted across reload? |
|---|---|---|
| OAuth access token | JS memory (`AuthState.accessToken`) only | No — silently re-acquired via `prompt: ''` |
| Track/folder metadata index | `IndexedDB` | Yes |
| ~~Root folder list~~ (v1.2: build-time `VITE_ROOT_FOLDER_ID`, not user data) | — | — |
| Sign-in marker / no-access marker (v1.2) | `localStorage` | Yes, until sign-out or wipe |
| Playback queue/position/volume | `localStorage` | Yes |
| Audio bytes | In-memory `Blob` (current ± prefetched-next track only) | No (never written to disk in v1) |
| Offline copies (v1.3, §12): audio + lyrics the user chose to keep | `IndexedDB` `blobCache` / `lyricsCache` | Yes, until removed, sign-out or wipe |

No data of any kind leaves the browser except outbound calls to `accounts.google.com` (auth) and `www.googleapis.com` (Drive API) — there is no first-party backend to send data to.

### 7.2 Scope enforcement

`drive.readonly` is the narrowest scope that supports unattended recursive folder scanning without a Picker round-trip per session; it carries no write capability. Combined with the Testing-mode consent screen (§3.2), a leaked token is bounded to: read-only access to one trusted individual's Drive, for up to 60 minutes (token TTL), from whatever origin the token was issued to (not replayable cross-origin due to CORS + origin-bound GIS client config).

### 7.3 Content Security Policy

See Appendix B (`firebase.json`) for the full header block. Key directives:
- `script-src 'self' https://accounts.google.com` — only the GIS client script is allowed as a third-party script source (no Picker/`apis.google.com`, since Picker was ruled out).
- `connect-src 'self' https://www.googleapis.com https://oauth2.googleapis.com blob:` — Drive API, GIS token endpoints, and blob-URL internal fetches.
- `media-src 'self' blob:` — required for `<audio src="blob:...">` playback.
- `img-src 'self' data:` — album art is stored as downscaled `data:` URIs, not separate image requests.
- `frame-src https://accounts.google.com` — GIS may use a hidden iframe for silent-auth checks.
- No `unsafe-inline` for `script-src` (Vite production build emits no inline scripts); styling ships as a compiled stylesheet to avoid needing `style-src 'unsafe-inline'`.

### 7.4 Blob URL lifecycle discipline

Every `URL.createObjectURL(blob)` has an explicit paired `URL.revokeObjectURL(url)` once that URL is no longer the active `<audio>` source **and** playback has transitioned away from it (never revoked preemptively, to avoid audible cutoffs) — this is enforced by routing all object-URL creation/revocation through a single `BlobUrlManager` module rather than ad hoc calls scattered through playback code, so there is one place to audit for leaks.

---

## 8. Verification & Performance Acceptance Criteria

### 8.1 Benchmarks

| Metric | Target | Notes |
|---|---|---|
| Time to First Audio (TTFA), normal track (<5MB), 4G | < 800ms | Dominated by Drive API latency, not client processing |
| TTFA, large file (~100MB), 4G | 15–30s (accepted, documented) | Explicit consequence of the blob-only v1 decision; shown via download-progress UI (§6.2), not a silent stall |
| Silent token renewal round-trip | < 500ms | Measured from `requestAccessToken({prompt:''})` call to resolved callback |
| Peak JS heap, normal queue w/ prefetch | < 120MB | Per §5.4 |
| Peak JS heap, large-file playback | < 180MB | Per §5.4 |

### 8.2 Edge case test matrix

| # | Scenario | Expected behavior |
|---|---|---|
| 1 | Token expires while current track is mid-playback, no prefetch pending | No visible impact — already-fetched blob plays uninterrupted (§2.2) |
| 2 | Token expires during an in-flight next-track prefetch | 401 → silent renew → retry same request; current track unaffected |
| 3 | User skips tracks while a prefetch for a different track is in-flight | In-flight fetch aborted via `AbortController`; new fetch started for the actually-needed track |
| 4 | Network drop mid-fetch (any size) | Fetch rejects; retry banner shown; no partial-blob resume (full restart) |
| 5 | 403 quota exhaustion during library scan | Exponential backoff + jitter; visible "retrying" state; scan resumes from the paginated point it was interrupted at |
| 6 | File permission revoked / moved out of root folder after indexing | 403/404 at next access (scan or playback) marks it unavailable immediately; auto-skip if queued; fully reconciled on next rescan |
| 11 | (v1.2) Root folder share revoked for a user who has a cached library | Next access check (sign-in or rescan) 403/404s → local library + queue wiped → "no access" screen |
| 12 | (v1.2) Test user signs in but folder was never shared with them | Access check 404s → "no access" screen with their email + Switch account; nothing is cached |
| 13 | (v1.2) Network error during the access check | Treated as transient — no wipe; library stays usable, rescan reports an error |
| 14 | (v1.2) Upgrading a device that has v1.1 data for other pasted roots | Data for any root other than `VITE_ROOT_FOLDER_ID` is purged on first load; legacy root-list key removed |
| 7 | iOS Safari backgrounds tab during active playback | Native `<audio>` element continues playing in background (iOS permits this for an element already playing from a user gesture); MediaSession lock-screen controls remain responsive |
| 8 | iOS reclaims a long-backgrounded, paused (non-playing) tab | On relaunch, `PlaybackSession` restores queue/position instantly from `localStorage`; user must tap Play to resume (silent token re-acquisition happens at that point) |
| 9 | Multiple tabs open simultaneously, same account | Each tab holds its own in-memory token and `<audio>` element; `localStorage` writes are last-write-wins across tabs — **documented v1 limitation**, no `BroadcastChannel` coordination |
| 10 | Switching tracks during an active full-track fetch (not just prefetch) | Abandoned fetch aborted; its blob (if any partial data arrived) is discarded, never assigned to the audio element |

---

## 9. Lyrics Companion Files (v1.1)

### 9.1 Scope

Addresses new-reqts.md items 1–2 (optional lyrics text linked to an audio file, with a hide/show option during playback). Item 3 (video storage/playback) is explicitly out of scope for this addendum — see §9.7.

No new feature surface is added for *adding* content: this app has no upload path (`drive.readonly`, no server, no write scope — §0, §7.2). A lyrics file is added the same way an audio file is added today: the user places it directly in the Drive folder being scanned.

### 9.2 Filename pairing rule

A lyrics companion is matched to an audio file by **same folder + same base filename, extension-agnostic**:

```
01 Track.mp3   +   01 Track.txt    → paired
01 Track.mp3   +   01 Track.lrc    → paired
01 Track.mp3   +   01 Track.txt + 01 Track.lrc  → paired; .txt wins (its content is used, .lrc ignored)
01 Track.txt   (no audio with that base name anywhere in the folder)  → standalone lyrics-only entry
```

If a base name resolves to **multiple audio files** (e.g. an existing `sarali-5.mp3` + `sarali-5.mp4` pair in this library), they are **not** paired with each other — each is an independent library entry, and each independently looks for its own `.txt`/`.lrc` companion by its own base name. (`sarali-5.mp4` itself is invisible to the scan per §9.7/video-deferred.)

### 9.3 Discovery / scan changes

`scanRootFolder`'s `listChildren` query (`src/drive/scan.ts`) currently filters to `mimeType = folder OR mimeType contains 'audio/'` — `.txt`/`.lrc` files are invisible to it today. The query's mimeType clause must widen to also include plain-text files.

Caveat: Drive's mimeType sniffing for `.lrc` is unreliable — it has no registered type and commonly comes back as `text/plain` or `application/octet-stream` depending on the uploading client, not a dedicated `.lrc` type. Matching must therefore be done **by filename extension** (case-insensitive `.txt`/`.lrc` suffix), not by trusting `mimeType` alone; the Drive query's mimeType clause is only a coarse pre-filter to avoid pulling back unrelated binary files.

Native Google Docs (`mimeType: application/vnd.google-apps.document`) are explicitly **not** treated as lyrics sources — see §9.7.

### 9.4 Data model changes

`Track` gains an optional lyrics reference (`lyricsFileId`, `lyricsFileExtension`), resolved during scan reconciliation (§4.5) same as tag extraction. A lyrics-only entry (no paired audio) is **not** a `Track` — it has no `sizeBytes`-for-playback, no `isLargeFile`, no playable duration, and must never enter a queue, so it gets its own `LyricsOnlyEntry` type; library views render a `LibraryEntry` union of the two. `PlaybackSession` gains the sticky panel-visibility flag (§9.6). Full interface definitions: Appendix A.

IndexedDB schema bump follows the existing versioned-upgrade path (§4.4) — additive only, no destructive migration (a new `lyricsOnly` object store, or the `lyricsFileId`/`lyricsFileExtension` fields added to existing `tracks` records).

### 9.5 Library browsing behavior

`LibraryBrowser` and `FoldersBrowser` render `LibraryEntry[]` instead of `Track[]`:

- `kind: 'lyrics-only'` rows render with a distinct icon (e.g. 📄 instead of ♪) and **no** duration/artist line.
- Tapping a `lyrics-only` row opens the lyrics reader directly (no transport controls) and does **not** affect whatever audio is currently playing (§9.6).
- `lyrics-only` entries are excluded from any `trackIds` list used for "Shuffle All" / "Play folder" / folder's `allTrackIds` — those operations only ever see playable `Track`s.
- Folder item counts (`"{n} tracks"` in `FoldersBrowser`) continue to count only playable tracks, not lyrics-only entries.

### 9.6 Playback UI — lyrics panel

- `PlayerBar` gains a 📄 toggle button, rendered **only when `currentTrack.lyricsFileId` is non-null** (absent entirely otherwise, not shown-disabled).
- Toggling opens/closes a lyrics panel rendered as a drawer above `PlayerBar`, showing the paired file's text content as plain scrolling text (§9.7 — no sync-highlighting).
- Visibility is **sticky**: stored in `PlaybackSession.lyricsPanelVisible`, persisted the same way as `volume`/`shuffle`/`repeatMode` (§6.3). It does not reset when the track changes — if open, it stays open (showing the new track's lyrics, or nothing if the new track has none) as the user skips through a queue.
- Opening a `lyrics-only` entry from the library (§9.5) is independent of this panel and does not start, stop, or otherwise touch playback.

### 9.7 Explicitly out of scope for v1.1

- **In-app upload** of any kind. Adding/replacing a lyrics file is done by editing the Drive folder directly, same as audio.
- **Native Google Docs** as a lyrics source (`application/vnd.google-apps.document`). Only real `text/plain`/`.lrc` files are read. (A Doc would require an `files.export` fetch path, not the `alt=media` range-fetch used everywhere else — out of proportion to this feature.)
- **`.lrc` timestamp parsing / sync-scroll / karaoke-style highlighting.** Both `.txt` and `.lrc` render as plain static text in v1.1.
- **Video storage/playback** (new-reqts.md #3). The scan filter is not widened to `video/*`; no placeholder rows are added for existing video files (e.g. `sarali-5.mp4`). Fully deferred to a future phase.

---

## 10. Family Sharing (v1.2)

### 10.1 Access model

There are no roles. Anyone who can sign in sees the same library and can do the same things: browse, play, read text files, rescan, sign out. Nobody can change Drive content through the app — the only scope is `drive.readonly` (§7.2).

A person can use the app if, and only if, **both** hold:
1. Their Google account is on the OAuth consent screen's **test-user list** (Testing mode, ≤100 users — §3.2). Otherwise Google blocks sign-in at consent.
2. The configured root folder is **shared with that account**. The owner should share as **Viewer**: an Editor could still modify files directly in Google Drive, outside the app.

Operational consequences (documented, accepted):
- Onboarding a family member is two manual steps: add as test user, share the folder.
- Testing-mode grants for sensitive/restricted scopes expire after 7 days; users see Google's consent popup roughly weekly. Not avoidable without app verification.

### 10.2 Configured library

- `VITE_ROOT_FOLDER_ID` (build-time env var) is the single library root. The app fails fast with a clear message if it is unset.
- The paste-a-folder UI, `src/db/rootFolders.ts`, `extractFolderId`, and add/remove root actions are removed.
- New subfolders/files added inside the root in Drive need no redeploy — they appear after the next rescan. Changing the root itself requires a rebuild + redeploy.
- Migration: on load, IndexedDB data belonging to any other root ID is purged and the legacy `swaranidhi:rootFolders:v1` key is removed.

### 10.3 Rescan

- **Automatic:** once per app session, immediately after the first successful access check, if `ScanState.lastScannedAtEpochMs` is null or older than `AUTO_RESCAN_INTERVAL_MS` (12h). Because GIS cannot obtain a token without a user gesture (see `App.tsx`), "on open" in practice means "on the first tap that acquires a token" (Reconnect or Play).
- **Manual:** a "Rescan library" button in Settings, available to every user.
- Both paths run the access check first (§10.4), then the existing reconcile logic (§4.5).

### 10.4 Access check, no-access screen and revocation

After each token acquisition (once per session) and before every rescan:

```
GET https://www.googleapis.com/drive/v3/files/{VITE_ROOT_FOLDER_ID}?fields=id,name,mimeType
GET https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)
```

- `about` works under `drive.readonly`; its email is shown in Settings ("Signed in as …") and on the no-access screen. No extra scope is added.
- **200 and a folder** → access OK: sign-in marker set, no-access marker cleared.
- **404, or 403 `insufficientFilePermissions`** → access denied: wipe the device (all IndexedDB stores + all `swaranidhi:*` `localStorage` keys, including the playback session), record a no-access marker with the account email, reload.
- **Any other failure** (network, 5xx, rate limit after backoff) → transient: no wipe.

The check exists because `files.list` with `'<id>' in parents` on a folder the user cannot read returns an **empty list**, not an error — a rescan alone would silently empty the library instead of detecting revocation.

No-access screen: *"This Google account (x@gmail.com) doesn't have access to the music library. Ask the person who shares it with you, or sign in with a different account."* + **Switch account** (`requestAccessToken({ prompt: 'select_account' })`).

### 10.5 Sign-in page and session

- **Sign-in page** (app name + "Sign in with Google" only) is shown when there is no sign-in marker: first visit on a device, after Sign out, or after a wipe. It requests a token with `prompt: 'select_account'` so the user picks the right Google account.
- **Returning visits** skip the sign-in page and render the cached library immediately (§2.3/§6.3); a token is obtained on the first Drive-needing tap.
- **Sign out** (Settings) clears the in-memory token, wipes the device as in §10.4 (without setting the no-access marker) and reloads to the sign-in page. The OAuth grant is **not** revoked, so the user's other devices are unaffected.

### 10.6 Text files

Unchanged from §9: a `.txt`/`.lrc` with a same-name audio file in the same folder is shown only as that track's lyrics; any other `.txt`/`.lrc` is a standalone readable entry. Files are assumed UTF-8 (`Response.text()`). Opening one never affects playback.

---

## 11. Save to Device for Offline Listening (v1.3)

Users can save a single track or a whole folder (recursively) from Drive to their own device and play it later with any local music player, with no internet connection. Implementation: `src/download/localDownload.ts`, `src/state/useDownloads.ts`, `src/components/DownloadStatus.tsx`.

- **Entry points:** ⬇ on each track row in the Library, Folders, Search and Queue tabs and on each folder row (shown on hover with a mouse, always shown on touch screens), plus **⬇ Download folder** in the Folders breadcrumb bar for the folder you are viewing.
- **Choosing a location:** where the File System Access API exists (Chromium desktop, some Android builds), `showDirectoryPicker()` lets the user pick any folder. The browser remembers the last location (`id: 'swaranidhi-downloads'`). The selected Drive folder is recreated inside it, subfolders included (picking `Music` for `Album` gives `Music/Album/...`).
- **Fallback (Safari, Firefox, iOS):** each file goes through the browser's normal download flow, into the browser's download folder or wherever the browser asks. Subfolders cannot be created there, so files land in one flat folder.
- **What is saved:** audio files under their original Drive filenames, plus each paired lyrics file renamed to the audio file's base name (`Song.mp3` + `Song.lrc`) so local players pick it up. Lyrics-only files are included in folder downloads. Characters that are illegal in filenames are replaced with `_`. Unavailable entries are skipped.
- **Memory and integrity:** with the folder picker, file contents stream straight to disk and are never held in memory as a whole. `createWritable()` writes to a swap file, so a cancelled or failed download never leaves a truncated file behind.
- **Resume:** files already in the destination with the expected byte size are skipped, so running the same folder download again resumes it.
- **One job at a time:** a floating card shows progress and has a Cancel button. Per-file failures are listed at the end and do not stop the rest of the job.
- **Privacy note (§7 / §10.4):** saved files are ordinary files the user chose to keep. Sign-out or losing access wipes app data only, not files saved to the device.

## 12. Offline Playback in the App (v1.3)

The other way to save for offline listening: the files stay inside swaranidhi and play in it with no connection. Unlike §11, this works in every browser, iPhone included. It implements the §5.6 `CacheProvider` for real (`src/playback/cacheProvider.ts`, `src/state/useOfflineLibrary.ts`).

- **Entry points:** ✈ next to ⬇ on track and folder rows (Library, Folders, Search, Queue), plus **✈ Keep offline** in the Folders breadcrumb bar. The Queue tab also has **✈ Keep queue offline** and **⬇ Download queue** for every queued track; queue downloads to the device land flat, without subfolders. The button is filled green when everything is saved, dark green when a folder is only partly saved. Saved tracks show a small ✈ after their title.
- **Toggle:** ✈ on an unsaved or partly saved item saves what is missing. On a fully saved track it removes the copy at once; on a fully saved folder it asks first.
- **Storage:** IndexedDB DB version 3 adds `blobCache` (audio `CacheEntry`, keyed by Drive file ID) and `lyricsCache` (`{ fileId, text }`). Saving calls `navigator.storage.persist()` so the browser does not evict copies under storage pressure. Running out of space shows as "Not enough storage space on this device" for each failed file.
- **Explicit only:** streaming a track never writes it to the cache (the earlier `putTrackBlob` calls in `fetchTrackBlob` were removed), so disk use only grows when the user asks. `evictLeastRecentlyUsed` is implemented but never runs automatically.
- **Playback:** `fetchTrackBlob` serves the offline copy before trying the network, so a saved track needs neither connection nor sign-in. `fetchLyricsText` does the same for lyrics. The app shell is already precached by the service worker, and the library index and album art are already in IndexedDB, so the app opens and plays saved tracks with no connection.
- **Offline UX:** with no connection, a banner says that saved tracks still play, and the Library tab opens with **✈ Offline only** turned on. That toggle shows only saved tracks and lyrics, and Shuffle All / Play queue only those.
- **Staying current:** after each rescan in a session, copies of files that are gone from Drive are deleted, and tracks whose Drive `modifiedTime` changed are quietly saved again in the background. The old copy keeps playing until the new one replaces it.
- **Settings:** shows how many tracks are saved and how much space they take, with **Remove all**.
- **Privacy (§7 / §10.4):** offline copies are app data. Sign-out and access-revocation wipes clear them along with the rest of the app's data (`clearAllData`).

## Appendix A — TypeScript Interfaces

```ts
interface AuthState {
  status: 'signed-out' | 'authenticating' | 'signed-in' | 'expired';
  accessToken: string | null; // in-memory only — never persisted to localStorage/IndexedDB/sessionStorage
  tokenExpiresAtEpochMs: number | null;
  scope: 'https://www.googleapis.com/auth/drive.readonly';
  lastError: { code: number; message: string } | null;
}

interface DriveFolderNode {
  id: string;
  name: string;
  parentId: string | null;
  isRoot: boolean;
  modifiedTime: string; // RFC3339
}

interface TrackTags {
  title: string | null;
  artist: string | null;
  album: string | null;
  durationSeconds: number | null;
  albumArtDataUrl: string | null; // downscaled (<=512x512) data: URI, extracted from ID3v2 APIC frame
  tagExtractionStatus: 'pending' | 'success' | 'no-tags-found' | 'failed';
}

interface Track {
  id: string; // Drive file ID
  name: string; // raw Drive filename, used as fallback display
  mimeType: string;
  sizeBytes: number;
  parentFolderId: string;
  folderPath: string[]; // breadcrumb from root to file, used for album/artist grouping fallback
  modifiedTime: string; // RFC3339 — drives rescan staleness detection
  isLargeFile: boolean; // sizeBytes > LARGE_FILE_THRESHOLD_BYTES
  availability: 'available' | 'unavailable'; // set 'unavailable' on 403/404 at scan or playback time
  tags: TrackTags;
  // v1.1 — §9.4
  lyricsFileId: string | null; // Drive file ID of the paired .txt/.lrc, matched by same-folder + same-base-filename
  lyricsFileExtension: 'txt' | 'lrc' | null; // 'txt' wins if both exist for the same base name
}

// v1.1 — §9.4: a .txt/.lrc with no matching audio file. Never enters a queue.
interface LyricsOnlyEntry {
  id: string; // Drive file ID of the .txt/.lrc itself
  name: string;
  parentFolderId: string;
  folderPath: string[];
  modifiedTime: string;
  availability: 'available' | 'unavailable';
  lyricsFileExtension: 'txt' | 'lrc';
}

// v1.1 — §9.5: what library views (LibraryBrowser, FoldersBrowser) actually render.
type LibraryEntry =
  | { kind: 'track'; track: IndexedDBTrackRecord }
  | { kind: 'lyrics-only'; entry: LyricsOnlyEntry };

interface QueueEntry {
  trackId: string;
  queuePosition: number; // stable original (non-shuffled) order
}

type RepeatMode = 'off' | 'one' | 'all';

interface PlaybackSession {
  version: 1;
  queue: QueueEntry[];
  shuffledOrder: string[] | null; // non-null only while shuffle is active
  currentTrackId: string | null;
  positionSeconds: number;
  volume: number; // 0.0–1.0
  shuffle: boolean;
  repeatMode: RepeatMode;
  lyricsPanelVisible: boolean; // v1.1 — §9.6: sticky across track changes within a session
  updatedAtEpochMs: number;
}

interface IndexedDBTrackRecord extends Track {
  rootFolderId: string;
}

interface ScanState {
  rootFolderId: string;
  rootFolderName: string;
  lastScannedAtEpochMs: number | null;
  status: 'idle' | 'scanning' | 'error';
  lastError?: string;
}

// v1.2 — §10.4
type LibraryAccess =
  | { status: 'unknown' }                              // not yet checked this session
  | { status: 'ok'; email: string | null; rootFolderName: string }
  | { status: 'denied'; email: string | null };

// v1.2 — §10.3
const AUTO_RESCAN_INTERVAL_MS = 12 * 60 * 60 * 1000;

// Reserved extension point for the deferred (v2) offline LRU blob cache.
// v1 call sites are written against this interface so introducing real
// caching later requires no changes outside the implementing module.
interface CacheEntry {
  key: string; // trackId
  blob: Blob;
  sizeBytes: number;
  lastAccessedEpochMs: number;
  sourceModifiedTime: string; // Track.modifiedTime at fetch time, for staleness checks
}

interface CacheProvider {
  getTrackBlob(trackId: string): Promise<Blob | null>;
  putTrackBlob(trackId: string, blob: Blob, sourceModifiedTime: string): Promise<void>;
  evictLeastRecentlyUsed(targetFreeBytes: number): Promise<void>;
}
```

---

## Appendix B — `firebase.json`

```json
{
  "hosting": {
    "public": "dist",
    "ignore": ["firebase.json", "**/.*", "**/node_modules/**"],
    "rewrites": [
      { "source": "**", "destination": "/index.html" }
    ],
    "headers": [
      {
        "source": "/index.html",
        "headers": [
          { "key": "Cache-Control", "value": "no-cache" },
          {
            "key": "Content-Security-Policy",
            "value": "default-src 'self'; script-src 'self' https://accounts.google.com; connect-src 'self' https://www.googleapis.com https://oauth2.googleapis.com blob:; img-src 'self' data:; media-src 'self' blob:; frame-src https://accounts.google.com; style-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
          },
          { "key": "X-Content-Type-Options", "value": "nosniff" },
          { "key": "X-Frame-Options", "value": "DENY" },
          { "key": "Referrer-Policy", "value": "strict-origin-when-cross-origin" }
        ]
      },
      {
        "source": "/assets/**",
        "headers": [
          { "key": "Cache-Control", "value": "public, max-age=31536000, immutable" }
        ]
      },
      {
        "source": "/service-worker.js",
        "headers": [
          { "key": "Cache-Control", "value": "no-cache" }
        ]
      }
    ]
  }
}
```

---

## Appendix C — Drive API v3 Endpoint Contracts

### C.1 Folder-children listing (recursive scan step)

```
GET https://www.googleapis.com/drive/v3/files
    ?q='{folderId}' in parents and trashed = false and
       (mimeType = 'application/vnd.google-apps.folder' or mimeType contains 'audio/' or
        mimeType = 'text/plain' or mimeType = 'application/octet-stream')
    &fields=nextPageToken,files(id,name,mimeType,size,parents,modifiedTime)
    &pageSize=1000
    &pageToken={token}        // omitted on first page
Authorization: Bearer {accessToken}
```

**v1.1 note (§9.3):** the `text/plain or application/octet-stream` clause is only a coarse pre-filter — Drive has no registered mimeType for `.lrc`, so it can come back as either depending on the uploading client. The client must still check the filename's `.txt`/`.lrc` suffix itself before treating a result as a lyrics file; non-`.txt`/`.lrc` files with those generic mimeTypes are discarded client-side, not indexed.

200 response:
```json
{
  "nextPageToken": "optional-opaque-token",
  "files": [
    { "id": "1AbC...", "name": "01 Track.mp3", "mimeType": "audio/mpeg", "size": "6291456",
      "parents": ["folderId"], "modifiedTime": "2025-11-02T10:15:00.000Z" },
    { "id": "2DeF...", "name": "Disc 2", "mimeType": "application/vnd.google-apps.folder",
      "parents": ["folderId"], "modifiedTime": "2025-10-01T08:00:00.000Z" },
    { "id": "3GhI...", "name": "01 Track.txt", "mimeType": "text/plain", "size": "812",
      "parents": ["folderId"], "modifiedTime": "2025-11-02T10:16:00.000Z" }
  ]
}
```
Note: `size` is absent on folder entries — must be read as optional.

### C.2 ID3 Range-fetch (metadata extraction)

```
GET https://www.googleapis.com/drive/v3/files/{fileId}?alt=media
Authorization: Bearer {accessToken}
Range: bytes=0-1048575
```
206 response: `Content-Range: bytes 0-1048575/{totalSize}`, raw bytes parsed via `music-metadata-browser`.

### C.3 Full track fetch (playback)

```
GET https://www.googleapis.com/drive/v3/files/{fileId}?alt=media
Authorization: Bearer {accessToken}
```
200 response: full byte stream → `Response.blob()`. Request is issued with an `AbortController` signal so an in-flight fetch can be cancelled on track-skip.

### C.4 Lyrics content fetch (v1.1 — §9.6)

```
GET https://www.googleapis.com/drive/v3/files/{lyricsFileId}?alt=media
Authorization: Bearer {accessToken}
```
200 response: full byte stream → `Response.text()`. No `Range` header needed — lyrics files are small (typically <10KB), unlike the audio-fetch path in C.3. Fetched on-demand when the lyrics panel is opened, not prefetched alongside the audio blob.

### C.5 Error response shape (all endpoints)

```json
{
  "error": {
    "code": 401,
    "message": "Invalid Credentials",
    "errors": [{ "domain": "global", "reason": "authError", "message": "Invalid Credentials" }]
  }
}
```
`code: 401` → interceptor renews + retries once (§3.3). `code: 403` with `reason: "userRateLimitExceeded"` or `"rateLimitExceeded"` → exponential backoff retry. `code: 403` with `reason: "insufficientFilePermissions"`, or `code: 404` → mark the specific file/folder unavailable (§4.5).
