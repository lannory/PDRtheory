import { useAppState, useStore } from '../state/StoreContext.tsx'
import { groupProgress } from '../progress/stats.ts'
import { useStartSession } from '../lib/useStartSession.ts'
import { nQuestions, percent } from '../lib/format.ts'
import type { Topic } from '../types/question.ts'

export function TopicsPage() {
  const store = useStore()
  const { settings } = useAppState()
  const topics = store.data.bank.topics
  const general = topics.filter((t) => !t.categories.length)
  const mine = topics.filter((t) => t.categories.includes(settings.category))
  const other = topics.filter((t) => t.categories.length && !t.categories.includes(settings.category))

  return (
    <div className="stack">
      <h1>Питання по темах</h1>
      <p className="muted">Оберіть тему — питання йдуть по порядку, відповідь видно одразу. Категорія: {settings.category} (змінити — у налаштуваннях).</p>
      <TopicGroup title="Загальні теми (для всіх категорій)" topics={general} />
      {mine.length > 0 && <TopicGroup title={`Додаткові теми для категорії ${settings.category}`} topics={mine} />}
      {other.length > 0 && (
        <details className="group">
          <summary>Теми інших категорій ({other.length})</summary>
          <TopicGroup topics={other} />
        </details>
      )}
    </div>
  )
}

function TopicGroup({ title, topics }: { title?: string; topics: Topic[] }) {
  return (
    <section>
      {title && <h2>{title}</h2>}
      <div className="topic-list">
        {topics.map((t) => (
          <TopicItem key={t.id} topic={t} />
        ))}
      </div>
    </section>
  )
}

function TopicItem({ topic }: { topic: Topic }) {
  const store = useStore()
  const { stats } = useAppState()
  const start = useStartSession()
  const questions = store.data.bank.questions.filter((q) => q.topicId === topic.id)
  const p = groupProgress(questions, stats)
  const okW = (p.lastCorrect / p.total) * 100
  const badW = (p.lastWrong / p.total) * 100

  return (
    <a
      href={`#/topics/${topic.id}`}
      className="topic-item"
      onClick={(e) => {
        e.preventDefault()
        void start({ mode: 'topic', topicId: topic.id, questionIds: questions.map((q) => q.id) })
      }}
    >
      <span className="topic-id">{topic.id}</span>
      <span>{topic.title}</span>
      <span className="topic-meta">
        {p.seen}/{nQuestions(p.total)}
        {p.accuracy !== null && <> · {percent(p.answers - p.wrongAnswers, p.answers)}</>}
      </span>
      <span className="progress" aria-label={`Пройдено ${p.seen} з ${p.total}`}>
        <span className="p-ok" style={{ width: `${okW}%` }} />
        <span className="p-bad" style={{ width: `${badW}%` }} />
      </span>
    </a>
  )
}
