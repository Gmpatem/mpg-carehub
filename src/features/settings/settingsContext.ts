import { createContext, useContext, type ReactNode } from 'react'

export type LeaveGuardFn = () => Promise<boolean> | boolean

export interface SettingsSectionContextValue {
  setHeaderAction: (node: ReactNode | null) => void
  registerLeaveGuard: (fn: LeaveGuardFn | null) => void
}

const SettingsSectionContext = createContext<SettingsSectionContextValue>({
  setHeaderAction: () => undefined,
  registerLeaveGuard: () => undefined,
})

export const SettingsSectionProvider = SettingsSectionContext.Provider

export function useSettingsSectionContext(): SettingsSectionContextValue {
  return useContext(SettingsSectionContext)
}
