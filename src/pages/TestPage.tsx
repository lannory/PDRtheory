/** Runs the active session of any mode (topic, all, exam, mistakes, single). */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router'
import { useAppState, useStore } from '../state/StoreContext.tsx'
import { QuestionCard } from '../components/QuestionCard.tsx'
import { useConfirm } from '../components/Confirm.tsx'
import { sessionLabel } from '../lib/useStartSession.ts'
import { clock } from '../lib/format.ts'
import { score } from '../progress/progress.ts'

/** Sessions longer than this get a "jump to number" field instead of a grid. */
const GRID_LIMIT = 120

/** Pause before moving on by itself, long enough to see that the answer was correct. */
const AUTO_ADVANCE_MS = 800

export function TestPage() {
  const store = useStore()
  const { session } = useAppState()
  const navigate = useNavigate()
  const confirm = useConfirm()
  const shownAt = useRef(0)
  const advanceTimer = useRef<number | undefined>(undefined)
  /** Id of the result this page just produced: once the session is gone we go there, not home. */
  const [finishedId, setFinishedId] = useState<string | null>(null)
  const showResult = useCallback(
    (id: string) => {
      setFinishedId(id)
      navigate(`/result/${id}`, { replace: true })
    },
    [navigate],
  )
  const qid = session?.questionIds[session.current]

  useEffect(() => {
    shownAt.current = performance.now()
    window.scrollTo({ top: 0 })
    // Moving to another question (or leaving the page) cancels a pending auto-advance.
    return () => window.clearTimeout(advanceTimer.current)
  }, [qid])

  const isExam = session?.mode === 'exam'

  // Exam timer: count real elapsed time, persist the remainder every second.
  useEffect(() => {
    if (!isExam) return
    let last = performance.now()
    const id = window.setInterval(() => {
      const now = performance.now()
      const result = store.tickExam(now - last)
      last = now
      if (result) showResult(result.id)
    }, 1000)
    return () => window.clearInterval(id)
  }, [isExam, store, showResult])

  const total = session?.questionIds.length ?? 0
  const current = session?.current ?? 0

  const choose = useCallback(
    (n: number) => {
      if (!qid) return
      const res = store.choose(qid, n, performance.now() - shownAt.current)
      if (res?.finished) showResult(res.finished.id)
      else if (res && isExam) {
        // In the exam move on to the next unanswered question automatically.
        const s = store.getState().session
        if (!s) return
        for (let k = 1; k <= s.questionIds.length; k++) {
          const i = (s.current + k) % s.questionIds.length
          if (s.answers[s.questionIds[i]] === undefined) {
            store.setCurrent(i)
            break
          }
        }
      } else if (res?.correct && store.getState().settings.autoAdvance) {
        const sessionId = store.getState().session?.id
        advanceTimer.current = window.setTimeout(() => {
          const s = store.getState().session
          // Stay if the test is being finished, the picture is zoomed or another test was opened.
          if (!s || s.id !== sessionId || s.questionIds[s.current] !== qid || document.querySelector('.modal, .lightbox')) return
          store.setCurrent(s.current + 1) // stays on the last question
        }, AUTO_ADVANCE_MS)
      }
    },
    [qid, store, showResult, isExam],
  )

  const finish = useCallback(async () => {
    const s = store.getState().session
    if (!s) return
    const answered = Object.keys(s.answers).length
    const left = s.questionIds.length - answered
    if (left > 0) {
      const ok = await confirm({
        title: s.mode === 'exam' ? 'Здати іспит?' : 'Завершити тест?',
        body: s.mode === 'exam' ? `Без відповіді: ${left}. Питання без відповіді зараховуються як помилки.` : `Без відповіді: ${left}. Результат буде пораховано за наявними відповідями.`,
        confirmText: s.mode === 'exam' ? 'Здати' : 'Завершити',
      })
      if (!ok) return
    }
    const r = store.finishSession()
    if (r) showResult(r.id)
  }, [store, confirm, showResult])

  const next = useCallback(() => {
    if (!session) return
    if (current < total - 1) store.setCurrent(current + 1)
    else void finish()
  }, [session, current, total, store, finish])

  const prev = useCallback(() => store.setCurrent(current - 1), [store, current])

  // Keyboard: 1–5 choose, Enter next, ←/→ navigate.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || document.querySelector('.modal')) return
      const s = store.getState().session
      if (!s) return
      const q = store.data.byId.get(s.questionIds[s.current])
      if (!q) return
      if (/^[1-9]$/.test(e.key)) {
        const n = Number(e.key)
        if (q.options.some((o) => o.n === n) && s.answers[q.id] === undefined) {
          e.preventDefault()
          choose(n)
        }
      } else if (e.key === 'Enter') {
        if (e.target instanceof HTMLButtonElement) return // let buttons handle Enter themselves
        e.preventDefault()
        next()
      } else if (e.key === 'ArrowRight') next()
      else if (e.key === 'ArrowLeft') prev()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [store, choose, next, prev])

  if (!session || !qid) return <Navigate to={finishedId ? `/result/${finishedId}` : '/'} replace />
  const question = store.data.byId.get(qid)
  if (!question) return <Navigate to="/" replace />

  const chosen = session.answers[qid]
  const sc = score(session, store.correctOf)
  const answered = sc.answered
  const remaining = session.exam?.remainingMs ?? 0

  return (
    <div>
      <div className="runner-bar">
        <h1 style={{ margin: 0, fontSize: '1.1rem' }}>{sessionLabel(session, store.data)}</h1>
        <span className="spacer" />
        {isExam ? (
          <span className={`timer ${remaining < 120_000 ? 'low' : ''}`} aria-label="Залишок часу">
            ⏱ {clock(remaining)}
          </span>
        ) : (
          <span className="badge">
            <span className="ok">{sc.correct}</span> / <span className="bad">{sc.wrong}</span>
          </span>
        )}
        <Link to="/" className="btn small ghost" title="Вийти (тест збережеться)">
          Вийти
        </Link>
      </div>

      <QuestionCard
        key={question.id}
        question={question}
        topic={store.data.topicById.get(question.topicId)}
        chosen={chosen}
        reveal={!isExam}
        explanation={store.data.explanations[qid]}
        onChoose={choose}
        position={`Питання ${current + 1} з ${total}`}
      />

      <div className="runner-actions">
        <button className="btn" onClick={prev} disabled={current === 0}>
          ← Назад
        </button>
        {current < total - 1 ? (
          <button className={`btn ${chosen !== undefined ? 'primary' : ''}`} onClick={next}>
            {chosen !== undefined ? 'Далі →' : 'Пропустити →'}
          </button>
        ) : (
          <button className="btn primary" onClick={() => void finish()}>
            {isExam ? 'Здати іспит' : 'Завершити'}
          </button>
        )}
      </div>

      {total <= GRID_LIMIT ? (
        <div className="navgrid" aria-label="Перехід до питання">
          {session.questionIds.map((id, i) => {
            const a = session.answers[id]
            const cls = [i === current ? 'current' : '']
            if (a !== undefined) cls.push(isExam ? 'answered' : a === store.correctOf(id) ? 'ok' : 'bad')
            return (
              <button key={id} className={cls.join(' ')} onClick={() => store.setCurrent(i)} aria-label={`Питання ${i + 1}`}>
                {i + 1}
              </button>
            )
          })}
        </div>
      ) : (
        <JumpTo total={total} current={current} onJump={(i) => store.setCurrent(i)} />
      )}

      <div className="row" style={{ marginTop: 16 }}>
        <span className="muted small">
          Відповідей: {answered} з {total}
          {isExam && session.exam ? ` · допустимо помилок: ${session.exam.maxMistakes}` : ''}
        </span>
        <span className="spacer" />
        {current < total - 1 && (
          <button className="btn small" onClick={() => void finish()}>
            {isExam ? 'Здати іспит' : 'Завершити тест'}
          </button>
        )}
      </div>

      <p className="kbd-hint">
        Клавіатура: <kbd>1</kbd>–<kbd>5</kbd> — варіант, <kbd>Enter</kbd> — далі, <kbd>←</kbd> <kbd>→</kbd> — попереднє/наступне.
      </p>
    </div>
  )
}

function JumpTo({ total, current, onJump }: { total: number; current: number; onJump: (i: number) => void }) {
  const [value, setValue] = useState('')
  return (
    <form
      className="row"
      style={{ marginTop: 16 }}
      onSubmit={(e) => {
        e.preventDefault()
        const n = Number(value)
        if (n >= 1 && n <= total) {
          onJump(n - 1)
          setValue('')
        }
      }}
    >
      <label htmlFor="jump" className="muted small">
        Перейти до номера (1–{total}):
      </label>
      <input id="jump" type="number" min={1} max={total} value={value} placeholder={String(current + 1)} onChange={(e) => setValue(e.target.value)} style={{ width: 110 }} />
      <button className="btn small" type="submit">
        Перейти
      </button>
    </form>
  )
}
