import { Link } from 'react-router'
import { useAppState, useStore } from '../state/StoreContext.tsx'
import { findUnfinished } from '../state/AppStore.ts'
import { questionsForCategory } from '../progress/progress.ts'
import { selectExamQuestions } from '../exam/select.ts'
import { useResumeSession, useStartSession } from '../lib/useStartSession.ts'
import { clock, dateTime, duration } from '../lib/format.ts'

export function ExamPage() {
  const store = useStore()
  const state = useAppState()
  const { settings, results, stats } = state
  const start = useStartSession()
  const resume = useResumeSession()
  const activeExam = findUnfinished(state, 'exam')
  const exams = results.filter((r) => r.mode === 'exam').slice(-5).reverse()

  const begin = () => {
    const pool = questionsForCategory(store.data.bank, settings.category)
    const ids = selectExamQuestions(pool, {
      count: settings.examQuestionCount,
      now: Date.now(),
      history: (id) => stats.get(id),
    })
    void start({ mode: 'exam', questionIds: ids })
  }

  return (
    <div className="stack">
      <h1>Іспит</h1>
      <div className="card">
        <ul style={{ margin: '0 0 12px', paddingLeft: 20 }}>
          <li>
            {settings.examQuestionCount} питань для категорії {settings.category} з різних тем.
          </li>
          <li>{settings.examMinutes} хвилин на весь іспит.</li>
          <li>
            Допускається не більше {settings.examMaxMistakes} помилок: на {settings.examMaxMistakes + 1}-й помилці або коли закінчиться час іспит не складено.
          </li>
          <li>Номер питання одразу стає зеленим або червоним, а правильні відповіді — тільки в кінці. Відповідь змінити не можна, пропустити питання й повернутися до нього — можна.</li>
          <li className="muted">Частіше трапляються питання, яких ви ще не бачили; нещодавні й часті — рідше.</li>
        </ul>
        {activeExam ? (
          <div className="row">
            <button className="btn primary" onClick={() => resume(activeExam.id)}>
              Продовжити іспит · залишилось {clock(activeExam.exam?.remainingMs ?? 0)}
            </button>
            <button className="btn" onClick={begin}>
              Новий білет
            </button>
          </div>
        ) : (
          <button className="btn primary" onClick={begin}>
            Почати іспит
          </button>
        )}
      </div>

      {exams.length > 0 && (
        <section>
          <div className="row">
            <h2 style={{ margin: 0 }}>Останні іспити</h2>
            <span className="spacer" />
            <Link to="/stats" className="small">
              Уся історія →
            </Link>
          </div>
          <div className="table-wrap card" style={{ padding: 0, marginTop: 8 }}>
            <table>
              <thead>
                <tr>
                  <th>Дата</th>
                  <th>Результат</th>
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
                    <td className={r.outcome === 'passed' ? 'ok' : 'bad'}>{r.outcome === 'passed' ? 'Складено' : r.outcome === 'failed-time' ? 'Час вийшов' : 'Не складено'}</td>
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
