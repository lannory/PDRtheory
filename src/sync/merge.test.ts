import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type AnswerRecord, type Session } from '../types/progress.ts'
import type { ProgressSnapshot } from '../storage/StorageAdapter.ts'
import { mergeRemote, snapshotFromRemote, statFromAnswers } from './merge.ts'
import type { SyncData } from './protocol.ts'

const ans = (questionId: string, at: number, correct: boolean): AnswerRecord => ({ questionId, topicId: '1', chosen: correct ? 1 : 2, correct, at, timeMs: 0, mode: 'topic', sessionId: 's' })
const empty = (): ProgressSnapshot => ({ settings: null, answers: [], stats: [], results: [], session: null, paused: [] })
const remote = (d: Partial<SyncData>): SyncData => ({ answers: [], results: [], settings: null, sessions: null, ...d })
const session = (id: string, updatedAt = 1): Session => ({ id, mode: 'topic', topicId: '1', questionIds: ['1-1'], answers: {}, current: 0, startedAt: 0, updatedAt, activeMs: 0 })
const clock = { settingsAt: 0, sessionsAt: 0 }

describe('mergeRemote', () => {
  it('adds unknown answers and rebuilds the stat in time order', () => {
    // Locally: correct at t=30. Another device: wrong at t=10, correct at t=20.
    const local: ProgressSnapshot = { ...empty(), answers: [ans('q', 30, true)], stats: [statFromAnswers('q', [ans('q', 30, true)], DEFAULT_SETTINGS)!] }
    const out = mergeRemote(local, remote({ answers: [ans('q', 10, false), ans('q', 20, true), ans('q', 30, true)] }), clock)
    expect(out.changed).toBe(true)
    expect(out.snapshot.answers.map((a) => a.at)).toEqual([10, 20, 30])
    expect(out.delta.answers).toHaveLength(2)
    // wrong, then 2 correct in a row → out of the mistakes list (streak to clear = 2)
    expect(out.snapshot.stats).toEqual([{ questionId: 'q', seen: 3, wrong: 1, lastSeenAt: 30, lastWrongAt: 10, streak: 2, inMistakes: false }])
  })

  it('reports no change for an echo of local data', () => {
    const local: ProgressSnapshot = { ...empty(), answers: [ans('q', 1, true)], settings: DEFAULT_SETTINGS }
    const out = mergeRemote(local, remote({ answers: [ans('q', 1, true)], settings: { value: DEFAULT_SETTINGS, updatedAt: 5 } }), { settingsAt: 5, sessionsAt: 0 })
    expect(out.changed).toBe(false)
  })

  it('takes newer settings and unfinished tests, keeps older ones local', () => {
    const local: ProgressSnapshot = { ...empty(), settings: { ...DEFAULT_SETTINGS, theme: 'light' }, session: session('a') }
    const newer = mergeRemote(local, remote({ settings: { value: { ...DEFAULT_SETTINGS, theme: 'dark' }, updatedAt: 20 }, sessions: { value: { session: null, paused: [session('b')] }, updatedAt: 20 } }), { settingsAt: 10, sessionsAt: 10 })
    expect(newer.snapshot.settings?.theme).toBe('dark')
    expect(newer.snapshot.session).toBeNull()
    expect(newer.snapshot.paused.map((s) => s.id)).toEqual(['b'])
    expect(newer.clock).toEqual({ settingsAt: 20, sessionsAt: 20 })

    const older = mergeRemote(local, remote({ settings: { value: { ...DEFAULT_SETTINGS, theme: 'dark' }, updatedAt: 5 } }), { settingsAt: 10, sessionsAt: 10 })
    expect(older.changed).toBe(false)
    expect(older.snapshot.settings?.theme).toBe('light')
  })

  it('drops an unfinished test that was finished on another device', () => {
    const local: ProgressSnapshot = { ...empty(), session: session('a'), paused: [session('b')] }
    const result = { id: 'b', mode: 'topic' as const, startedAt: 0, finishedAt: 5, durationMs: 5, questionIds: ['1-1'], answers: {}, total: 1, correct: 1, wrong: 0 }
    const out = mergeRemote(local, remote({ results: [result] }), clock)
    expect(out.snapshot.results).toEqual([result])
    expect(out.snapshot.session?.id).toBe('a')
    expect(out.snapshot.paused).toEqual([])
    expect(out.delta.sessions).toBe(true)
  })
})

describe('snapshotFromRemote', () => {
  it('replaces local data and keeps local settings when the account has none', () => {
    const out = snapshotFromRemote(remote({ answers: [ans('q', 2, false)] }), { ...DEFAULT_SETTINGS, theme: 'light' })
    expect(out.snapshot.settings?.theme).toBe('light')
    expect(out.snapshot.stats).toMatchObject([{ questionId: 'q', inMistakes: true }])
    expect(out.delta.all).toBe(true)
  })
})
