import { useEffect, useRef, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router'
import { useAppState, useStore } from '../state/StoreContext.tsx'
import { QuestionCard } from '../components/QuestionCard.tsx'

/** A single question (from the mistakes list or statistics); does not affect the active test. */
export function QuestionPage() {
  const { id = '' } = useParams()
  // key: a new question starts with fresh state
  return <SingleQuestion key={id} id={id} />
}

function SingleQuestion({ id }: { id: string }) {
  const store = useStore()
  const { stats } = useAppState()
  const navigate = useNavigate()
  const [chosen, setChosen] = useState<number | undefined>(undefined)
  const shownAt = useRef(0)
  const question = store.data.byId.get(id)

  useEffect(() => {
    shownAt.current = performance.now()
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!question || chosen !== undefined || !/^[1-9]$/.test(e.key) || document.querySelector('.modal')) return
      const n = Number(e.key)
      if (!question.options.some((o) => o.n === n)) return
      store.answerStandalone(question.id, n, performance.now() - shownAt.current)
      setChosen(n)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [question, chosen, store])

  if (!question) return <Navigate to="/" replace />
  const s = stats.get(id)

  return (
    <div className="stack">
      <div className="row">
        <button className="btn small ghost" onClick={() => navigate(-1)}>
          ← Назад
        </button>
        <span className="spacer" />
        {s && (
          <span className="muted small">
            Відповідей {s.seen}, помилок {s.wrong}
            {s.inMistakes ? ' · у списку помилок' : ''}
          </span>
        )}
      </div>
      <QuestionCard
        question={question}
        topic={store.data.topicById.get(question.topicId)}
        chosen={chosen}
        reveal
        explanation={store.data.explanations[id]}
        onChoose={(n) => {
          store.answerStandalone(question.id, n, performance.now() - shownAt.current)
          setChosen(n)
        }}
      />
      {chosen !== undefined && (
        <div>
          <button className="btn" onClick={() => setChosen(undefined)}>
            Відповісти ще раз
          </button>
        </div>
      )}
    </div>
  )
}
