/**
 * Client of the sync server: login / registration and authorised requests.
 *
 * The access token (JWT, ~15 min) lives only in memory; the refresh token is
 * kept in localStorage so the login survives reloads. A 401 triggers one
 * refresh (the server rotates the refresh token) and a retry.
 */
import type { AuthResponse, AuthUser } from './protocol.ts'
import { browserKv, type KeyValue } from './outbox.ts'

/** Base URL of the sync server; empty = same origin (dev: Vite proxies /api). */
export const API_BASE = ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(/\/+$/, '')

export class ApiError extends Error {
  /** HTTP status; 0 = no connection. */
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** The refresh token was rejected: the user has to log in again. */
export class SessionExpired extends ApiError {
  constructor() {
    super(401, 'Сесія завершилась. Увійдіть знову.')
  }
}

interface Stored {
  user: AuthUser
  /** null after the session expired (the user is remembered to offer logging in again). */
  refreshToken: string | null
}

type Fetch = typeof fetch

export class AuthClient {
  private base: string
  private kv: KeyValue
  private fetchFn: Fetch
  private key = 'pdr-auth'
  private access: { token: string; expiresAt: number } | null = null
  private refreshing: Promise<void> | null = null

  constructor(base = API_BASE, kv: KeyValue = browserKv, fetchFn: Fetch = (...a) => fetch(...a)) {
    this.base = base
    this.kv = kv
    this.fetchFn = fetchFn
  }

  private stored(): Stored | null {
    try {
      return JSON.parse(this.kv.get(this.key) ?? 'null') as Stored | null
    } catch {
      return null
    }
  }

  private store(s: Stored | null) {
    if (s) this.kv.set(this.key, JSON.stringify(s))
    else this.kv.remove(this.key)
  }

  /** The account this device is (or was, if expired) logged in to. */
  get user(): AuthUser | null {
    return this.stored()?.user ?? null
  }

  get loggedIn(): boolean {
    return !!this.stored()?.refreshToken
  }

  private async call<T>(path: string, init: RequestInit): Promise<T> {
    let res: Response
    try {
      res = await this.fetchFn(this.base + path, init)
    } catch {
      throw new ApiError(0, "Немає з'єднання з сервером синхронізації.")
    }
    if (res.status === 204) return undefined as T
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    if (!res.ok) throw new ApiError(res.status, body?.error ?? `Помилка сервера (${res.status}).`)
    return body as T
  }

  private post<T>(path: string, body: unknown, headers: Record<string, string> = {}, keepalive = false): Promise<T> {
    return this.call<T>(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), keepalive })
  }

  private accept(r: AuthResponse) {
    this.access = { token: r.accessToken, expiresAt: Date.now() + (r.expiresIn - 30) * 1000 }
    this.store({ user: r.user, refreshToken: r.refreshToken })
    return r.user
  }

  async health(): Promise<boolean> {
    try {
      await this.call('/api/health', { method: 'GET' })
      return true
    } catch {
      return false
    }
  }

  async login(email: string, password: string): Promise<AuthUser> {
    return this.accept(await this.post<AuthResponse>('/api/auth/login', { email, password }))
  }

  async register(email: string, password: string): Promise<AuthUser> {
    return this.accept(await this.post<AuthResponse>('/api/auth/register', { email, password }))
  }

  /** Forgets the login here and revokes the refresh token on the server (best effort). */
  async logout(): Promise<void> {
    const token = this.stored()?.refreshToken
    this.access = null
    this.store(null)
    if (token) await this.post('/api/auth/logout', { refreshToken: token }).catch(() => {})
  }

  private refresh(): Promise<void> {
    this.refreshing ??= this.doRefresh().finally(() => (this.refreshing = null))
    return this.refreshing
  }

  private async doRefresh(retried = false): Promise<void> {
    const s = this.stored()
    if (!s?.refreshToken) throw new SessionExpired()
    try {
      this.accept(await this.post<AuthResponse>('/api/auth/refresh', { refreshToken: s.refreshToken }))
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 401) throw e
      // Another tab may have rotated the token a moment ago: use the new one.
      if (!retried && this.stored()?.refreshToken !== s.refreshToken) return this.doRefresh(true)
      this.access = null
      this.store({ user: s.user, refreshToken: null })
      throw new SessionExpired()
    }
  }

  /** POST with the access token; refreshes it when needed. */
  async request<T>(path: string, body: unknown, opts: { keepalive?: boolean } = {}): Promise<T> {
    if (!this.access || this.access.expiresAt <= Date.now()) await this.refresh()
    try {
      return await this.post<T>(path, body, { Authorization: `Bearer ${this.access!.token}` }, opts.keepalive)
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 401) throw e
      await this.refresh()
      return this.post<T>(path, body, { Authorization: `Bearer ${this.access!.token}` }, opts.keepalive)
    }
  }
}
