import { questionsForCategory } from '../progress/progress.ts'
import { selectExamQuestions } from '../exam/select.ts'
import type { AppStore } from '../state/AppStore.ts'
import type { Session } from '../types/progress.ts'

/** Question ids for starting the same kind of test again from scratch. */
export function restartIds(store: AppStore, s: Session): string[] {
  const { bank } = store.data
  const { settings, stats } = store.getState()
  switch (s.mode) {
    case 'exam':
      return selectExamQuestions(questionsForCategory(bank, settings.category), { count: settings.examQuestionCount, now: Date.now(), history: (id) => stats.get(id) })
    case 'topic':
      return bank.questions.filter((q) => q.topicId === s.topicId).map((q) => q.id)
    case 'all':
      return questionsForCategory(bank, settings.category).map((q) => q.id)
    case 'mistakes':
      return bank.questions.filter((q) => stats.get(q.id)?.inMistakes && (!s.topicId || q.topicId === s.topicId)).map((q) => q.id)
    default:
      return s.questionIds
  }
}
