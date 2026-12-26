import { createContext, useContext } from 'react'
import type * as React from 'react'

export interface AppHeaderOverride {
  title?: string
  detail?: React.ReactNode
  actions?: React.ReactNode
  /** When true, main outlet fills edge-to-edge with no outer padding (QueuePage / HomePage). */
  flush?: boolean
}

export interface AppHeaderContextValue {
  hasAppHeader: boolean
  setHeader: (override: AppHeaderOverride | null) => void
  openNotifications: () => void
  unreadCount: number
}

export const AppHeaderContext = createContext<AppHeaderContextValue>({
  hasAppHeader: false,
  setHeader: () => undefined,
  openNotifications: () => undefined,
  unreadCount: 0,
})

export function useAppHeader(): AppHeaderContextValue {
  return useContext(AppHeaderContext)
}
