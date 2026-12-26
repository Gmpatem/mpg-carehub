import { createContext, useContext } from 'react'
import type * as React from 'react'

export interface AppHeaderOverride {
  title?: string
  detail?: React.ReactNode
  actions?: React.ReactNode
}

export interface AppHeaderContextValue {
  setHeader: (override: AppHeaderOverride | null) => void
  openNotifications: () => void
  unreadCount: number
}

export const AppHeaderContext = createContext<AppHeaderContextValue>({
  setHeader: () => undefined,
  openNotifications: () => undefined,
  unreadCount: 0,
})

export function useAppHeader(): AppHeaderContextValue {
  return useContext(AppHeaderContext)
}
