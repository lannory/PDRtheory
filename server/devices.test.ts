/**
 * Two "devices" (separate stores, storage and localStorage) syncing through a
 * real in-process server.
 */
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from './app.ts'
import { Db } from './db.ts'
import { AppStore, indexBank } from '../src/state/AppStore.ts'
import { MemoryStorage } from '../src/storage/memory.ts'
import type { QuestionBank } from '../src/types/question.ts'
import { AuthClient } from '../src/sync/api.ts'
import { memoryKv, Outbox } from '../src/sync/outbox.ts'
import { SyncController } from '../src/sync/SyncController.ts'
import { SyncedStorage } from '../src/sync/SyncedStorage.ts'

const bank: QuestionBank = {
  generatedAt: '',
  source: { tests: '', answers: '' },
  topics: [{ id: '1', order: 0, title: 'Т', categories: [], questionCount: 4 }],
  questions: Array.from({ length: 4 }, (_, i) => ({
    id: `1-${i + 1}`,
    topicId: '1',
    number: i + 1,
    text: `Питання ${i + 1}`,
    options: [
      { n: 1, text: 'a' },
      { n: 2, text: 'b' },
    ],
    correct: 1,
    images: [],
    page: 1,
  })),
}
const ids = bank.questions.map((q) => q.id)

let server: http.Server
let db: Db
let base: string
let dir: string

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdr-test-'))
  db = new Db({ url: `file:${path.join(dir, 'test.db')}` })
  server = http.createServer(createApp({ db, jwtSecret: 'x'.repeat(40) }))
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

async function device() {
  const kv = memoryKv()
  const outbox = new Outbox(kv)
  const local = new MemoryStorage()
  const storage = new SyncedStorage(local, outbox)
  const store = new AppStore(storage, indexBank(bank), await storage.load())
  const sync = new SyncController(store, storage, outbox, new AuthClient(base, kv))
  sync.start()
  return { store, sync, local, outbox }
}

/** Answers in the device's local storage (what it would load after a restart). */
async function localAnswers(d: Awaited<ReturnType<typeof device>>) {
  return (await d.local.load()).answers.length
}

describe('sync between devices', () => {
  it('merges guest progress on registration and brings it to another device', async () => {
    const phone = await device()
    phone.store.startSession('topic', ids, { topicId: '1' })
    phone.store.choose('1-1', 2, 1000) // wrong, before logging in
    await phone.sync.login('me@example.com', 'password123', 'register')

    phone.store.choose('1-2', 1, 1000) // after logging in
    await phone.sync.syncNow()
    expect(phone.outbox.pending).toBe(0)

    const laptop = await device()
    await laptop.sync.login('me@example.com', 'password123', 'login')
    const st = laptop.store.getState()
    expect(st.answers.map((a) => a.questionId)).toEqual(['1-1', '1-2'])
    expect(st.stats.get('1-1')).toMatchObject({ wrong: 1, inMistakes: true })
    expect(st.session?.answers).toEqual({ '1-1': 2, '1-2': 1 })
    expect(await localAnswers(laptop)).toBe(2) // also written to the laptop's local storage
  })

  it('finishing a test on one device removes it from the other', async () => {
    const a = await device()
    await a.sync.login('me@example.com', 'password123', 'register')
    const b = await device()
    await b.sync.login('me@example.com', 'password123', 'login')

    a.store.startSession('topic', ids, { topicId: '1' })
    a.store.choose('1-1', 1, 1000)
    await a.sync.syncNow()
    await b.sync.syncNow()
    expect(b.store.getState().session?.answers).toEqual({ '1-1': 1 })

    // b continues and finishes; a gets the result and loses the unfinished test.
    b.store.choose('1-2', 1, 1000)
    const result = b.store.finishSession()
    await b.sync.syncNow()
    await a.sync.syncNow()
    expect(a.store.getState().results.map((r) => r.id)).toEqual([result!.id])
    expect(a.store.getState().session).toBeNull()
    expect(a.store.getState().answers).toHaveLength(2)
  })

  it('a reset on one device resets the others, even with their offline answers', async () => {
    const a = await device()
    await a.sync.login('me@example.com', 'password123', 'register')
    a.store.answerStandalone('1-1', 1, 100)
    await a.sync.syncNow()
    const b = await device()
    await b.sync.login('me@example.com', 'password123', 'login')
    expect(b.store.getState().answers).toHaveLength(1)

    b.store.answerStandalone('1-2', 1, 100) // not sent yet
    await a.store.replaceProgress({ ...a.store.snapshot(), answers: [], stats: [], results: [], session: null, paused: [] })
    await a.sync.syncNow()
    await b.sync.syncNow()
    expect(b.store.getState().answers).toEqual([])
    expect(b.outbox.pending).toBe(0)
  })

  it('logout keeps progress in the account but removes it from the device', async () => {
    const a = await device()
    await a.sync.login('me@example.com', 'password123', 'register')
    a.store.answerStandalone('1-1', 2, 100)
    expect(await a.sync.logout()).toBe(true)
    expect(a.store.getState().answers).toEqual([])
    expect(a.sync.getStatus().state).toBe('off')

    await a.sync.login('me@example.com', 'password123', 'login')
    expect(a.store.getState().stats.get('1-1')?.inMistakes).toBe(true)
  })

  it('after the account is deleted and registered again, the device uploads its progress', async () => {
    const a = await device()
    await a.sync.login('me@example.com', 'password123', 'register')
    a.store.answerStandalone('1-1', 2, 100)
    await a.sync.syncNow()

    // The database is wiped: same port, empty data (the new account will get id 1 again).
    server.closeAllConnections()
    await new Promise((r) => server.close(r))
    db.close()
    await new Promise((r) => setTimeout(r, 1100)) // the new account is created in a later second than the old token
    db = new Db({ url: `file:${path.join(dir, 'fresh.db')}` })
    server = http.createServer(createApp({ db, jwtSecret: 'x'.repeat(40) }))
    await new Promise<void>((r) => server.listen(Number(new URL(base).port), '127.0.0.1', r))

    await a.sync.syncNow()
    expect(a.sync.getStatus().state).toBe('expired')
    await a.sync.login('me@example.com', 'new-password1', 'register')
    expect(a.sync.getStatus().user?.id).toBe(1) // id reused; the old access token must not work for it
    expect(a.store.getState().answers).toHaveLength(1) // kept on the device

    const b = await device()
    await b.sync.login('me@example.com', 'new-password1', 'login')
    expect(b.store.getState().stats.get('1-1')?.inMistakes).toBe(true)
  })

  it('keeps changes made offline and sends them later', async () => {
    const a = await device()
    await a.sync.login('me@example.com', 'password123', 'register')
    await new Promise((r) => server.close(r)) // server goes away
    a.store.answerStandalone('1-3', 1, 100)
    await a.sync.syncNow()
    expect(a.sync.getStatus().state).toBe('offline')
    expect(a.outbox.pending).toBe(1)

    await new Promise<void>((r) => server.listen(Number(new URL(base).port), '127.0.0.1', r))
    await a.sync.syncNow()
    expect(a.sync.getStatus().state).toBe('idle')
    expect(a.outbox.pending).toBe(0)
    a.sync.stop()
  })
})
