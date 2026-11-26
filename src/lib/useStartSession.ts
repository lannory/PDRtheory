import { useNavigate } from 'react-router'
import type { Mode, Session } from '../types/progress.ts'
import type { AppData } from '../state/AppStore.ts'
import { useStore } from '../state/StoreContext.tsx'
import { useConfirm } from '../components/Confirm.tsx'
import { nQuestions } from './format.ts'

/** Human label of a session: "Тема 16.2 · Проїзд перехресть". */
export function sessionLabel(s: Pick<Session, 'mode' | 'topicId'>, data: AppData): string {
  const topic = s.topicId ? data.topicById.get(s.topicId) : undefined
  switch (s.mode) {
    case 'topic':
      return topic ? `Тема ${topic.id} · ${topic.title}` : 'Тема'
    case 'mistakes':
      return topic ? `Помилки · тема ${topic.id}` : 'Робота над помилками'
    case 'exam':
      return 'Іспит'
    case 'all':
      return 'Усі питання підряд'
    case 'single':
      return 'Окреме питання'
  }
}

export interface StartRequest {
  mode: Mode
  questionIds: string[]
  topicId?: string
  current?: number
  /** Continue a matching unfinished session without asking (e.g. jumping to a number). */
  continueSilently?: boolean
}

/**
 * Starts a test. If another test is unfinished, asks first; if the same kind
 * of test is unfinished (same mode and topic), offers to continue it.
 */
export function useStartSession() {
  const store = useStore()
  const confirm = useConfirm()
  const navigate = useNavigate()

  return async function start(req: StartRequest): Promise<boolean> {
    const active = store.getState().session
    if (active) {
      const label = sessionLabel(active, store.data)
      const answered = Object.keys(active.answers).length
      const same = active.mode === req.mode && active.topicId === req.topicId && active.mode !== 'single'
      if (same && req.continueSilently) {
        if (req.current !== undefined) store.setCurrent(req.current)
        navigate('/test')
        return true
      }
      if (same) {
        const cont = await confirm({
          title: 'Продовжити?',
          body: `«${label}» не завершено: відповідей ${answered} з ${active.questionIds.length}.`,
          confirmText: 'Продовжити',
          cancelText: 'Почати заново',
        })
        if (cont) {
          if (req.current !== undefined) store.setCurrent(req.current)
          navigate('/test')
          return true
        }
      } else {
        const ok = await confirm({
          title: 'Почати новий тест?',
          body: `Незавершений тест «${label}» (${answered} з ${nQuestions(active.questionIds.length)}) буде закрито. Відповіді, які ви вже дали, залишаться в статистиці.`,
          confirmText: 'Почати новий',
        })
        if (!ok) return false
      }
    }
    if (!req.questionIds.length) return false
    store.startSession(req.mode, req.questionIds, { topicId: req.topicId, current: req.current })
    navigate('/test')
    return true
  }
}
