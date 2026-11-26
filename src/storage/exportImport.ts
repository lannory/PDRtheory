/** Export of progress to a JSON file and validated import back. */
import { DEFAULT_SETTINGS, type ProgressExport, type Session, type Settings } from '../types/progress.ts'
import type { ProgressSnapshot } from './StorageAdapter.ts'

export class ImportError extends Error {}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Parses and checks an exported progress file; throws ImportError with a Ukrainian message. */
export function parseProgressFile(text: string): ProgressSnapshot {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new ImportError('Файл не є коректним JSON.')
  }
  if (!isObj(data) || data.format !== 'pdr-progress') throw new ImportError('Це не файл прогресу цього сайту.')
  if (data.version !== 1) throw new ImportError(`Непідтримувана версія файлу: ${String(data.version)}.`)
  const { answers, stats, results } = data
  if (!Array.isArray(answers) || !Array.isArray(stats) || !Array.isArray(results)) throw new ImportError('У файлі бракує розділів answers / stats / results.')

  const badAnswer = answers.find((a) => !isObj(a) || typeof a.questionId !== 'string' || typeof a.chosen !== 'number' || typeof a.correct !== 'boolean' || typeof a.at !== 'number')
  if (badAnswer) throw new ImportError('Пошкоджений запис відповіді у файлі.')
  const badStat = stats.find((s) => !isObj(s) || typeof s.questionId !== 'string' || typeof s.seen !== 'number')
  if (badStat) throw new ImportError('Пошкоджений запис статистики у файлі.')
  const badResult = results.find((r) => !isObj(r) || typeof r.id !== 'string' || typeof r.finishedAt !== 'number')
  if (badResult) throw new ImportError('Пошкоджений запис результату у файлі.')

  const settings: Settings = { ...DEFAULT_SETTINGS, ...(isObj(data.settings) ? (data.settings as Partial<Settings>) : {}) }
  const isSession = (v: unknown): v is Session => isObj(v) && typeof v.id === 'string' && typeof v.mode === 'string' && Array.isArray(v.questionIds) && isObj(v.answers)
  const session = isSession(data.session) ? data.session : null
  const paused = Array.isArray(data.paused) ? data.paused.filter(isSession) : []
  return {
    paused,
    settings,
    answers: answers as ProgressExport['answers'],
    stats: stats as ProgressExport['stats'],
    results: results as ProgressExport['results'],
    session,
  }
}

/** File name like pdr-progress-2026-11-26.json */
export function exportFileName(now = new Date()): string {
  return `pdr-progress-${now.toISOString().slice(0, 10)}.json`
}
