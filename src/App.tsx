import { useEffect, useState } from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router'
import { AppStore, indexBank } from './state/AppStore.ts'
import { StoreContext, useAppState } from './state/StoreContext.tsx'
import { IndexedDbStorage } from './storage/indexedDb.ts'
import { MemoryStorage } from './storage/memory.ts'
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
import { AccountPage } from './pages/AccountPage.tsx'
import { AuthClient } from './sync/api.ts'
import { Outbox } from './sync/outbox.ts'
import { SyncContext } from './sync/SyncContext.tsx'
import { SyncController } from './sync/SyncController.ts'
import { SyncedStorage } from './sync/SyncedStorage.ts'

interface Services {
  store: AppStore
  sync: SyncController
}

async function createServices(): Promise<Services> {
  const outbox = new Outbox()
  let storage: SyncedStorage
  let snapshot
  try {
    storage = new SyncedStorage(new IndexedDbStorage(), outbox)
    snapshot = await storage.load()
  } catch (e) {
    console.error('IndexedDB unavailable, progress will not be saved', e)
    storage = new SyncedStorage(new MemoryStorage(), outbox)
    snapshot = await storage.load()
  }
  const [bank, explanations] = await Promise.all([loadBank(), loadExplanations()])
  const store = new AppStore(storage, indexBank(bank, explanations), snapshot)
  return { store, sync: new SyncController(store, storage, outbox, new AuthClient()) }
}

export default function App() {
  const [services, setServices] = useState<Services | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let created: Services | null = null
    let alive = true
    createServices().then(
      (s) => {
        if (!alive) return
        created = s
        s.sync.start()
        setServices(s)
      },
      (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    )
    return () => {
      alive = false
      created?.sync.stop()
    }
  }, [])

  if (error)
    return (
      <div className="loading" role="alert">
        Помилка: {error}
      </div>
    )
  if (!services) return <div className="loading">Завантаження питань…</div>

  return (
    <StoreContext.Provider value={services.store}>
      <SyncContext.Provider value={services.sync}>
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
                  <Route path="account" element={<AccountPage />} />
                  <Route path="question/:id" element={<QuestionPage />} />
                  <Route path="test" element={<TestPage />} />
                  <Route path="result/:id" element={<ResultPage />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Route>
              </Routes>
            </ResumeGate>
          </HashRouter>
        </ConfirmProvider>
      </SyncContext.Provider>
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
