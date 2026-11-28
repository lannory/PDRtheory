import { NavLink, Outlet } from 'react-router'
import { useAppState, useStore } from '../state/StoreContext.tsx'
import { useSyncStatus } from '../sync/SyncContext.tsx'

const icons = {
  home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z',
  topics: 'M4 5h16M4 12h16M4 19h10',
  exam: 'M9 4h6l1 2h3v15H5V6h3zM9 12l2 2 4-4',
  mistakes: 'M12 3 2 20h20zM12 9v5M12 17h.01',
  stats: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
}

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  )
}

const links = [
  { to: '/', label: 'Головна', icon: icons.home, end: true },
  { to: '/topics', label: 'Теми', icon: icons.topics },
  { to: '/all', label: 'Усі підряд', icon: null },
  { to: '/exam', label: 'Іспит', icon: icons.exam },
  { to: '/mistakes', label: 'Помилки', icon: icons.mistakes },
  { to: '/stats', label: 'Статистика', icon: icons.stats },
  { to: '/settings', label: 'Налаштування', icon: null },
  { to: '/account', label: 'Акаунт', icon: null },
]

export function Layout() {
  const { storageError } = useAppState()
  const store = useStore()
  const sync = useSyncStatus()
  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-inner">
          <NavLink to="/" className="brand">
            ПДР · іспит
          </NavLink>
          <nav className="topnav" aria-label="Розділи">
            {links.map((l) => (
              <NavLink key={l.to} to={l.to} end={l.end}>
                {l.label}
              </NavLink>
            ))}
          </nav>
          <NavLink to="/account" className="btn ghost small mobile-only" aria-label="Акаунт">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <circle cx="12" cy="8" r="4" />
              <path d="M4 21c0-4 4-6 8-6s8 2 8 6" />
            </svg>
          </NavLink>
          <NavLink to="/settings" className="btn ghost small mobile-only" aria-label="Налаштування">
            ⚙
          </NavLink>
        </div>
      </header>
      <main>
        {storageError && (
          <div className="alert" role="alert" style={{ marginBottom: 16 }}>
            {storageError}{' '}
            <button className="btn small" onClick={() => store.dismissStorageError()}>
              Закрити
            </button>
          </div>
        )}
        {sync.state === 'expired' && (
          <div className="alert" role="alert" style={{ marginBottom: 16 }}>
            Сесія завершилась — прогрес не синхронізується. <NavLink to="/account">Увійти знову</NavLink>
          </div>
        )}
        <Outlet />
      </main>
      <nav className="bottomnav" aria-label="Розділи">
        {links
          .filter((l) => l.icon)
          .map((l) => (
            <NavLink key={l.to} to={l.to} end={l.end}>
              <Icon d={l.icon!} />
              {l.label}
            </NavLink>
          ))}
      </nav>
    </div>
  )
}
