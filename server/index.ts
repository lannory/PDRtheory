/**
 * Standalone sync server (development or self-hosting; on Vercel see api/).
 *
 *   npm run server          # reads .env if present
 *
 * Environment: see server/config.ts, plus
 *   PORT          default 8787
 *   STATIC_DIR    serve the built site from here too (e.g. dist), so one host serves both
 */
import http from 'node:http'
import { createApp } from './app.ts'
import { configFromEnv } from './config.ts'

const cfg = configFromEnv()
const port = Number(process.env.PORT ?? 8787)

const server = http.createServer(createApp(cfg))
server.listen(port, () => console.log(`PDR sync server on http://localhost:${port}`))

const stop = () => server.close(() => (cfg.db.close(), process.exit(0)))
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
