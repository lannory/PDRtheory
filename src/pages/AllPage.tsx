import { useState } from 'react'
import { useAppState, useStore } from '../state/StoreContext.tsx'
import { findUnfinished } from '../state/AppStore.ts'
import { questionsForCategory, topicsForCategory } from '../progress/progress.ts'
import { groupProgress } from '../progress/stats.ts'
import { useStartSession } from '../lib/useStartSession.ts'
import { percent } from '../lib/format.ts'
import type { Topic } from '../types/question.ts'

/** "Усі підряд": every question of the category in order, with jumping to any number. */
export function AllPage() {
  const store = useStore()
  const state = useAppState()
  const { settings, stats } = state
  const start = useStartSession()
  const pool = questionsForCategory(store.data.bank, settings.category)
  const ids = pool.map((q) => q.id)
  const p = groupProgress(pool, stats)
  const [num, setNum] = useState('')

  const active = findUnfinished(state, 'all')
  const go = (index: number) => void start({ mode: 'all', questionIds: ids, current: index, continueSilently: true })

  // Global numbers of every topic inside the sequence.
  const ranges = topicsForCategory(store.data.bank, settings.category).reduce<{ topic: Topic; from: number; to: number }[]>((acc, t) => {
    const from = (acc.at(-1)?.to ?? 0) + 1
    return [...acc, { topic: t, from, to: from + t.questionCount - 1 }]
  }, [])

  return (
    <div className="stack">
      <h1>Усі питання підряд</h1>
      <p className="muted">
        {pool.length} питань для категорії {settings.category}: загальні теми та теми категорії, по порядку. Пройдено {p.seen}, точність{' '}
        {p.accuracy === null ? '—' : percent(p.answers - p.wrongAnswers, p.answers)}.
      </p>

      <div className="card">
        <div className="row">
          <button className="btn primary" onClick={() => go(active ? active.current : 0)}>
            {active ? `Продовжити з № ${active.current + 1}` : 'Почати з першого'}
          </button>
          <span className="spacer" />
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault()
              const n = Number(num)
              if (n >= 1 && n <= pool.length) go(n - 1)
            }}
          >
            <label htmlFor="all-num" className="muted small">
              Перейти до №
            </label>
            <input id="all-num" type="number" min={1} max={pool.length} value={num} onChange={(e) => setNum(e.target.value)} style={{ width: 110 }} />
            <button className="btn" type="submit" disabled={!(Number(num) >= 1 && Number(num) <= pool.length)}>
              Перейти
            </button>
          </form>
        </div>
      </div>

      <div className="table-wrap card" style={{ padding: 0 }}>
        <table>
          <thead>
            <tr>
              <th className="num">Номери</th>
              <th>Тема</th>
              <th className="num">Пройдено</th>
            </tr>
          </thead>
          <tbody>
            {ranges.map(({ topic, from, to }) => {
              const tp = groupProgress(
                pool.filter((q) => q.topicId === topic.id),
                stats,
              )
              return (
                <tr key={topic.id}>
                  <td className="num nowrap">
                    <a
                      href="#/all"
                      onClick={(e) => {
                        e.preventDefault()
                        go(from - 1)
                      }}
                    >
                      {from}–{to}
                    </a>
                  </td>
                  <td>
                    {topic.id}. {topic.title}
                  </td>
                  <td className="num nowrap">
                    {tp.seen}/{tp.total}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
