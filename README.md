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

## Giving a family member access (PRD.md §10.1)

1. Google Cloud Console → OAuth consent screen → **Test users** → add their Gmail address.
2. Google Drive → share the library folder with that address as **Viewer**.

Both are required. They then open the app and tap **Sign in with Google**.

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
