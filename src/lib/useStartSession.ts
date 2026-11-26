import { useNavigate } from 'react-router'
import type { Mode, Session } from '../types/progress.ts'
import { findUnfinished, type AppData } from '../state/AppStore.ts'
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

/** Opens an unfinished test (on screen or paused). */
export function useResumeSession() {
  const store = useStore()
  const navigate = useNavigate()
  return (id: string, current?: number) => {
    if (!store.resumeSession(id)) return
    if (current !== undefined) store.setCurrent(current)
    navigate('/test')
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
 * Starts a test. Unfinished tests of other kinds are not touched — they are
 * paused and can be continued later. If a test of the same kind (same mode and
 * topic) is unfinished, offers to continue it.
 */
export function useStartSession() {
  const store = useStore()
  const confirm = useConfirm()
  const navigate = useNavigate()

  return async function start(req: StartRequest): Promise<boolean> {
    const existing = req.mode === 'single' ? null : findUnfinished(store.getState(), req.mode, req.topicId)
    if (existing) {
      const resume = () => {
        store.resumeSession(existing.id)
        if (req.current !== undefined) store.setCurrent(req.current)
        navigate('/test')
        return true
      }
      if (req.continueSilently) return resume()
      const cont = await confirm({
        title: 'Продовжити?',
        body: `«${sessionLabel(existing, store.data)}» не завершено: відповідей ${Object.keys(existing.answers).length} з ${nQuestions(existing.questionIds.length)}.`,
        confirmText: 'Продовжити',
        cancelText: 'Почати заново',
      })
      if (cont) return resume()
    }
    if (!req.questionIds.length) return false
    store.startSession(req.mode, req.questionIds, { topicId: req.topicId, current: req.current })
    navigate('/test')
    return true
  }
}
