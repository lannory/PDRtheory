import { useEffect, useState } from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router'
import { AppStore, indexBank } from './state/AppStore.ts'
import { StoreContext, useAppState } from './state/StoreContext.tsx'
import { IndexedDbStorage } from './storage/indexedDb.ts'
import { MemoryStorage } from './storage/memory.ts'
import type { StorageAdapter } from './storage/StorageAdapter.ts'
import { loadBank, loadExplanations } from './data/loadData.ts'
import { ConfirmProvider } from './components/Confirm.tsx'
import { Layout } from './components/Layout.tsx'
import { ResumeGate } from './components/ResumeGate.tsx'
import { HomePage } from './pages/HomePage.tsx'
import { TopicsPage } from './pages/TopicsPage.tsx'
import { TestPage } from './pages/TestPage.tsx'
import { ResultPage } from './pages/ResultPage.tsx'
import { AllPage } from './pages/AllPage.tsx'
import { ExamPage } from './pages/ExamPage.tsx'
import { MistakesPage } from './pages/MistakesPage.tsx'
import { SettingsPage } from './pages/SettingsPage.tsx'
import { QuestionPage } from './pages/QuestionPage.tsx'
import { StatsPage } from './pages/StatsPage.tsx'

async function createStore(): Promise<AppStore> {
  let storage: StorageAdapter
  let snapshot
  try {
    storage = new IndexedDbStorage()
    snapshot = await storage.load()
  } catch (e) {
    console.error('IndexedDB unavailable, progress will not be saved', e)
    storage = new MemoryStorage()
    snapshot = await storage.load()
  }
  const [bank, explanations] = await Promise.all([loadBank(), loadExplanations()])
  return new AppStore(storage, indexBank(bank, explanations), snapshot)
}

export default function App() {
  const [store, setStore] = useState<AppStore | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    createStore().then(setStore, (e: unknown) => setError(e instanceof Error ? e.message : String(e)))
  }, [])

  if (error)
    return (
      <div className="loading" role="alert">
        Помилка: {error}
      </div>
    )
  if (!store) return <div className="loading">Завантаження питань…</div>

  return (
    <StoreContext.Provider value={store}>
      <Theme />
      <ConfirmProvider>
        <HashRouter>
          <ResumeGate>
            <Routes>
              <Route element={<Layout />}>
                <Route index element={<HomePage />} />
                <Route path="topics" element={<TopicsPage />} />
                <Route path="all" element={<AllPage />} />
                <Route path="exam" element={<ExamPage />} />
                <Route path="mistakes" element={<MistakesPage />} />
                <Route path="stats" element={<StatsPage />} />
                <Route path="settings" element={<SettingsPage />} />
                <Route path="question/:id" element={<QuestionPage />} />
                <Route path="test" element={<TestPage />} />
                <Route path="result/:id" element={<ResultPage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Route>
            </Routes>
          </ResumeGate>
        </HashRouter>
      </ConfirmProvider>
    </StoreContext.Provider>
  )
}

/** Applies the theme setting to <html data-theme>. */
function Theme() {
  const { settings } = useAppState()
  useEffect(() => {
    const root = document.documentElement
    const apply = () => {
      const dark = settings.theme === 'dark' || (settings.theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
      root.dataset.theme = dark ? 'dark' : 'light'
    }
    apply()
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [settings.theme])
  return null
}
