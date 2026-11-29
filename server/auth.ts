/**
 * Credentials and tokens.
 *
 * - Passwords: scrypt (node:crypto) with a random salt per user.
 * - Access token: a short-lived JWT (HS256), sent as `Authorization: Bearer`.
 * - Refresh token: a random opaque string, stored only as a SHA-256 hash and
 *   rotated on every use, so a stolen copy stops working once either side uses it.
 */
import crypto from 'node:crypto'
import { promisify } from 'node:util'
import { jwtVerify, SignJWT } from 'jose'

const scrypt = promisify(crypto.scrypt) as (pw: string, salt: Buffer, keylen: number, opts: crypto.ScryptOptions) => Promise<Buffer>
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 }

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16)
  const hash = await scrypt(password.normalize('NFKC'), salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p })
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), hash.toString('base64')].join('$')
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [kind, n, r, p, salt, hash] = stored.split('$')
  if (kind !== 'scrypt' || !salt || !hash) return false
  const expected = Buffer.from(hash, 'base64')
  const actual = await scrypt(password.normalize('NFKC'), Buffer.from(salt, 'base64'), expected.length, { N: Number(n), r: Number(r), p: Number(p) })
  return crypto.timingSafeEqual(actual, expected)
}

/** A real hash to compare against when the email is unknown (same timing as a wrong password). */
export const DUMMY_HASH = await hashPassword(crypto.randomBytes(16).toString('hex'))

export function newRefreshToken(): { token: string; hash: string } {
  const token = crypto.randomBytes(32).toString('base64url')
  return { token, hash: hashRefreshToken(token) }
}

export const hashRefreshToken = (token: string): string => crypto.createHash('sha256').update(token).digest('hex')

const ISSUER = 'pdr-exam'
const AUDIENCE = 'pdr-exam-api'

export class Jwt {
  private key: Uint8Array
  readonly ttlSeconds: number

  constructor(secret: string, ttlSeconds: number) {
    if (Buffer.byteLength(secret) < 32) throw new Error('JWT_SECRET must be at least 32 bytes')
    this.key = new TextEncoder().encode(secret)
    this.ttlSeconds = ttlSeconds
  }

  sign(userId: number): Promise<string> {
    return new SignJWT({})
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(String(userId))
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${this.ttlSeconds}s`)
      .sign(this.key)
  }

  /** User id and issue time (s) from a valid token, or null (bad signature, expired, wrong issuer/audience/alg). */
  async verify(token: string): Promise<{ userId: number; issuedAt: number } | null> {
    try {
      const { payload } = await jwtVerify(token, this.key, { issuer: ISSUER, audience: AUDIENCE, algorithms: ['HS256'], requiredClaims: ['iat'] })
      const id = Number(payload.sub)
      return Number.isSafeInteger(id) && id > 0 ? { userId: id, issuedAt: payload.iat! } : null
    } catch {
      return null
    }
  }
}

/** Fixed-window attempt counter (login / register brute-force protection). In memory. */
export class RateLimiter {
  private hits = new Map<string, { count: number; resetAt: number }>()
  private limit: number
  private windowMs: number

  constructor(limit: number, windowMs: number) {
    this.limit = limit
    this.windowMs = windowMs
  }

  /** Counts an attempt; false when the key is over the limit. */
  hit(key: string, now = Date.now()): boolean {
    if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (v.resetAt <= now) this.hits.delete(k)
    const cur = this.hits.get(key)
    if (!cur || cur.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + this.windowMs })
      return true
    }
    cur.count++
    return cur.count <= this.limit
  }

  /** Over the limit already (without counting a new attempt). */
  blocked(key: string, now = Date.now()): boolean {
    const cur = this.hits.get(key)
    return !!cur && cur.resetAt > now && cur.count >= this.limit
  }

  reset(key: string) {
    this.hits.delete(key)
  }
}
