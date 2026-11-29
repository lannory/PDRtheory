/**
 * Server settings from environment variables (shared by the standalone
 * server and the Vercel function).
 *
 *   JWT_SECRET           ≥32 random bytes; required in production
 *   TURSO_DATABASE_URL   libsql://… (Turso, set by the Vercel integration)
 *   TURSO_AUTH_TOKEN
 *   DB_URL               any libsql URL instead, e.g. file:data/server/pdr.sqlite (default locally)
 *   CORS_ORIGINS         comma-separated origins allowed to call the API from another site
 *   TRUST_PROXY          1 = client IP from X-Forwarded-For (always on for Vercel)
 */
import crypto from 'node:crypto'
import type { AppConfig } from './app.ts'
import { Db } from './db.ts'

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const onVercel = !!env.VERCEL
  const production = env.NODE_ENV === 'production' || env.VERCEL_ENV === 'production' || env.VERCEL_ENV === 'preview'

  let jwtSecret = env.JWT_SECRET ?? ''
  if (!jwtSecret) {
    if (production) throw new Error('JWT_SECRET is not set')
    jwtSecret = crypto.randomBytes(48).toString('base64')
    console.warn('JWT_SECRET is not set: using a random one (access tokens stop working after a restart, refresh still works).')
  }

  const url = env.TURSO_DATABASE_URL || env.DB_URL || (onVercel ? '' : 'file:data/server/pdr.sqlite')
  // A file on Vercel would vanish with the function instance.
  if (!url) throw new Error('TURSO_DATABASE_URL (or DB_URL) is not set')

  return {
    db: new Db({ url, authToken: env.TURSO_AUTH_TOKEN || undefined }),
    jwtSecret,
    corsOrigins: (env.CORS_ORIGINS ?? (production ? '' : 'http://localhost:5173'))
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    trustProxy: onVercel || env.TRUST_PROXY === '1',
    staticDir: env.STATIC_DIR || undefined,
  }
}
