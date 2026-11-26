import { Link } from 'react-router'
import { useAppState, useStore } from '../state/StoreContext.tsx'
import { groupProgress, overview } from '../progress/stats.ts'
import { questionsForCategory } from '../progress/progress.ts'
import { sessionLabel } from '../lib/useStartSession.ts'
import { percent } from '../lib/format.ts'

export function HomePage() {
  const store = useStore()
  const { session, stats, answers, results, settings } = useAppState()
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

      {session && (
        <div className="card" style={{ borderColor: 'var(--accent)' }}>
          <div className="row">
            <div>
              <strong>Незавершений тест: {sessionLabel(session, store.data)}</strong>
              <div className="muted small">
                Відповідей {Object.keys(session.answers).length} з {session.questionIds.length}
              </div>
            </div>
            <span className="spacer" />
            <Link to="/test" className="btn primary">
              Продовжити
            </Link>
          </div>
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
