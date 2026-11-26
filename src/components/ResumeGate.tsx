import { useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { useStore } from '../state/StoreContext.tsx'
import { sessionLabel } from '../lib/useStartSession.ts'
import { clock, nQuestions } from '../lib/format.ts'
import { restartIds } from '../lib/restart.ts'

/**
 * On start-up with an unfinished test, asks first whether to continue it or
 * start again — before any page (and the exam timer) runs.
 */
export function ResumeGate({ children }: { children: ReactNode }) {
  const store = useStore()
  const navigate = useNavigate()
  const location = useLocation()
  const [pending, setPending] = useState(() => store.getState().session !== null)
  const session = store.getState().session

  if (!pending || !session) return <>{children}</>

  const answered = Object.keys(session.answers).length
  const done = (to?: string) => {
    setPending(false)
    if (to) navigate(to, { replace: true })
  }
  const restart = () => {
    const ids = restartIds(store, session)
    if (ids.length) {
      store.startSession(session.mode, ids, { topicId: session.topicId })
      done('/test')
    } else {
      store.abandonSession()
      done('/')
    }
  }

  return (
    <div className="modal-backdrop" style={{ position: 'fixed' }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="resume-title">
        <h2 id="resume-title">Незавершений тест</h2>
        <p>
          <strong>{sessionLabel(session, store.data)}</strong>
        </p>
        <p className="muted">
          Відповідей {answered} з {nQuestions(session.questionIds.length)}, ви зупинились на питанні {session.current + 1}.
          {session.exam && <> Залишок часу: {clock(session.exam.remainingMs)}.</>}
        </p>
        <div className="row" style={{ marginTop: 16 }}>
          <button className="btn primary" autoFocus onClick={() => done('/test')}>
            Продовжити
          </button>
          <button className="btn" onClick={restart}>
            Почати заново
          </button>
          <span className="spacer" />
          <button className="btn ghost" onClick={() => done(location.pathname === '/test' ? '/' : undefined)}>
            Пізніше
          </button>
        </div>
      </div>
    </div>
  )
}
