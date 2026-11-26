import { Link } from 'react-router'
import { useAppState, useStore } from '../state/StoreContext.tsx'
import { groupProgress, overview } from '../progress/stats.ts'
import { questionsForCategory } from '../progress/progress.ts'
import { unfinishedSessions } from '../state/AppStore.ts'
import { sessionLabel, useResumeSession } from '../lib/useStartSession.ts'
import { useConfirm } from '../components/Confirm.tsx'
import { clock, percent } from '../lib/format.ts'
import type { Session } from '../types/progress.ts'

export function HomePage() {
  const store = useStore()
  const state = useAppState()
  const { stats, answers, results, settings } = state
  const unfinished = unfinishedSessions(state)
  const resume = useResumeSession()
  const confirm = useConfirm()
  const discard = async (s: Session) => {
    const ok = await confirm({
      title: 'Закрити тест?',
      body: `«${sessionLabel(s, store.data)}» буде закрито без результату. Відповіді, які ви вже дали, залишаться в статистиці.`,
      confirmText: 'Закрити',
    })
    if (ok) store.discardSession(s.id)
  }
  const pool = questionsForCategory(store.data.bank, settings.category)
  const p = groupProgress(pool, stats)
  const o = overview(answers, results)
  const mistakes = [...stats.values()].filter((s) => s.inMistakes).length

  return (
    <div className="stack">
      <div>
        <h1>Підготовка до теоретичного іспиту з ПДР</h1>
        <p className="muted">
          Офіційні питання МВС · категорія {settings.category} · {pool.length} питань для іспиту
        </p>
      </div>

      {unfinished.length > 0 && (
        <div className="card stack" style={{ borderColor: 'var(--accent)', gap: 12 }}>
          {unfinished.map((s) => (
            <div className="row" key={s.id}>
              <div>
                <strong>Незавершений тест: {sessionLabel(s, store.data)}</strong>
                <div className="muted small">
                  Відповідей {Object.keys(s.answers).length} з {s.questionIds.length}, ви зупинились на питанні {s.current + 1}
                  {s.exam ? ` · залишилось ${clock(s.exam.remainingMs)}` : ''}
                </div>
              </div>
              <span className="spacer" />
              <button className="btn primary" onClick={() => resume(s.id)}>
                Продовжити
              </button>
              <button className="btn ghost" onClick={() => void discard(s)} aria-label={`Закрити тест «${sessionLabel(s, store.data)}»`}>
                Закрити
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="grid">
        <ModeCard to="/topics" title="По темах" text="Питання вибраної теми по порядку, відповідь видно одразу." />
        <ModeCard to="/all" title="Усі підряд" text="Усі питання по черзі з переходом до будь-якого номера." />
        <ModeCard to="/exam" title="Іспит" text={`${settings.examQuestionCount} питань, ${settings.examMinutes} хвилин, не більше ${settings.examMaxMistakes} помилок.`} />
        <ModeCard to="/mistakes" title="Робота над помилками" text={mistakes ? `Зараз у списку: ${mistakes}.` : 'Тут з’являться питання, де ви помилились.'} />
      </div>

      <div className="tiles">
        <Tile value={`${p.seen}/${p.total}`} label="питань пройдено" />
        <Tile value={p.accuracy === null ? '—' : percent(p.answers - p.wrongAnswers, p.answers)} label="точність" />
        <Tile value={String(o.examsDone)} label="іспитів" />
        <Tile value={o.examsDone ? percent(o.examsPassed, o.examsDone) : '—'} label="іспитів складено" />
      </div>
    </div>
  )
}

function ModeCard({ to, title, text }: { to: string; title: string; text: string }) {
  return (
    <Link to={to} className="card" style={{ color: 'var(--text)', textDecoration: 'none' }}>
      <h3 style={{ color: 'var(--accent)' }}>{title} →</h3>
      <p className="muted small" style={{ margin: 0 }}>
        {text}
      </p>
    </Link>
  )
}

function Tile({ value, label }: { value: string; label: string }) {
  return (
    <div className="tile">
      <div className="value">{value}</div>
      <div className="label">{label}</div>
    </div>
  )
}
