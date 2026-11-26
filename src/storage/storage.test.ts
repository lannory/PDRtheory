import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type AnswerRecord, type QuestionStat } from '../types/progress.ts'
import { IndexedDbStorage } from './indexedDb.ts'
import { MemoryStorage } from './memory.ts'
import type { StorageAdapter } from './StorageAdapter.ts'
import { toExport } from './StorageAdapter.ts'
import { ImportError, parseProgressFile } from './exportImport.ts'
import { newSession } from '../progress/progress.ts'

const answer: AnswerRecord = { questionId: '1-1', topicId: '1', chosen: 2, correct: false, at: 5, timeMs: 1000, mode: 'topic', sessionId: 's' }
const stat: QuestionStat = { questionId: '1-1', seen: 1, wrong: 1, lastSeenAt: 5, lastWrongAt: 5, streak: 0, inMistakes: true }

let dbNo = 0
const adapters: [string, () => StorageAdapter][] = [
  ['MemoryStorage', () => new MemoryStorage()],
  ['IndexedDbStorage', () => new IndexedDbStorage(`test-${++dbNo}`)],
]

describe.each(adapters)('%s', (_name, make) => {
  it('starts empty', async () => {
    expect(await make().load()).toEqual({ settings: null, session: null, paused: [], answers: [], stats: [], results: [] })
  })

  it('persists settings, answers, stats, session and results', async () => {
    const st = make()
    await st.saveSettings({ ...DEFAULT_SETTINGS, category: 'C' })
    await st.addAnswer(answer, stat)
    await st.addAnswer({ ...answer, chosen: 1, correct: true, at: 6 }, { ...stat, seen: 2, streak: 1, lastSeenAt: 6 })
    const session = newSession('topic', ['1-1', '1-2'], { topicId: '1' })
    await st.saveSession(session)
    await st.addResult({ id: 'r', mode: 'exam', startedAt: 1, finishedAt: 2, durationMs: 1, questionIds: [], answers: {}, total: 20, correct: 19, wrong: 1, outcome: 'passed' })

    const snap = await st.load()
    expect(snap.settings?.category).toBe('C')
    expect(snap.answers).toHaveLength(2)
    expect(snap.stats).toEqual([{ ...stat, seen: 2, streak: 1, lastSeenAt: 6 }])
    expect(snap.session?.id).toBe(session.id)
    expect(snap.results[0].outcome).toBe('passed')

    await st.saveSession(null)
    expect((await st.load()).session).toBeNull()

    const other = newSession('all', ['1-1'])
    await st.savePaused([session, other])
    expect((await st.load()).paused.map((x) => x.id)).toEqual([session.id, other.id])
    await st.savePaused([])
    expect((await st.load()).paused).toEqual([])
  })

  it('round-trips through an export file', async () => {
    const a = make()
    await a.addAnswer(answer, stat)
    const paused = newSession('mistakes', ['1-1'])
    await a.savePaused([paused])
    const file = JSON.stringify(toExport(await a.load(), DEFAULT_SETTINGS))
    const b = make()
    await b.replaceAll(parseProgressFile(file))
    const snap = await b.load()
    expect(snap.answers).toEqual([answer])
    expect(snap.stats).toEqual([stat])
    expect(snap.settings).toEqual(DEFAULT_SETTINGS)
    expect(snap.paused).toEqual([paused])
  })
})

describe('parseProgressFile', () => {
  it('rejects foreign or broken files', () => {
    expect(() => parseProgressFile('not json')).toThrow(ImportError)
    expect(() => parseProgressFile('{"a":1}')).toThrow(/не файл прогресу/)
    expect(() => parseProgressFile(JSON.stringify({ format: 'pdr-progress', version: 1, answers: [{}], stats: [], results: [] }))).toThrow(/відповіді/)
  })

  it('accepts files exported before paused tests existed', () => {
    const snap = parseProgressFile(JSON.stringify({ format: 'pdr-progress', version: 1, answers: [], stats: [], results: [], session: null }))
    expect(snap.paused).toEqual([])
  })
})
