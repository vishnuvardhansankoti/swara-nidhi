# swaranidhi

Stream your own music library straight from Google Drive. Zero backend — a static PWA hosted on Firebase Hosting, authenticating client-side via Google Identity Services. See `PRD.md` for the full architecture.

## Setup

```sh
npm install
cp .env.example .env
```

Fill in `.env`:

- `VITE_GOOGLE_OAUTH_CLIENT_ID` — your OAuth Client ID (see PRD.md §3.2 for GCP setup steps).
- `VITE_ROOT_FOLDER_ID` — the Drive folder every user sees (the ID at the end of the folder's URL).

Both values are built into the app, so after changing either one, run `npm run build` and deploy again.

## Giving a family member access (PRD.md §10.1)

1. Google Cloud Console → OAuth consent screen → **Test users** → add their Gmail address.
2. Google Drive → share the library folder with that address as **Viewer**.

Both are required. They then open the app and tap **Sign in with Google**.

## Listening offline

Every track, folder and the play queue has two buttons, in the Library, Folders, Search and Queue tabs. With a mouse they appear when you hover over a row; on touch screens they're always visible.

| Button | What it does | Plays offline in | Works in |
|---|---|---|---|
| **✈ Keep offline** | Saves the audio and lyrics inside the app | swaranidhi | Every browser, iPhone included |
| **⬇ Download to device** | Saves real files to your device | Any music player (VLC, Poweramp, Apple Music, …) | Every browser; see below for where files go |

### ✈ Keep offline (inside the app)

- Tap ✈ on a track, a folder (all its subfolders are included) or the whole queue. The button turns green once everything is saved, and saved tracks show a small ✈ after their title.
- Tap a green ✈ to remove the offline copy. Removing a folder or the queue asks first.
- With no internet connection, the app still opens: a banner says saved tracks still play, and the Library tab starts with **✈ Offline only** turned on, so Play and Shuffle All only pick saved tracks.
- **Settings → Saved offline** shows how many tracks are saved and how much space they take, with **Remove all**.
- After each rescan, offline copies of files deleted from Drive are removed, and songs changed on Drive are saved again in the background.
- Streaming a song never saves it. Space is only used for what you save.
- On iPhone, add the app to the Home Screen: Safari may clear data for websites you haven't opened in a while.

### ⬇ Download to device (real files)

- **Chrome or Edge on a computer** (and some Android phones): a folder picker opens, so you can save anywhere. A downloaded folder keeps its Drive subfolders (picking `Music` for `Album` gives `Music/Album/…`). Downloading the same folder again skips files that are already there, so an interrupted download picks up where it stopped.
- **Safari, Firefox and iPhone:** files go through the browser's normal download, into its Downloads folder or wherever it asks, all in one folder.
- Lyrics files are renamed to match their song (`Song.mp3` + `Song.lrc`) so local players show them.
- A queue download always lands in one folder, because a queue can mix songs from many folders.

### Signing out

Signing out, or losing access to the library folder, deletes everything the app stored on that device, including ✈ offline copies. Files saved with ⬇ are ordinary files and stay where you put them.

Details: `PRD.md` §11 (download to device) and §12 (offline in the app).

## Develop

```sh
npm run dev
```

## Build

```sh
npm run build
```

## Deploy

```sh
firebase deploy --only hosting
```

Requires the [Firebase CLI](https://firebase.google.com/docs/cli) installed and authenticated (`firebase login`), and `.firebaserc` pointing at your Firebase project.
