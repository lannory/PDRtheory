/** In-memory StorageAdapter (tests, or when IndexedDB is unavailable). */
import type { AnswerRecord, QuestionStat, Session, SessionResult, Settings } from '../types/progress.ts'
import type { ProgressSnapshot, StorageAdapter } from './StorageAdapter.ts'

const clone = <T>(v: T): T => structuredClone(v)

export class MemoryStorage implements StorageAdapter {
  private settings: Settings | null = null
  private session: Session | null = null
  private paused: Session[] = []
  private answers: AnswerRecord[] = []
  private stats = new Map<string, QuestionStat>()
  private results = new Map<string, SessionResult>()

  async load(): Promise<ProgressSnapshot> {
    return clone({
      settings: this.settings,
      session: this.session,
      paused: this.paused,
      answers: this.answers,
      stats: [...this.stats.values()],
      results: [...this.results.values()].sort((a, b) => a.finishedAt - b.finishedAt),
    })
  }

  async saveSettings(settings: Settings): Promise<void> {
    this.settings = clone(settings)
  }

  async addAnswer(answer: AnswerRecord, stat: QuestionStat): Promise<void> {
    this.answers.push(clone(answer))
    this.stats.set(stat.questionId, clone(stat))
  }

  async addResult(result: SessionResult): Promise<void> {
    this.results.set(result.id, clone(result))
  }

  async saveSession(session: Session | null): Promise<void> {
    this.session = clone(session)
  }

  async savePaused(sessions: Session[]): Promise<void> {
    this.paused = clone(sessions)
  }

  async replaceAll(data: ProgressSnapshot): Promise<void> {
    this.settings = clone(data.settings)
    this.session = clone(data.session)
    this.paused = clone(data.paused)
    this.answers = clone(data.answers)
    this.stats = new Map(data.stats.map((s) => [s.questionId, clone(s)]))
    this.results = new Map(data.results.map((r) => [r.id, clone(r)]))
  }
}
