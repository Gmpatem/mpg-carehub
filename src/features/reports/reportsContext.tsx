import { createContext, useContext } from 'react'
import type { ExcelSheetSpec } from '@/lib/exportExcel'

export interface ReportsExportSpec {
  fileName: string
  sheets: ExcelSheetSpec[]
}

export interface ReportsLayoutContextValue {
  setHeading: (heading: string) => void
  setExportSpec: (spec: ReportsExportSpec | null) => void
}

const ReportsLayoutContext = createContext<ReportsLayoutContextValue | null>(
  null,
)

export function ReportsLayoutProvider({
  value,
  children,
}: {
  value: ReportsLayoutContextValue
  children: React.ReactNode
}) {
  return (
    <ReportsLayoutContext.Provider value={value}>
      {children}
    </ReportsLayoutContext.Provider>
  )
}

export function useReportsLayoutContext(): ReportsLayoutContextValue {
  const ctx = useContext(ReportsLayoutContext)
  if (!ctx) {
    throw new Error('useReportsLayoutContext must be used inside ReportsPage')
  }
  return ctx
}
