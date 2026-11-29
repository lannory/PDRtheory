/**
 * Vercel Function serving the whole /api (vercel.json rewrites /api/* here).
 * The app and its database client live at module scope, so concurrent
 * requests on one Fluid Compute instance share them.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createApp } from '../server/app.ts'
import { configFromEnv } from '../server/config.ts'

const app = createApp(configFromEnv())

export default function handler(req: IncomingMessage, res: ServerResponse) {
  // The rewrite passes the original path as ?path=…; restore it for the router.
  const url = new URL(req.url ?? '/', 'http://localhost')
  const rest = url.searchParams.get('path')
  if (rest !== null) {
    url.searchParams.delete('path')
    req.url = `/api/${rest}${url.search}`
  }
  app(req, res)
}
