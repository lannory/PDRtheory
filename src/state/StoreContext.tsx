import { createContext, useContext, useSyncExternalStore } from 'react'
import type { AppState, AppStore } from './AppStore.ts'

export const StoreContext = createContext<AppStore | null>(null)

export function useStore(): AppStore {
  const store = useContext(StoreContext)
  if (!store) throw new Error('StoreContext is missing')
  return store
}

/** Subscribes to the whole app state (it is small and changes rarely). */
export function useAppState(): AppState {
  const store = useStore()
  return useSyncExternalStore(store.subscribe, store.getState)
}
