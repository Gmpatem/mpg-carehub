import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export function PrintPortal({
  children,
  triggerKey,
  onAfterPrint,
  autoPrint = true,
  onReady,
  onOutputError,
}: {
  children: ReactNode
  triggerKey: string | number | null
  onAfterPrint?: () => void
  /** False for an automatic document download, without opening print preview. */
  autoPrint?: boolean
  /** Prepares a downloadable copy from the same committed paper. */
  onReady?: (root: HTMLDivElement) => Promise<void>
  onOutputError?: (stage: 'download' | 'print') => void
}) {
  const onAfterPrintRef = useRef(onAfterPrint)
  const onReadyRef = useRef(onReady)
  const onOutputErrorRef = useRef(onOutputError)
  const lastPrintedKeyRef = useRef<string | number | null>(null)

  useEffect(() => {
    onAfterPrintRef.current = onAfterPrint
    onReadyRef.current = onReady
    onOutputErrorRef.current = onOutputError
  })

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
    if (!triggerKey || typeof window === 'undefined') {
      lastPrintedKeyRef.current = null
      return
    }
    if (lastPrintedKeyRef.current === triggerKey) return
    lastPrintedKeyRef.current = triggerKey
    let cancelled = false

    const handleAfterPrint = () => {
      onAfterPrintRef.current?.()
    }
    window.addEventListener('afterprint', handleAfterPrint)
    const prepare = async () => {
      const readyForJob = onReadyRef.current
      const errorForJob = onOutputErrorRef.current
      if (mountNode && onReadyRef.current) {
        try {
          await readyForJob?.(mountNode)
        } catch {
          if (!cancelled) errorForJob?.('download')
        }
      }
      if (cancelled) return
      if (autoPrint) {
        try {
          window.print()
        } catch {
          onOutputErrorRef.current?.('print')
          onAfterPrintRef.current?.()
        }
      } else {
        onAfterPrintRef.current?.()
      }
    }
    const raf = window.requestAnimationFrame(() => {
      void prepare()
    })
    return () => {
      cancelled = true
      window.cancelAnimationFrame(raf)
      window.removeEventListener('afterprint', handleAfterPrint)
    }
  }, [triggerKey, autoPrint, mountNode])

  if (!mountNode || !triggerKey) return null
  return createPortal(children, mountNode)
}
