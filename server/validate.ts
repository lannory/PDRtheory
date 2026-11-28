/** Shape checks for request bodies (the server stores progress as given, so it checks it first). */
import type { SyncData, SyncRequest } from '../src/sync/protocol.ts'

export class BadRequest extends Error {}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isStr = (v: unknown, max = 200): v is string => typeof v === 'string' && v.length > 0 && v.length <= max
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

const MAX_ITEMS = 200_000

function isAnswer(a: unknown): boolean {
  return isObj(a) && isStr(a.questionId) && isStr(a.topicId) && isStr(a.sessionId) && isStr(a.mode, 20) && isNum(a.chosen) && typeof a.correct === 'boolean' && isNum(a.at) && isNum(a.timeMs)
}

function isResult(r: unknown): boolean {
  return isObj(r) && isStr(r.id) && isStr(r.mode, 20) && isNum(r.finishedAt) && Array.isArray(r.questionIds) && isObj(r.answers)
}

function isSession(s: unknown): boolean {
  return isObj(s) && isStr(s.id) && isStr(s.mode, 20) && Array.isArray(s.questionIds) && isObj(s.answers)
}

function register(v: unknown, what: string, valueOk: (x: unknown) => boolean) {
  if (v === undefined || v === null) return
  if (!isObj(v) || !isNum(v.updatedAt) || !valueOk(v.value)) throw new BadRequest(`invalid ${what}`)
}

function syncData(d: unknown, what: string): asserts d is Partial<SyncData> {
  if (!isObj(d)) throw new BadRequest(`invalid ${what}`)
  if (d.answers !== undefined && (!Array.isArray(d.answers) || d.answers.length > MAX_ITEMS || !d.answers.every(isAnswer))) throw new BadRequest(`invalid ${what}.answers`)
  if (d.results !== undefined && (!Array.isArray(d.results) || d.results.length > MAX_ITEMS || !d.results.every(isResult))) throw new BadRequest(`invalid ${what}.results`)
  register(d.settings, `${what}.settings`, isObj)
  register(d.sessions, `${what}.sessions`, (v) => isObj(v) && (v.session === null || isSession(v.session)) && Array.isArray(v.paused) && v.paused.every(isSession))
}

export function syncRequest(body: unknown): SyncRequest {
  if (!isObj(body)) throw new BadRequest('body must be an object')
  const { epoch, since, push, replace } = body
  if (epoch !== null && !(Number.isSafeInteger(epoch) && (epoch as number) > 0)) throw new BadRequest('invalid epoch')
  if (!Number.isSafeInteger(since) || (since as number) < 0) throw new BadRequest('invalid since')
  if (push !== undefined) syncData(push, 'push')
  if (replace !== undefined) {
    syncData(replace, 'replace')
    const r = replace as Partial<SyncData>
    return { epoch: epoch as number | null, since: since as number, replace: { answers: r.answers ?? [], results: r.results ?? [], settings: r.settings ?? null, sessions: r.sessions ?? null } }
  }
  return { epoch: epoch as number | null, since: since as number, push: push as Partial<SyncData> | undefined }
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function credentials(body: unknown): { email: string; password: string } {
  if (!isObj(body)) throw new BadRequest('body must be an object')
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  const password = typeof body.password === 'string' ? body.password : ''
  if (!EMAIL.test(email) || email.length > 254) throw new BadRequest('Невірний email.')
  if (password.length < 8) throw new BadRequest('Пароль має бути не коротший за 8 символів.')
  if (password.length > 200) throw new BadRequest('Пароль задовгий.')
  return { email, password }
}
