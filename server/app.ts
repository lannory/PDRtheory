/**
 * HTTP API of the sync server (plain node:http, no framework).
 *
 *   POST /api/auth/register  { email, password }   → AuthResponse
 *   POST /api/auth/login     { email, password }   → AuthResponse
 *   POST /api/auth/refresh   { refreshToken }      → AuthResponse (token rotated)
 *   POST /api/auth/logout    { refreshToken }      → 204
 *   GET  /api/auth/me        Bearer                → { user }
 *   POST /api/sync           Bearer, SyncRequest   → SyncResponse
 *   GET  /api/health                               → { ok: true }
 *
 * Errors are JSON `{ error: "message" }`. Optionally serves the built site.
 */
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import type { AuthResponse } from '../src/sync/protocol.ts'
import { DUMMY_HASH, hashPassword, hashRefreshToken, Jwt, newRefreshToken, RateLimiter, verifyPassword } from './auth.ts'
import type { Db, UserRow } from './db.ts'
import { BadRequest, credentials, syncRequest } from './validate.ts'

export interface AppConfig {
  db: Db
  jwtSecret: string
  accessTtlSeconds?: number
  refreshTtlDays?: number
  /** Origins allowed to call the API from a browser (e.g. the GitHub Pages site). '*' = any. */
  corsOrigins?: string[]
  /** Take the client IP from X-Forwarded-For (behind a reverse proxy). */
  trustProxy?: boolean
  /** Directory with the built site (dist/) to serve next to the API. */
  staticDir?: string
  maxBodyBytes?: number
}

class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

type Req = http.IncomingMessage
type Res = http.ServerResponse

export function createApp(cfg: AppConfig): http.RequestListener {
  const { db } = cfg
  const jwt = new Jwt(cfg.jwtSecret, cfg.accessTtlSeconds ?? 15 * 60)
  const refreshTtlMs = (cfg.refreshTtlDays ?? 60) * 24 * 3600 * 1000
  const maxBody = cfg.maxBodyBytes ?? 25 * 1024 * 1024
  const origins = cfg.corsOrigins ?? []
  /** All login / register attempts from one address. */
  const perIp = new RateLimiter(30, 15 * 60 * 1000)
  /** Failed logins to one account (password guessing). */
  const perEmail = new RateLimiter(10, 15 * 60 * 1000)

  const clientIp = (req: Req) => (cfg.trustProxy && typeof req.headers['x-forwarded-for'] === 'string' ? req.headers['x-forwarded-for'].split(',')[0]!.trim() : req.socket.remoteAddress) ?? '?'

  async function issueTokens(user: Pick<UserRow, 'id' | 'email'>): Promise<AuthResponse> {
    const refresh = newRefreshToken()
    await db.addRefreshToken(refresh.hash, user.id, Date.now() + refreshTtlMs)
    return { accessToken: await jwt.sign(user.id), expiresIn: jwt.ttlSeconds, refreshToken: refresh.token, user: { id: user.id, email: user.email } }
  }

  async function authUser(req: Req): Promise<UserRow> {
    const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')
    const token = m ? await jwt.verify(m[1]!) : null
    const user = token ? await db.userById(token.userId) : null
    // A token older than the account was issued to a deleted account that had the same id.
    if (!user || token!.issuedAt < Math.floor(user.created_at / 1000)) throw new HttpError(401, 'Потрібно увійти.')
    return user
  }

  const tooMany = () => new HttpError(429, 'Забагато спроб. Спробуйте за кілька хвилин.')
  function limit(req: Req, email: string) {
    if (!perIp.hit(clientIp(req)) || perEmail.blocked(email)) throw tooMany()
  }

  const routes: Record<string, (req: Req, body: unknown) => Promise<unknown>> = {
    'GET /api/health': async () => ({ ok: true }),

    'POST /api/auth/register': async (req, body) => {
      const { email, password } = credentials(body)
      limit(req, email)
      const user = await db.createUser(email, await hashPassword(password))
      if (!user) throw new HttpError(409, 'Акаунт з таким email уже існує.')
      return issueTokens(user)
    },

    'POST /api/auth/login': async (req, body) => {
      const { email, password } = credentials(body)
      limit(req, email)
      const user = await db.userByEmail(email)
      const ok = await verifyPassword(password, user?.password_hash ?? DUMMY_HASH)
      if (!user || !ok) {
        perEmail.hit(email)
        throw new HttpError(401, 'Невірний email або пароль.')
      }
      perEmail.reset(email)
      return issueTokens(user)
    },

    'POST /api/auth/refresh': async (_req, body) => {
      const token = (body as { refreshToken?: unknown } | null)?.refreshToken
      const userId = typeof token === 'string' ? await db.takeRefreshToken(hashRefreshToken(token)) : null
      const user = userId ? await db.userById(userId) : null
      if (!user) throw new HttpError(401, 'Сесія завершилась. Увійдіть знову.')
      return issueTokens(user)
    },

    'POST /api/auth/logout': async (_req, body) => {
      const token = (body as { refreshToken?: unknown } | null)?.refreshToken
      if (typeof token === 'string') await db.deleteRefreshToken(hashRefreshToken(token))
      return null
    },

    'GET /api/auth/me': async (req) => {
      const user = await authUser(req)
      return { user: { id: user.id, email: user.email } }
    },

    'POST /api/sync': async (req, body) => {
      const user = await authUser(req)
      return db.sync(user.id, syncRequest(body))
    },
  }

  return (req, res) => {
    void handle(req, res).catch((e: unknown) => {
      console.error(e)
      if (!res.headersSent) send(res, 500, { error: 'Помилка сервера.' })
      else res.destroy()
    })
  }

  async function handle(req: Req, res: Res) {
    const url = new URL(req.url ?? '/', 'http://localhost')
    cors(req, res)
    if (!url.pathname.startsWith('/api/')) {
      if (cfg.staticDir && (req.method === 'GET' || req.method === 'HEAD')) return serveStatic(cfg.staticDir, url.pathname, res)
      return send(res, 404, { error: 'Not found' })
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204).end()
      return
    }
    const route = routes[`${req.method} ${url.pathname}`]
    if (!route) return send(res, 404, { error: 'Not found' })
    try {
      const body = req.method === 'POST' ? await readJson(req, maxBody) : undefined
      const out = await route(req, body)
      if (out === null) res.writeHead(204).end()
      else send(res, 200, out)
    } catch (e) {
      if (e instanceof HttpError) send(res, e.status, { error: e.message })
      else if (e instanceof BadRequest) send(res, 400, { error: e.message })
      else throw e
    }
  }

  function cors(req: Req, res: Res) {
    const origin = req.headers.origin
    if (!origin) return
    if (origins.includes('*') || origins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Vary', 'Origin')
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type')
      res.setHeader('Access-Control-Max-Age', '86400')
    }
  }
}

function send(res: Res, status: number, body: unknown) {
  const text = JSON.stringify(body)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(text)
}

async function readJson(req: Req, max: number): Promise<unknown> {
  if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw new HttpError(415, 'Очікується application/json.')
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > max) throw new HttpError(413, 'Запит завеликий.')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, 'Тіло запиту не є коректним JSON.')
  }
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

function serveStatic(root: string, pathname: string, res: Res) {
  const base = path.resolve(root)
  let file = path.resolve(base, '.' + decodeURIComponent(pathname))
  if (file !== base && !file.startsWith(base + path.sep)) return send(res, 404, { error: 'Not found' })
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html')
  if (!fs.existsSync(file)) return send(res, 404, { error: 'Not found' })
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' })
  fs.createReadStream(file).pipe(res)
}
