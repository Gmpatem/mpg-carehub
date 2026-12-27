import { FileText } from 'lucide-react'
import type { ReactNode } from 'react'

export function OfficeNote({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-md border border-main-chosen-line bg-main-area-bg px-4 py-3 text-sm text-main-dark">
      <FileText aria-hidden className="h-4 w-4 shrink-0" />
      <div>{children}</div>
    </div>
  )
}
