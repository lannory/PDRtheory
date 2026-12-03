import { useState } from 'react'
import type { Explanation, Question, Topic } from '../types/question.ts'

export interface QuestionCardProps {
  question: Question
  topic?: Topic
  /** Chosen option, if answered. */
  chosen?: number
  /** Show right/wrong (practice after answering, results review). */
  reveal: boolean
  explanation?: Explanation
  onChoose?: (n: number) => void
  /** e.g. "Питання 3 з 20" */
  position?: string
}

export function QuestionCard({ question, topic, chosen, reveal, explanation, onChoose, position }: QuestionCardProps) {
  const [zoom, setZoom] = useState<string | null>(null)
  const answered = chosen !== undefined
  const locked = answered || !onChoose
  const hasImages = question.images.length > 0

  return (
    <article className="card qcard">
      <div className="q-head">
        {position && <strong style={{ color: 'var(--text)' }}>{position}</strong>}
        <span>
          Тема {question.topicId}
          {topic ? ` · ${topic.title}` : ''} · №{question.number}
        </span>
      </div>

      <div className="q-text">{question.text}</div>

      {/* Options on the left, the illustration (if any) on the right; on phones the picture goes first. */}
      <div className={`q-body ${hasImages ? 'with-images' : ''}`}>
        {hasImages && (
          <div className="q-images">
            {question.images.map((src) => (
              <img key={src} src={src} alt="Ілюстрація до питання" title="Збільшити" onClick={() => setZoom(src)} />
            ))}
          </div>
        )}

        <div className="options" role="group" aria-label="Варіанти відповіді">
          {question.options.map((o) => {
            const cls = ['option']
            if (reveal && answered) {
              if (o.n === question.correct) cls.push('correct')
              else if (o.n === chosen) cls.push('wrong')
            } else if (o.n === chosen) cls.push('chosen')
            return (
              <button key={o.n} className={cls.join(' ')} disabled={locked} onClick={() => onChoose?.(o.n)} aria-pressed={o.n === chosen}>
                <span className="key">{o.n}</span>
                <span>{o.text}</span>
              </button>
            )
          })}
        </div>
      </div>

      {reveal && answered && (
        <div className={`verdict ${chosen === question.correct ? 'ok' : 'bad'}`} role="status">
          {chosen === question.correct ? '✓ Правильно' : `✗ Неправильно. Правильна відповідь — ${question.correct}`}
        </div>
      )}

      {reveal && answered && (explanation ? <ExplanationBlock explanation={explanation} /> : <p className="small muted" style={{ marginTop: 12 }}>Пояснення до цього питання поки немає.</p>)}

      {zoom && (
        <div className="lightbox" onClick={() => setZoom(null)} role="dialog" aria-label="Збільшене зображення">
          <img src={zoom} alt="Ілюстрація до питання (збільшено)" />
        </div>
      )}
    </article>
  )
}

export function ExplanationBlock({ explanation }: { explanation: Explanation }) {
  return (
    <div className="explanation">
      <p>{explanation.text}</p>
      <p className="small muted">
        {explanation.rules.length > 0 && <>ПДР: {explanation.rules.map((r) => (r.includes('.') ? `п. ${r}` : `розділ ${r}`)).join(', ')} · </>}
        {explanation.source === 'generated' ? 'Пояснення згенеровано автоматично (ШІ), перевіряйте за текстом ПДР.' : 'Офіційне пояснення.'}
      </p>
    </div>
  )
}
