import { useState } from 'react'
import { Link, Navigate, useParams } from 'react-router'
import { useAppState, useStore } from '../state/StoreContext.tsx'
import { QuestionCard } from '../components/QuestionCard.tsx'
import { sessionLabel, useStartSession } from '../lib/useStartSession.ts'
import { dateTime, duration, nMistakes, percent } from '../lib/format.ts'

const OUTCOME = {
  passed: { text: 'Іспит складено', cls: 'ok' },
  'failed-mistakes': { text: 'Іспит не складено: забагато помилок', cls: 'bad' },
  'failed-time': { text: 'Іспит не складено: закінчився час', cls: 'bad' },
} as const

export function ResultPage() {
  const { id } = useParams()
  const store = useStore()
  const { results } = useAppState()
  const start = useStartSession()
  const [filter, setFilter] = useState<'all' | 'wrong'>('wrong')
  const result = results.find((r) => r.id === id)
  if (!result) return <Navigate to="/" replace />

  const outcome = result.outcome ? OUTCOME[result.outcome] : null
  const items = result.questionIds.map((qid, i) => ({ qid, i, chosen: result.answers[qid] as number | undefined, q: store.data.byId.get(qid) }))
  const wrongItems = items.filter((x) => x.chosen !== x.q?.correct)
  const shown = filter === 'wrong' ? wrongItems : items
  const unanswered = result.total - result.correct - result.wrong

  const again = () => {
    if (result.mode === 'exam') return
    void start({ mode: result.mode, topicId: result.topicId, questionIds: result.questionIds })
  }

  return (
    <div className="stack">
      <div className="card result-hero">
        <div className="muted">{sessionLabel(result, store.data)}</div>
        {outcome && <h1 className={outcome.cls} style={{ marginTop: 8 }}>{outcome.text}</h1>}
        <div className="big">
          {result.correct} / {result.total}
        </div>
        <div className="muted">
          {percent(result.correct, result.total)} правильних · {nMistakes(result.wrong)}
          {unanswered > 0 && ` · без відповіді: ${unanswered}`} · {duration(result.durationMs)}
        </div>
        <div className="muted small">{dateTime(result.finishedAt)}</div>
        <div className="row" style={{ justifyContent: 'center', marginTop: 16 }}>
          {result.mode === 'exam' ? (
            <Link to="/exam" className="btn primary">
              Новий іспит
            </Link>
          ) : (
            <button className="btn primary" onClick={again}>
              Пройти ще раз
            </button>
          )}
          {result.wrong > 0 && (
            <Link to="/mistakes" className="btn">
              Робота над помилками
            </Link>
          )}
          <Link to="/" className="btn ghost">
            На головну
          </Link>
        </div>
      </div>

      <div className="row">
        <h2 style={{ margin: 0 }}>Огляд відповідей</h2>
        <span className="spacer" />
        <div className="row" role="radiogroup" aria-label="Фільтр">
          <button className={`btn small ${filter === 'wrong' ? 'primary' : ''}`} onClick={() => setFilter('wrong')} aria-pressed={filter === 'wrong'}>
            Помилки й пропущені ({wrongItems.length})
          </button>
          <button className={`btn small ${filter === 'all' ? 'primary' : ''}`} onClick={() => setFilter('all')} aria-pressed={filter === 'all'}>
            Усі ({items.length})
          </button>
        </div>
      </div>

      {shown.length === 0 && <p className="muted">Помилок немає — чудово!</p>}
      {shown.map(({ qid, i, chosen, q }) =>
        q ? (
          <div key={qid}>
            {chosen === undefined && <p className="warn small" style={{ margin: '0 0 6px' }}>Без відповіді</p>}
            <QuestionCard question={q} topic={store.data.topicById.get(q.topicId)} chosen={chosen ?? 0} reveal explanation={store.data.explanations[qid]} position={`Питання ${i + 1}`} />
          </div>
        ) : null,
      )}
    </div>
  )
}
