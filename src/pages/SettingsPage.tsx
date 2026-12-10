import { useRef, useState } from 'react'
import { Link } from 'react-router'
import { useAppState, useStore } from '../state/StoreContext.tsx'
import { useConfirm } from '../components/Confirm.tsx'
import { allCategories, questionsForCategory } from '../progress/progress.ts'
import { exportFileName, ImportError, parseProgressFile } from '../storage/exportImport.ts'
import { DEFAULT_SETTINGS, type Settings } from '../types/progress.ts'
import { useSyncStatus } from '../sync/SyncContext.tsx'
import { nAnswers, nTests } from '../lib/format.ts'

export function SettingsPage() {
  const store = useStore()
  const { settings, answers, results } = useAppState()
  const confirm = useConfirm()
  const sync = useSyncStatus()
  const synced = sync.user !== null
  const everywhere = synced ? ' — у цьому браузері та в акаунті на всіх пристроях' : ' у цьому браузері'
  const fileRef = useRef<HTMLInputElement>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const cats = allCategories(store.data.bank)
  const set = (patch: Partial<Settings>) => store.updateSettings(patch)
  const num = (v: string, min: number, max: number) => Math.max(min, Math.min(max, Math.round(Number(v) || min)))

  const exportFile = () => {
    const blob = new Blob([JSON.stringify(store.exportProgress(), null, 1)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = exportFileName()
    a.click()
    URL.revokeObjectURL(url)
    setMessage({ ok: true, text: 'Файл прогресу збережено.' })
  }

  const importFile = async (file: File) => {
    try {
      const snapshot = parseProgressFile(await file.text())
      const ok = await confirm({
        title: 'Імпортувати прогрес?',
        body: `У файлі: відповідей ${snapshot.answers.length}, тестів та іспитів ${snapshot.results.length}. Поточний прогрес буде замінено${everywhere}.`,
        confirmText: 'Замінити',
        danger: true,
      })
      if (!ok) return
      await store.replaceProgress(snapshot)
      setMessage({ ok: true, text: 'Прогрес імпортовано.' })
    } catch (e) {
      setMessage({ ok: false, text: e instanceof ImportError ? e.message : 'Не вдалося прочитати файл.' })
    } finally {
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const reset = async () => {
    const ok = await confirm({
      title: 'Скинути весь прогрес?',
      body: `Буде видалено історію відповідей, статистику, список помилок і незавершені тести${everywhere}. Скасувати це неможливо — спершу можна експортувати прогрес у файл.`,
      confirmText: 'Скинути',
      danger: true,
    })
    if (!ok) return
    await store.replaceProgress({ settings, answers: [], stats: [], results: [], session: null, paused: [] })
    setMessage({ ok: true, text: 'Прогрес скинуто.' })
  }

  return (
    <div className="stack">
      <h1>Налаштування</h1>

      <section className="card stack">
        <h2>Навчання</h2>
        <label className="row">
          <span style={{ minWidth: 220 }}>Категорія прав</span>
          <select value={settings.category} onChange={(e) => set({ category: e.target.value })}>
            {cats.map((c) => (
              <option key={c} value={c}>
                {c} — {questionsForCategory(store.data.bank, c).length} питань
              </option>
            ))}
          </select>
        </label>
        <label className="row">
          <span style={{ minWidth: 220 }}>Питання зникає з «помилок» після</span>
          <input type="number" min={1} max={10} value={settings.mistakesStreakToClear} onChange={(e) => set({ mistakesStreakToClear: num(e.target.value, 1, 10) })} style={{ width: 80 }} />
          <span className="muted">правильних відповідей поспіль</span>
        </label>
        <div>
          <label className="row check">
            <input type="checkbox" checked={settings.autoAdvance} onChange={(e) => set({ autoAdvance: e.target.checked })} aria-describedby="auto-advance-hint" />
            <span>Після правильної відповіді одразу переходити до наступного питання</span>
          </label>
          <p id="auto-advance-hint" className="muted small" style={{ margin: '4px 0 0' }}>
            Після помилки питання лишається на екрані, щоб можна було прочитати пояснення. На іспиті перехід і так автоматичний.
          </p>
        </div>
      </section>

      <section className="card stack">
        <h2>Іспит</h2>
        <p className="muted small" style={{ margin: 0 }}>
          За замовчуванням як у ТСЦ: {DEFAULT_SETTINGS.examQuestionCount} питань, {DEFAULT_SETTINGS.examMinutes} хвилин, не більше {DEFAULT_SETTINGS.examMaxMistakes} помилок.
        </p>
        <label className="row">
          <span style={{ minWidth: 220 }}>Кількість питань</span>
          <input type="number" min={5} max={50} value={settings.examQuestionCount} onChange={(e) => set({ examQuestionCount: num(e.target.value, 5, 50) })} style={{ width: 80 }} />
        </label>
        <label className="row">
          <span style={{ minWidth: 220 }}>Час, хвилин</span>
          <input type="number" min={1} max={120} value={settings.examMinutes} onChange={(e) => set({ examMinutes: num(e.target.value, 1, 120) })} style={{ width: 80 }} />
        </label>
        <label className="row">
          <span style={{ minWidth: 220 }}>Допустимо помилок</span>
          <input type="number" min={0} max={10} value={settings.examMaxMistakes} onChange={(e) => set({ examMaxMistakes: num(e.target.value, 0, 10) })} style={{ width: 80 }} />
        </label>
        <div>
          <button
            className="btn small"
            onClick={() => set({ examQuestionCount: DEFAULT_SETTINGS.examQuestionCount, examMinutes: DEFAULT_SETTINGS.examMinutes, examMaxMistakes: DEFAULT_SETTINGS.examMaxMistakes })}
          >
            Як на справжньому іспиті
          </button>
        </div>
      </section>

      <section className="card stack">
        <h2>Вигляд</h2>
        <label className="row">
          <span style={{ minWidth: 220 }}>Тема оформлення</span>
          <select value={settings.theme} onChange={(e) => set({ theme: e.target.value as Settings['theme'] })}>
            <option value="dark">Темна</option>
            <option value="light">Світла</option>
            <option value="system">Як у системі</option>
          </select>
        </label>
      </section>

      <section className="card stack">
        <h2>Прогрес</h2>
        <p className="muted small" style={{ margin: 0 }}>
          {synced ? (
            <>
              Прогрес ({nAnswers(answers.length)}, {nTests(results.length)} та іспитів) синхронізується з акаунтом <Link to="/account">{sync.user?.email}</Link>.
            </>
          ) : (
            <>
              Прогрес зберігається в цьому браузері ({answers.length} відповідей, {results.length} тестів та іспитів). <Link to="/account">Увійдіть в акаунт</Link>, щоб користуватися
              ним з кількох пристроїв, або збережіть його у файл.
            </>
          )}
        </p>
        <div className="row">
          <button className="btn primary" onClick={exportFile}>
            Експортувати у файл
          </button>
          <button className="btn" onClick={() => fileRef.current?.click()}>
            Імпортувати з файлу
          </button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => e.target.files?.[0] && void importFile(e.target.files[0])} />
          <span className="spacer" />
          <button className="btn danger" onClick={() => void reset()}>
            Скинути прогрес
          </button>
        </div>
        {message && (
          <p className={message.ok ? 'ok' : 'bad'} role="status" style={{ margin: 0 }}>
            {message.text}
          </p>
        )}
      </section>
    </div>
  )
}
