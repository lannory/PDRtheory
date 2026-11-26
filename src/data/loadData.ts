/** Loads the static question bank (and explanations, when present) shipped with the site. */
import type { Explanation, QuestionBank } from '../types/question.ts'

export async function loadBank(): Promise<QuestionBank> {
  const res = await fetch('data/questions.json')
  if (!res.ok) throw new Error(`Не вдалося завантажити питання (${res.status})`)
  return (await res.json()) as QuestionBank
}

/** Generated explanations: { questionId: Explanation }. Missing file → no explanations. */
export async function loadExplanations(): Promise<Record<string, Explanation>> {
  try {
    const res = await fetch('data/explanations.json')
    if (!res.ok) return {}
    const data = (await res.json()) as { explanations?: Record<string, Explanation> }
    return data.explanations ?? {}
  } catch {
    return {}
  }
}
