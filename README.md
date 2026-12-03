# TripLite

TripLite is a travel planner built with React, Vite, Express, MongoDB, and Mongoose. It keeps the existing forest-green visual identity and stores account-backed trips, packing checklists, expenses, and sessions in MongoDB.

## Requirements

- Node.js 20.19+ or 22.12+
- npm
- MongoDB Community Server running locally, or a MongoDB URI you control

## Setup on Windows

From the repository root, install dependencies and configure the environment:

```powershell
npm.cmd install
Copy-Item .env.example .env
```

Set `SESSION_SECRET` in `.env` to a random value of at least 32 bytes. Generate one with:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

The default MongoDB URI is `mongodb://127.0.0.1:27017/triplite`.

## Development

Open two terminals in the repository.

Backend:

```powershell
npm.cmd run dev
```

React/Vite frontend:

```powershell
cd client
npm.cmd run dev
```

Open the Vite URL shown in the frontend terminal (normally http://127.0.0.1:5173). Vite proxies `/api` requests to Express on port 3000. The existing Express session cookie and CSRF protection work across this local proxy.

## Production build

From the repository root:

```powershell
npm.cmd run build
npm.cmd start
```

Express serves the compiled React application from `dist/client` and handles client-side routes. Keep `.env` and `uploads/` private; profile image files are served only through the authenticated image endpoint.

## Environment variables

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `SESSION_SECRET` | Yes | — | Session signing secret, at least 32 bytes. |
| `MONGODB_URI` | No | `mongodb://127.0.0.1:27017/triplite` | MongoDB connection for users, trips, and sessions. |
| `PORT` | No | `3000` | Express port. |
| `TRUST_PROXY_HOPS` | No | `0` | Trusted reverse proxy hop count. |
| `NODE_ENV` | No | — | Set to `production` to enable Secure session cookies. |

## Application structure

```text
client/
  src/                 React app, pages, and API service
  css/style.css        Existing TripLite design system
  index.html           Vite entry document
  vite.config.mjs      Development proxy and production build
server/
  models/              Mongoose User and Trip schemas
                       plus owner-scoped packing and expense schemas
  tests/               Authentication, ownership, and planner API tests
  server.js            Express app and REST handlers
scripts/               Legacy trip ownership helper
```

The versioned API includes `/api/v1/auth`, `/api/v1/trips`, `/api/v1/checklist`, and `/api/v1/expenses` (the original `/api` paths remain compatible). Authentication uses bcryptjs, HttpOnly MongoDB-backed sessions, CSRF checks, request throttling, and session-derived ownership checks. Users can only read or change their own trips and planner records.

On first sign-in after upgrade, existing account-scoped browser expenses and packing items are copied into MongoDB when they are not already present. The original localStorage copies remain as backups. Older unowned browser data can still be explicitly reviewed and imported once; imports preserve the original keys. Planner records then synchronize through the API across devices.

## Tests and verification

Run the existing integration suite with:

```powershell
npm.cmd test
```

Set `MONGODB_TEST_URI` to a disposable MongoDB database whose name includes `test` to run the database-backed cases. The suite creates and drops a uniquely named test database; never point it at production or regular development data. Test mode raises the auth request limit so the suite can exercise many signups from one local address.

Check the server health at `http://localhost:3000/api/health`. The production build command is `npm.cmd run build`.
