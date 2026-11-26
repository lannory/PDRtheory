import { Link } from 'react-router'
import { useAppState, useStore } from '../state/StoreContext.tsx'
import { useStartSession } from '../lib/useStartSession.ts'
import { nQuestions } from '../lib/format.ts'
import type { Question } from '../types/question.ts'

export function MistakesPage() {
  const store = useStore()
  const { stats, settings } = useAppState()
  const start = useStartSession()
  const { bank, topicById } = store.data

  const inMistakes = bank.questions.filter((q) => stats.get(q.id)?.inMistakes)
  const byTopic = new Map<string, Question[]>()
  for (const q of inMistakes) byTopic.set(q.topicId, [...(byTopic.get(q.topicId) ?? []), q])
  const N = settings.mistakesStreakToClear

  const run = (questions: Question[], topicId?: string) => void start({ mode: 'mistakes', topicId, questionIds: questions.map((q) => q.id) })

  return (
    <div className="stack">
      <h1>Робота над помилками</h1>
      <p className="muted">
        Сюди автоматично потрапляє кожне питання, де ви помилились. Питання зникає зі списку після {N} правильних відповідей поспіль (змінити — у{' '}
        <Link to="/settings">налаштуваннях</Link>).
      </p>

      {inMistakes.length === 0 ? (
        <div className="card">
          <p style={{ margin: 0 }}>Помилок немає. Тренуйтесь у режимі «По темах» або складіть пробний іспит.</p>
        </div>
      ) : (
        <>
          <div className="card row">
            <strong>У списку {nQuestions(inMistakes.length)}</strong>
            <span className="spacer" />
            <button className="btn primary" onClick={() => run(inMistakes)}>
              Пройти всі помилки
            </button>
          </div>

          {[...byTopic.entries()]
            .sort(([a], [b]) => topicById.get(a)!.order - topicById.get(b)!.order)
            .map(([topicId, qs]) => (
              <details key={topicId} className="card">
                <summary className="row" style={{ cursor: 'pointer', listStyle: 'none' }}>
                  <span>
                    <strong>{topicId}.</strong> {topicById.get(topicId)?.title}
                  </span>
                  <span className="spacer" />
                  <span className="badge bad">{qs.length}</span>
                  <button
                    className="btn small"
                    onClick={(e) => {
                      e.preventDefault()
                      run(qs, topicId)
                    }}
                  >
                    Пройти
                  </button>
                </summary>
                <ul style={{ margin: '12px 0 0', paddingLeft: 20 }}>
                  {qs.map((q) => {
                    const s = stats.get(q.id)!
                    return (
                      <li key={q.id} style={{ marginBottom: 6 }}>
                        <Link to={`/question/${q.id}`}>№{q.number}</Link> {q.text}{' '}
                        <span className="muted small nowrap">
                          · помилок {s.wrong} з {s.seen} · правильно поспіль {s.streak}/{N}
                        </span>
                      </li>
                    )
                  })}
                </ul>
              </details>
            ))}
        </>
      )}
    </div>
  )
}
