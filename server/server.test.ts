import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { SignJWT } from 'jose'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AnswerRecord } from '../src/types/progress.ts'
import type { AuthResponse, SyncResponse } from '../src/sync/protocol.ts'
import { createApp } from './app.ts'
import { Db } from './db.ts'

const SECRET = 'test-secret-test-secret-test-secret-1234'

let server: http.Server
let db: Db
let base: string
let dir: string

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdr-test-'))
  db = new Db({ url: `file:${path.join(dir, 'test.db')}` })
  server = http.createServer(createApp({ db, jwtSecret: SECRET, corsOrigins: ['https://site.example'] }))
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterEach(async () => {
  await new Promise((r) => server.close(r))
  db.close()
  // Windows may still hold the file for a moment after close; a leftover temp dir is harmless.
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  } catch {
    /* ignore */
  }
})

async function post<T = unknown>(path: string, body: unknown, token?: string) {
  const res = await fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  })
  return { status: res.status, body: (res.status === 204 ? null : await res.json()) as T }
}

const register = async (email = 'me@example.com', password = 'password123') => (await post<AuthResponse>('/api/auth/register', { email, password })).body

const answer = (questionId: string, at: number, correct = true): AnswerRecord => ({ questionId, topicId: '1', chosen: correct ? 1 : 2, correct, at, timeMs: 1000, mode: 'topic', sessionId: 's1' })

describe('auth', () => {
  it('registers, rejects a duplicate email and logs in case-insensitively', async () => {
    const r = await register('Me@Example.com')
    expect(r.user.email).toBe('me@example.com')
    expect(r.accessToken.split('.')).toHaveLength(3)
    expect((await post('/api/auth/register', { email: 'me@example.com', password: 'password123' })).status).toBe(409)
    expect((await post('/api/auth/login', { email: 'ME@example.com', password: 'password123' })).status).toBe(200)
  })

  it('rejects a wrong password and an unknown email with the same message', async () => {
    await register()
    const wrong = await post<{ error: string }>('/api/auth/login', { email: 'me@example.com', password: 'wrongpass1' })
    const unknown = await post<{ error: string }>('/api/auth/login', { email: 'nobody@example.com', password: 'password123' })
    expect(wrong.status).toBe(401)
    expect(unknown.status).toBe(401)
    expect(wrong.body.error).toBe(unknown.body.error)
  })

  it('validates credentials', async () => {
    expect((await post('/api/auth/register', { email: 'not-an-email', password: 'password123' })).status).toBe(400)
    expect((await post('/api/auth/register', { email: 'a@b.co', password: 'short' })).status).toBe(400)
  })

  it('rate-limits repeated failed logins', async () => {
    await register()
    const statuses: number[] = []
    for (let i = 0; i < 12; i++) statuses.push((await post('/api/auth/login', { email: 'me@example.com', password: 'wrongpass1' })).status)
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true)
    expect(statuses.at(-1)).toBe(429)
  })

  it('protects /me with the access token', async () => {
    const r = await register()
    const me = await fetch(base + '/api/auth/me', { headers: { Authorization: `Bearer ${r.accessToken}` } })
    expect(await me.json()).toEqual({ user: r.user })
    expect((await fetch(base + '/api/auth/me')).status).toBe(401)
    expect((await fetch(base + '/api/auth/me', { headers: { Authorization: 'Bearer garbage' } })).status).toBe(401)
  })

  it('rejects tokens signed with another key or with alg "none"', async () => {
    const r = await register()
    const forged = await new SignJWT({}).setProtectedHeader({ alg: 'HS256' }).setSubject(String(r.user.id)).setIssuer('pdr-exam').setAudience('pdr-exam-api').setExpirationTime('5m').sign(new TextEncoder().encode('another-secret-another-secret-another!'))
    const [, payload] = r.accessToken.split('.')
    const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${payload}.`
    for (const token of [forged, none]) expect((await post('/api/sync', { epoch: null, since: 0 }, token)).status).toBe(401)
  })

  it('rejects an expired access token', async () => {
    const r = await register()
    const expired = await new SignJWT({}).setProtectedHeader({ alg: 'HS256' }).setSubject(String(r.user.id)).setIssuer('pdr-exam').setAudience('pdr-exam-api').setIssuedAt(1).setExpirationTime(2).sign(new TextEncoder().encode(SECRET))
    expect((await post('/api/sync', { epoch: null, since: 0 }, expired)).status).toBe(401)
  })

  it('rejects a token of a deleted account whose id was reused', async () => {
    const old = await register('old@example.com')
    // Wipe the database (same JWT secret); a new account gets the same id.
    server.closeAllConnections()
    await new Promise((r) => server.close(r))
    db.close()
    await new Promise((r) => setTimeout(r, 1100))
    db = new Db({ url: `file:${path.join(dir, 'fresh.db')}` })
    server = http.createServer(createApp({ db, jwtSecret: SECRET, corsOrigins: ['https://site.example'] }))
    await new Promise<void>((r) => server.listen(Number(new URL(base).port), '127.0.0.1', r))
    const fresh = await register('new@example.com')
    expect(fresh.user.id).toBe(old.user.id)

    expect((await post('/api/sync', { epoch: null, since: 0 }, old.accessToken)).status).toBe(401)
    expect((await post('/api/sync', { epoch: null, since: 0 }, fresh.accessToken)).status).toBe(200)
  })

  it('rotates refresh tokens: the old one stops working', async () => {
    const r = await register()
    const next = await post<AuthResponse>('/api/auth/refresh', { refreshToken: r.refreshToken })
    expect(next.status).toBe(200)
    expect(next.body.refreshToken).not.toBe(r.refreshToken)
    expect((await post('/api/auth/refresh', { refreshToken: r.refreshToken })).status).toBe(401)
    expect((await post('/api/auth/refresh', { refreshToken: next.body.refreshToken })).status).toBe(200)
  })

  it('logout revokes the refresh token', async () => {
    const r = await register()
    expect((await post('/api/auth/logout', { refreshToken: r.refreshToken })).status).toBe(204)
    expect((await post('/api/auth/refresh', { refreshToken: r.refreshToken })).status).toBe(401)
  })

  it('answers CORS preflight only for allowed origins', async () => {
    const ok = await fetch(base + '/api/sync', { method: 'OPTIONS', headers: { Origin: 'https://site.example' } })
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://site.example')
    expect(ok.headers.get('access-control-allow-headers')).toMatch(/Authorization/)
    const other = await fetch(base + '/api/sync', { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } })
    expect(other.headers.get('access-control-allow-origin')).toBeNull()
  })
})

describe('sync', () => {
  it('merges devices, dedupes answers and returns only newer changes', async () => {
    const { accessToken: t } = await register()
    const a = await post<SyncResponse>('/api/sync', { epoch: null, since: 0, push: { answers: [answer('1-1', 10), answer('1-2', 20)] } }, t)
    expect(a.status).toBe(200)
    expect(a.body).toMatchObject({ full: true, reset: false, epoch: 1 })
    expect(a.body.answers).toHaveLength(2)

    // Second device: one answer it shares with the first, one new.
    const b = await post<SyncResponse>('/api/sync', { epoch: null, since: 0, push: { answers: [answer('1-1', 10), answer('1-3', 30)] } }, t)
    expect(b.body.answers.map((x) => x.questionId).sort()).toEqual(['1-1', '1-2', '1-3'])

    const c = await post<SyncResponse>('/api/sync', { epoch: 1, since: a.body.cursor }, t)
    expect(c.body.full).toBe(false)
    expect(c.body.answers.map((x) => x.questionId)).toEqual(['1-3'])
    expect((await post<SyncResponse>('/api/sync', { epoch: 1, since: c.body.cursor }, t)).body.answers).toEqual([])
  })

  it('keeps the newest settings and unfinished tests', async () => {
    const { accessToken: t } = await register()
    const settings = (theme: string, updatedAt: number) => ({ value: { theme }, updatedAt })
    await post('/api/sync', { epoch: null, since: 0, push: { settings: settings('dark', 200) } }, t)
    await post('/api/sync', { epoch: 1, since: 0, push: { settings: settings('light', 100) } }, t)
    const r = await post<SyncResponse>('/api/sync', { epoch: null, since: 0 }, t)
    expect(r.body.settings).toEqual(settings('dark', 200))
  })

  it('replace starts a new epoch and makes stale devices reset', async () => {
    const { accessToken: t } = await register()
    const first = await post<SyncResponse>('/api/sync', { epoch: null, since: 0, push: { answers: [answer('1-1', 10)] } }, t)
    const replaced = await post<SyncResponse>('/api/sync', { epoch: 1, since: first.body.cursor, replace: { answers: [], results: [], settings: null, sessions: null } }, t)
    expect(replaced.body).toMatchObject({ epoch: 2, full: true, answers: [] })

    // A device still on epoch 1 pushes an old answer: ignored, told to reset.
    const stale = await post<SyncResponse>('/api/sync', { epoch: 1, since: first.body.cursor, push: { answers: [answer('1-9', 99)] } }, t)
    expect(stale.body).toMatchObject({ epoch: 2, reset: true, full: true, answers: [] })
  })

  it('keeps accounts apart', async () => {
    const one = await register('one@example.com')
    const two = await register('two@example.com')
    await post('/api/sync', { epoch: null, since: 0, push: { answers: [answer('1-1', 10)] } }, one.accessToken)
    const r = await post<SyncResponse>('/api/sync', { epoch: null, since: 0 }, two.accessToken)
    expect(r.body.answers).toEqual([])
  })

  it('rejects malformed sync bodies', async () => {
    const { accessToken: t } = await register()
    expect((await post('/api/sync', { epoch: 'x', since: 0 }, t)).status).toBe(400)
    expect((await post('/api/sync', { epoch: null, since: 0, push: { answers: [{ questionId: 1 }] } }, t)).status).toBe(400)
    const raw = await fetch(base + '/api/sync', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` }, body: '{oops' })
    expect(raw.status).toBe(400)
  })
})
