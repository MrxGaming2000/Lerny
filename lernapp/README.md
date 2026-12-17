# Lerny

Source files for the Lernapp, separated from the other DevWebsite projects so
this repository can contain only the Lernapp.

## Host integration

The app currently runs as a module inside the existing DevWebsite Express
server. The host loads `learning-app.js`, mounts its router at
`/api/lernapp`, serves the files in `public/`, and serves `public/lernapp.html`
at `/lernapp/`. This repository is the app source, not a standalone server;
the host server and its deployment configuration remain outside this folder.

The host provides environment variables from its server-side `.env`. Use
`.env.example` as a reference only; never commit real credentials. The app
requires a dedicated Lernapp MySQL database. Gemini and YouTube API keys are
optional features and must stay server-side.

## Files

- `learning-app.js` and `learning-analytics.js`: API, persistence and analytics
- `public/`: Lernapp page, offline/share views, icons and service worker
- `test/`: focused unit tests

## Tests

Install the dependencies, then run:

```sh
npm test
```

Tests do not require production credentials or a database.
