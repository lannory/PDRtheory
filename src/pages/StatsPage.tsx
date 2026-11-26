import { useState } from 'react'
import { Link } from 'react-router'
import { useAppState, useStore } from '../state/StoreContext.tsx'
import { dailyProgress, dayRange, groupProgress, hardestQuestions, overview } from '../progress/stats.ts'
import { topicsForCategory } from '../progress/progress.ts'
import { DayChart } from '../components/DayChart.tsx'
import { dateTime, duration, percent } from '../lib/format.ts'

/** Topics with accuracy below this are highlighted as weak. */
const WEAK = 0.8

export function StatsPage() {
  const store = useStore()
  const { answers, results, stats, settings } = useAppState()
  const [weakFirst, setWeakFirst] = useState(false)
  const [allTopics, setAllTopics] = useState(false)
  const [now] = useState(() => Date.now())
  const o = overview(answers, results)
  const days = dayRange(dailyProgress(answers), now, 30)
  const hard = hardestQuestions(stats.values(), 15)
  const exams = results.filter((r) => r.mode === 'exam').reverse()

  const topics = (allTopics ? store.data.bank.topics : topicsForCategory(store.data.bank, settings.category)).map((t) => ({
    topic: t,
    p: groupProgress(
      store.data.bank.questions.filter((q) => q.topicId === t.id),
      stats,
    ),
  }))
  if (weakFirst) topics.sort((a, b) => (a.p.accuracy ?? 2) - (b.p.accuracy ?? 2))

  if (!answers.length && !results.length)
    return (
      <div className="stack">
        <h1>Статистика</h1>
        <div className="card">Поки що порожньо. Дайте відповідь на кілька питань — і тут з’явиться ваш прогрес.</div>
      </div>
    )

  return (
    <div className="stack">
      <h1>Статистика</h1>

      <div className="tiles">
        <Tile value={String(o.testsDone)} label="тестів пройдено" />
        <Tile value={String(o.examsDone)} label="іспитів" />
        <Tile value={o.examsDone ? percent(o.examsPassed, o.examsDone) : '—'} label="іспитів складено" />
        <Tile value={o.avgExamMs === null ? '—' : duration(o.avgExamMs)} label="у середньому на іспит" />
        <Tile value={String(o.answers)} label={`відповідей · ${percent(o.correctAnswers, o.answers)} правильних`} />
        <Tile value={duration(o.studyMs)} label="загальний час навчання" />
        <Tile value={o.avgAnswerMs === null ? '—' : duration(o.avgAnswerMs)} label="у середньому на питання" />
      </div>

      {days.length > 0 && (
        <section className="card stack">
          <h2 style={{ margin: 0 }}>Прогрес у часі</h2>
          <div>
            <h3 className="small muted" style={{ margin: '0 0 22px' }}>
              Точність за день, % правильних відповідей
            </h3>
            <DayChart
              kind="line"
              data={days.map((d) => ({ day: d.day, value: d.accuracy }))}
              yMax={1}
              format={(v) => `${Math.round(v * 100)}%`}
              label="Точність відповідей по днях за останні 30 днів"
            />
          </div>
          <div>
            <h3 className="small muted" style={{ margin: '0 0 22px' }}>
              Відповідей за день
            </h3>
            <DayChart kind="bar" data={days.map((d) => ({ day: d.day, value: d.answers }))} format={(v) => String(Math.round(v))} label="Кількість відповідей по днях за останні 30 днів" height={150} />
          </div>
          <details>
            <summary className="small muted" style={{ cursor: 'pointer' }}>
              Показати таблицею
            </summary>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>День</th>
                    <th className="num">Відповідей</th>
                    <th className="num">Правильних</th>
                    <th className="num">Точність</th>
                  </tr>
                </thead>
                <tbody>
                  {days
                    .filter((d) => d.answers)
                    .reverse()
                    .map((d) => (
                      <tr key={d.day}>
                        <td>{d.day.split('-').reverse().join('.')}</td>
                        <td className="num">{d.answers}</td>
                        <td className="num">{d.correct}</td>
                        <td className="num">{percent(d.correct, d.answers)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </details>
        </section>
      )}

      <section className="card stack">
        <div className="row">
          <h2 style={{ margin: 0 }}>Теми</h2>
          <span className="spacer" />
          <label className="row small">
            <input type="checkbox" checked={weakFirst} onChange={(e) => setWeakFirst(e.target.checked)} /> слабкі спочатку
          </label>
          <label className="row small">
            <input type="checkbox" checked={allTopics} onChange={(e) => setAllTopics(e.target.checked)} /> усі категорії
          </label>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Тема</th>
                <th className="num">Пройдено</th>
                <th className="num">Точність</th>
                <th className="num">У помилках</th>
              </tr>
            </thead>
            <tbody>
              {topics.map(({ topic, p }) => {
                const weak = p.accuracy !== null && p.accuracy < WEAK
                return (
                  <tr key={topic.id}>
                    <td>
                      {topic.id}. {topic.title} {weak && <span className="badge bad">слабка</span>}
                      <div className="progress" style={{ marginTop: 6 }} aria-hidden="true">
                        <span className="p-ok" style={{ width: `${(p.lastCorrect / p.total) * 100}%` }} />
                        <span className="p-bad" style={{ width: `${(p.lastWrong / p.total) * 100}%` }} />
                      </div>
                    </td>
                    <td className="num nowrap">
                      {p.seen}/{p.total}
                    </td>
                    <td className={`num ${weak ? 'bad' : ''}`}>{p.accuracy === null ? '—' : percent(p.answers - p.wrongAnswers, p.answers)}</td>
                    <td className="num">{p.inMistakes || ''}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>

      {hard.length > 0 && (
        <section className="card stack">
          <h2 style={{ margin: 0 }}>Найчастіші помилки</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Питання</th>
                  <th className="num">Помилок</th>
                  <th className="num">% помилок</th>
                </tr>
              </thead>
              <tbody>
                {hard.map((h) => {
                  const q = store.data.byId.get(h.questionId)
                  return (
                    <tr key={h.questionId}>
                      <td>
                        <Link to={`/question/${h.questionId}`}>{h.questionId}</Link> <span className="muted">{q?.text}</span>
                      </td>
                      <td className="num">{h.wrong}</td>
                      <td className="num nowrap">
                        {percent(h.wrong, h.seen)} <span className="muted small">з {h.seen}</span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {exams.length > 0 && (
        <section className="card stack">
          <h2 style={{ margin: 0 }}>Історія іспитів</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Дата</th>
                  <th>Результат</th>
                  <th className="num">Правильно</th>
                  <th className="num">Помилок</th>
                  <th className="num">Час</th>
                </tr>
              </thead>
              <tbody>
                {exams.map((r) => (
                  <tr key={r.id}>
                    <td className="nowrap">
                      <Link to={`/result/${r.id}`}>{dateTime(r.finishedAt)}</Link>
                    </td>
                    <td className={r.outcome === 'passed' ? 'ok' : 'bad'}>{r.outcome === 'passed' ? '✓ Складено' : r.outcome === 'failed-time' ? '✗ Час вийшов' : '✗ Не складено'}</td>
                    <td className="num">
                      {r.correct}/{r.total}
                    </td>
                    <td className="num">{r.wrong}</td>
                    <td className="num nowrap">{duration(r.durationMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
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
