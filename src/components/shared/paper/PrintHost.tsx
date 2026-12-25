import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export function PrintPortal({
  children,
  triggerKey,
  onAfterPrint,
}: {
  children: ReactNode
  triggerKey: string | number | null
  onAfterPrint?: () => void
}) {
  const [mountNode] = useState<HTMLDivElement | null>(() => {
    if (typeof document === 'undefined') return null
    const existing =
      document.querySelector<HTMLDivElement>('.print-only-portal')
    if (existing) return existing
    const el = document.createElement('div')
    el.className = 'print-only-portal'
    document.body.appendChild(el)
    return el
  })

  useEffect(() => {
    if (!triggerKey || typeof window === 'undefined') return

    const handleAfterPrint = () => {
      onAfterPrint?.()
    }
    window.addEventListener('afterprint', handleAfterPrint)
    const raf = window.requestAnimationFrame(() => {
      try {
        window.print()
      } catch {
        onAfterPrint?.()
      }
    })
    return () => {
      window.cancelAnimationFrame(raf)
      window.removeEventListener('afterprint', handleAfterPrint)
    }
  }, [triggerKey, onAfterPrint])

  if (!mountNode || !triggerKey) return null
  return createPortal(children, mountNode)
}
