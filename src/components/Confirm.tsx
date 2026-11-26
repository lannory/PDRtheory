import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'

export interface ConfirmOptions {
  title: string
  body?: ReactNode
  confirmText?: string
  cancelText?: string
  danger?: boolean
}

type Ask = (opts: ConfirmOptions) => Promise<boolean>

const ConfirmContext = createContext<Ask | null>(null)

/** Promise-based confirmation dialog: `if (await confirm({...})) ...` */
export function useConfirm(): Ask {
  const ask = useContext(ConfirmContext)
  if (!ask) throw new Error('ConfirmProvider is missing')
  return ask
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<(ConfirmOptions & { resolve: (v: boolean) => void }) | null>(null)
  const ask = useCallback<Ask>((opts) => new Promise((resolve) => setState({ ...opts, resolve })), [])
  const close = (v: boolean) => {
    state?.resolve(v)
    setState(null)
  }
  return (
    <ConfirmContext.Provider value={ask}>
      {children}
      {state && <Dialog opts={state} onClose={close} />}
    </ConfirmContext.Provider>
  )
}

function Dialog({ opts, onClose }: { opts: ConfirmOptions; onClose: (v: boolean) => void }) {
  const okRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    okRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="modal-backdrop" onClick={() => onClose(false)}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="confirm-title" onClick={(e) => e.stopPropagation()}>
        <h2 id="confirm-title">{opts.title}</h2>
        {opts.body && <div className="muted">{opts.body}</div>}
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 16 }}>
          {opts.cancelText !== '' && (
            <button className="btn" onClick={() => onClose(false)}>
              {opts.cancelText ?? 'Скасувати'}
            </button>
          )}
          <button ref={okRef} className={`btn ${opts.danger ? 'danger' : 'primary'}`} onClick={() => onClose(true)}>
            {opts.confirmText ?? 'Так'}
          </button>
        </div>
      </div>
    </div>
  )
}
