/**
 * Pure merge of progress arriving from the server into the local copy.
 *
 * - answers: union (dedupe by answerKey); stats of the touched questions are
 *   recomputed from their full answer history, so the order devices answered
 *   in does not matter.
 * - results: union by id.
 * - settings, unfinished tests: last write wins (Register.updatedAt).
 * - an unfinished test that already has a result was finished on another device.
 */
import { applyAnswer } from '../progress/progress.ts'
import { DEFAULT_SETTINGS, type AnswerRecord, type QuestionStat, type SessionResult, type Settings } from '../types/progress.ts'
import type { ProgressSnapshot } from '../storage/StorageAdapter.ts'
import { answerKey, type SyncData } from './protocol.ts'

/** When this device last changed its settings / unfinished tests (ms; 0 = never). */
export interface RegisterClock {
  settingsAt: number
  sessionsAt: number
}

/** What changed, so the local store can be updated without rewriting everything. */
export interface MergeDelta {
  answers: AnswerRecord[]
  /** Stats of the questions the new answers belong to. */
  stats: QuestionStat[]
  results: SessionResult[]
  settings: boolean
  sessions: boolean
  /** Everything changed (account reset elsewhere): rewrite the local store. */
  all: boolean
}

export interface MergeOutcome {
  snapshot: ProgressSnapshot
  clock: RegisterClock
  /** false when the remote data brought nothing new (nothing to write). */
  changed: boolean
  delta: MergeDelta
}

const byTime = (a: AnswerRecord, b: AnswerRecord) => a.at - b.at

/** Stat of a question rebuilt from its answers (oldest first). */
export function statFromAnswers(questionId: string, answers: AnswerRecord[], settings: Pick<Settings, 'mistakesStreakToClear'>): QuestionStat | undefined {
  let stat: QuestionStat | undefined
  for (const a of answers) stat = applyAnswer(stat, questionId, a.correct, a.at, settings)
  return stat
}

function recomputeStats(stats: QuestionStat[], answers: AnswerRecord[], questionIds: Set<string>, settings: Settings): QuestionStat[] {
  const history = new Map<string, AnswerRecord[]>()
  for (const a of answers) if (questionIds.has(a.questionId)) (history.get(a.questionId) ?? history.set(a.questionId, []).get(a.questionId)!).push(a)
  const out = new Map(stats.map((s) => [s.questionId, s]))
  for (const [qid, list] of history) {
    const s = statFromAnswers(qid, list.sort(byTime), settings)
    if (s) out.set(qid, s)
  }
  return [...out.values()]
}

/** Drops unfinished tests that have a result (finished elsewhere). */
function dropFinished(snapshot: ProgressSnapshot): boolean {
  const done = new Set(snapshot.results.map((r) => r.id))
  let changed = false
  if (snapshot.session && done.has(snapshot.session.id)) {
    snapshot.session = null
    changed = true
  }
  const paused = snapshot.paused.filter((s) => !done.has(s.id))
  if (paused.length !== snapshot.paused.length) {
    snapshot.paused = paused
    changed = true
  }
  return changed
}

export function mergeRemote(local: ProgressSnapshot, remote: SyncData, clock: RegisterClock): MergeOutcome {
  const snapshot: ProgressSnapshot = { ...local }
  const next = { ...clock }
  const delta: MergeDelta = { answers: [], stats: [], results: [], settings: false, sessions: false, all: false }

  if (remote.settings && remote.settings.updatedAt > clock.settingsAt) {
    snapshot.settings = { ...DEFAULT_SETTINGS, ...remote.settings.value }
    next.settingsAt = remote.settings.updatedAt
    delta.settings = true
  }
  if (remote.sessions && remote.sessions.updatedAt > clock.sessionsAt) {
    snapshot.session = remote.sessions.value.session
    snapshot.paused = remote.sessions.value.paused
    next.sessionsAt = remote.sessions.updatedAt
    delta.sessions = true
  }

  const known = new Set(local.answers.map(answerKey))
  const fresh: AnswerRecord[] = []
  for (const a of remote.answers) {
    const k = answerKey(a)
    if (known.has(k)) continue
    known.add(k)
    fresh.push(a)
  }
  if (fresh.length) {
    snapshot.answers = [...local.answers, ...fresh].sort(byTime)
    const settings = { ...DEFAULT_SETTINGS, ...(snapshot.settings ?? {}) }
    const touched = new Set(fresh.map((a) => a.questionId))
    snapshot.stats = recomputeStats(local.stats, snapshot.answers, touched, settings)
    delta.answers = fresh
    delta.stats = snapshot.stats.filter((s) => touched.has(s.questionId))
  }

  const haveResult = new Set(local.results.map((r) => r.id))
  const newResults = remote.results.filter((r) => !haveResult.has(r.id) && (haveResult.add(r.id), true))
  if (newResults.length) {
    snapshot.results = [...local.results, ...newResults].sort((a: SessionResult, b: SessionResult) => a.finishedAt - b.finishedAt)
    delta.results = newResults
  }

  if (dropFinished(snapshot)) delta.sessions = true
  const changed = delta.settings || delta.sessions || delta.answers.length > 0 || delta.results.length > 0
  return { snapshot, clock: next, changed, delta }
}

/** The account was reset / replaced on another device: its data becomes the local data. */
export function snapshotFromRemote(remote: SyncData, localSettings: Settings | null): MergeOutcome {
  const settings = remote.settings ? { ...DEFAULT_SETTINGS, ...remote.settings.value } : localSettings
  const answers = [...remote.answers].sort(byTime)
  const snapshot: ProgressSnapshot = {
    settings,
    answers,
    stats: recomputeStats([], answers, new Set(answers.map((a) => a.questionId)), { ...DEFAULT_SETTINGS, ...(settings ?? {}) }),
    results: [...remote.results].sort((a, b) => a.finishedAt - b.finishedAt),
    session: remote.sessions?.value.session ?? null,
    paused: remote.sessions?.value.paused ?? [],
  }
  dropFinished(snapshot)
  return {
    snapshot,
    clock: { settingsAt: remote.settings?.updatedAt ?? 0, sessionsAt: remote.sessions?.updatedAt ?? 0 },
    changed: true,
    delta: { answers: [], stats: [], results: [], settings: true, sessions: true, all: true },
  }
}
