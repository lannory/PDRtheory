import { useEffect, useState, type FormEvent } from 'react'
import { useConfirm } from '../components/Confirm.tsx'
import { dateTime, nAnswers, nTests } from '../lib/format.ts'
import { useAppState } from '../state/StoreContext.tsx'
import { ApiError } from '../sync/api.ts'
import { useSync, useSyncStatus } from '../sync/SyncContext.tsx'
import type { SyncState } from '../sync/SyncController.ts'

const STATE_LABEL: Record<SyncState, string> = {
  off: 'Не увімкнено',
  expired: 'Потрібно увійти знову',
  idle: 'Синхронізовано',
  syncing: 'Синхронізація…',
  offline: "Немає з'єднання — зміни збережено тут і буде надіслано пізніше",
  error: 'Помилка синхронізації',
}

export function AccountPage() {
  const status = useSyncStatus()
  const { user, state } = status
  return (
    <div className="stack">
      <h1>Акаунт</h1>
      {user && state !== 'expired' ? <LoggedIn /> : <LoginForm expiredEmail={state === 'expired' ? user?.email : undefined} />}
    </div>
  )
}

function LoggedIn() {
  const sync = useSync()
  const status = useSyncStatus()
  const { answers, results } = useAppState()
  const confirm = useConfirm()
  const [busy, setBusy] = useState(false)

  const logout = async () => {
    const ok = await confirm({
      title: 'Вийти з акаунту?',
      body: 'Прогрес залишиться в акаунті, а з цього пристрою буде видалений. Увійдіть знову — і він повернеться.',
      confirmText: 'Вийти',
    })
    if (!ok) return
    setBusy(true)
    try {
      if (await sync.logout()) return
      const force = await confirm({
        title: 'Є несинхронізовані зміни',
        body: 'Не вдалося надіслати останні зміни на сервер. Якщо вийти зараз, вони буде втрачено.',
        confirmText: 'Однаково вийти',
        danger: true,
      })
      if (force) await sync.logout(true)
    } finally {
      setBusy(false)
    }
  }

  const stateClass = status.state === 'idle' ? 'ok' : status.state === 'error' ? 'bad' : status.state === 'offline' ? 'warn' : 'muted'

  return (
    <section className="card stack">
      <h2>{status.user?.email}</h2>
      <p style={{ margin: 0 }}>
        Прогрес ({nAnswers(answers.length)}, {nTests(results.length)} та іспитів) синхронізується з акаунтом — увійдіть з цим email на іншому пристрої, і статистика буде там.
      </p>
      <p className={`small ${stateClass}`} role="status" style={{ margin: 0 }}>
        {STATE_LABEL[status.state]}
        {status.state === 'error' && status.error ? `: ${status.error}` : ''}
        {status.lastSyncAt && status.state !== 'syncing' ? ` · востаннє ${dateTime(status.lastSyncAt)}` : ''}
        {status.pending > 0 && status.state !== 'syncing' ? ` · очікує надсилання: ${status.pending}` : ''}
      </p>
      <div className="row">
        <button className="btn" disabled={busy || status.state === 'syncing'} onClick={() => void sync.syncNow()}>
          Синхронізувати зараз
        </button>
        <span className="spacer" />
        <button className="btn" disabled={busy} onClick={() => void logout()}>
          Вийти
        </button>
      </div>
    </section>
  )
}

function LoginForm({ expiredEmail }: { expiredEmail?: string }) {
  const sync = useSync()
  const { answers } = useAppState()
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [email, setEmail] = useState(expiredEmail ?? '')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [server, setServer] = useState<boolean | null>(null)

  useEffect(() => {
    let alive = true
    void sync.serverAvailable().then((ok) => alive && setServer(ok))
    return () => {
      alive = false
    }
  }, [sync])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    if (mode === 'register' && password.length < 8) return setError('Пароль має бути не коротший за 8 символів.')
    setBusy(true)
    try {
      await sync.login(email.trim(), password, mode)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не вдалося увійти.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card stack">
      <h2>{mode === 'login' ? 'Вхід' : 'Реєстрація'}</h2>
      {expiredEmail ? (
        <p className="warn" style={{ margin: 0 }}>
          Сесія для {expiredEmail} завершилась. Увійдіть знову, щоб продовжити синхронізацію — зміни, зроблені тим часом, не загубляться.
        </p>
      ) : (
        <p className="muted" style={{ margin: 0 }}>
          Увійдіть, щоб користуватися сайтом з кількох пристроїв і не втрачати статистику.
          {answers.length > 0 && ` Прогрес із цього браузера (${nAnswers(answers.length)}) буде додано до акаунту.`}
        </p>
      )}
      {server === false && (
        <p className="bad" role="alert" style={{ margin: 0 }}>
          Сервер синхронізації недоступний. Спробуйте пізніше.
        </p>
      )}
      <form className="stack" onSubmit={(e) => void submit(e)}>
        <label className="field">
          <span>Email</span>
          <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="field">
          <span>Пароль{mode === 'register' && <span className="muted"> (щонайменше 8 символів)</span>}</span>
          <input
            type="password"
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            required
            minLength={mode === 'register' ? 8 : undefined}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && (
          <p className="bad" role="alert" style={{ margin: 0 }}>
            {error}
          </p>
        )}
        <div className="row">
          <button type="submit" className="btn primary" disabled={busy}>
            {mode === 'login' ? 'Увійти' : 'Зареєструватися'}
          </button>
          <button
            type="button"
            className="btn ghost"
            onClick={() => {
              setMode(mode === 'login' ? 'register' : 'login')
              setError(null)
            }}
          >
            {mode === 'login' ? 'Створити акаунт' : 'У мене вже є акаунт'}
          </button>
        </div>
      </form>
    </section>
  )
}
