import { createContext, useContext, useSyncExternalStore } from 'react'
import type { SyncController, SyncStatus } from './SyncController.ts'

export const SyncContext = createContext<SyncController | null>(null)

export function useSync(): SyncController {
  const sync = useContext(SyncContext)
  if (!sync) throw new Error('SyncContext is missing')
  return sync
}

export function useSyncStatus(): SyncStatus {
  const sync = useSync()
  return useSyncExternalStore(sync.subscribe, sync.getStatus)
}
