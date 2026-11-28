/**
 * Sync server entry point.
 *
 *   npm run server          # reads .env if present
 *
 * Environment:
 *   JWT_SECRET    required in production, ≥32 random bytes (e.g. `openssl rand -base64 48`)
 *   PORT          default 8787
 *   DB_FILE       default data/server/pdr.sqlite
 *   CORS_ORIGINS  comma-separated origins allowed to call the API, e.g. https://user.github.io
 *   TRUST_PROXY   1 when running behind a reverse proxy (client IP from X-Forwarded-For)
 *   STATIC_DIR    serve the built site from here too (e.g. dist), so one host serves both
 */
import crypto from 'node:crypto'
import http from 'node:http'
import { createApp } from './app.ts'
import { Db } from './db.ts'

const env = process.env
const production = env.NODE_ENV === 'production'

let jwtSecret = env.JWT_SECRET ?? ''
if (!jwtSecret) {
  if (production) {
    console.error('JWT_SECRET is not set.')
    process.exit(1)
  }
  jwtSecret = crypto.randomBytes(48).toString('base64')
  console.warn('JWT_SECRET is not set: using a random one (access tokens stop working after a restart, refresh still works).')
}

const port = Number(env.PORT ?? 8787)
const db = new Db(env.DB_FILE ?? 'data/server/pdr.sqlite')
const corsOrigins = (env.CORS_ORIGINS ?? (production ? '' : 'http://localhost:5173'))
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

const server = http.createServer(
  createApp({ db, jwtSecret, corsOrigins, trustProxy: env.TRUST_PROXY === '1', staticDir: env.STATIC_DIR || undefined }),
)
server.listen(port, () => console.log(`PDR sync server on http://localhost:${port}`))

const stop = () => server.close(() => (db.close(), process.exit(0)))
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
