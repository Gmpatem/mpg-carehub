import { useEffect, useId, useRef } from 'react'
import type * as React from 'react'
import { X } from 'lucide-react'
import { cn } from '@/lib/cn'
import {
  registerScannerClaim,
  type ScanEvent,
  type ScanDiagnosticKind,
} from '@/lib/scanner'

export type PopupSize =
  | 'md'
  | 'patient'
  | 'edit'
  | 'select'
  | 'slip'
  | 'closed'
  | 'record'
  | 'admit'
  | 'discharge'
  | 'drugs'
  | 'report'
  | 'handover'
  | 'send'
  | 'receive'
  | 'stock'
  | 'remove'
  | 'link'
  | 'batch'
  | 'lg'

export interface PopupProps {
  open: boolean
  title: string
  subtitle?: React.ReactNode
  /** Optional status or helper shown at the right side of the header before X. */
  headerAside?: React.ReactNode
  size?: PopupSize
  /** Wider edges and flatter buttons, as in the pop-ups of the store. */
  roomy?: boolean
  closeLabel: string
  /** Called by Escape or the X button. Keeps drafts; Cancel buttons handle discarding. */
  onClose: () => void
  /** Optional scan handler: while this pop-up is on top, scans route only here. */
  onScan?: (event: ScanEvent) => void
  onDiagnostic?: (kind: ScanDiagnosticKind, rawCode: string) => void
  /** Optional footer buttons aligned right. */
  footer?: React.ReactNode
  /** Optional left footer content (e.g. Discard draft link or total summary). */
  footerStart?: React.ReactNode
  /** A quiet link between the two, such as Discard draft. */
  footerCenter?: React.ReactNode
  /** The main button fills the footer beside one small button (slips). */
  wideMain?: boolean
  /** Scroll body or let custom split layout manage its own scroll areas. */
  bodyScroll?: boolean
  bodyClassName?: string
  className?: string
  children: React.ReactNode
}

const SIZE_CLASSES: Record<PopupSize, string> = {
  md: 'md:w-popup-md md:max-h-full',
  patient: 'md:w-popup-patient md:max-h-full',
  edit: 'md:w-popup-edit md:max-h-full',
  select: 'md:w-popup-select md:max-h-full',
  slip: 'md:w-popup-slip md:max-h-full',
  closed: 'md:w-popup-closed md:max-h-full',
  record: 'md:w-popup-record md:max-h-full',
  admit: 'md:w-popup-admit-w md:h-popup-admit-h md:max-h-full',
  discharge: 'md:w-popup-discharge-w md:h-popup-discharge-h md:max-h-full',
  drugs: 'md:w-popup-drugs-w md:h-popup-drugs-h md:max-h-full',
  report: 'md:w-popup-report md:max-h-full',
  handover: 'md:w-popup-handover md:max-h-full',
  send: 'md:w-popup-send md:max-h-full',
  receive: 'md:w-popup-receive md:max-h-full',
  stock: 'md:w-popup-stock md:max-h-full',
  remove: 'md:w-popup-remove md:max-h-full',
  link: 'md:w-popup-link md:max-h-full',
  batch: 'md:w-popup-batch md:max-h-full',
  lg: 'md:w-popup-lg-w md:h-popup-lg-h md:max-h-full',
}

const popupStack: string[] = []

/** True while a pop-up is on top, so the page behind leaves its keys alone. */
export function isPopupOpen(): boolean {
  return popupStack.length > 0
}

function getFocusable(root: HTMLElement): HTMLElement[] {
  const selector = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
  ].join(',')
  return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(
    (el) => el.offsetParent !== null || el === document.activeElement,
  )
}

/**
 * Approved floating pop-up:
 * - Click outside does nothing.
 * - Escape / X closes (keeping draft) for only the topmost open pop-up.
 * - Focus is trapped inside and restored to the opener when closed.
 * - Barcode scans are claimed so only the topmost pop-up receives them.
 */
export function Popup({
  open,
  title,
  subtitle,
  headerAside,
  size = 'md',
  roomy = false,
  closeLabel,
  onClose,
  onScan,
  onDiagnostic,
  footer,
  footerStart,
  footerCenter,
  wideMain = false,
  bodyScroll = true,
  bodyClassName,
  className,
  children,
}: PopupProps) {
  const popupId = useId()
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const openerRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)
  const onScanRef = useRef(onScan)
  const diagnosticRef = useRef(onDiagnostic)
  useEffect(() => {
    diagnosticRef.current = onDiagnostic
  }, [onDiagnostic])

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    onScanRef.current = onScan
  }, [onScan])

  const capturesDiagnostics = Boolean(onDiagnostic)
  useEffect(() => {
    if (!open) return
    openerRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    popupStack.push(popupId)

    const releaseScan = registerScannerClaim({
      onDiagnostic: capturesDiagnostics
        ? (kind, rawCode) => diagnosticRef.current?.(kind, rawCode)
        : undefined,
      onScan: (ev) => {
        if (popupStack[popupStack.length - 1] !== popupId) return
        onScanRef.current?.(ev)
      },
    })

    const focusTimer = window.setTimeout(() => {
      const root = dialogRef.current
      if (!root) return
      if (root.contains(document.activeElement)) return
      const focusable = getFocusable(root)
      const auto = root.querySelector<HTMLElement>('[data-autofocus="true"]')
      if (auto) auto.focus()
      else if (focusable[0]) focusable[0].focus()
      else root.focus()
    }, 0)

    const onKeyDown = (e: KeyboardEvent) => {
      if (popupStack[popupStack.length - 1] !== popupId) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onCloseRef.current()
        return
      }
      if (e.key === 'Tab') {
        const root = dialogRef.current
        if (!root) return
        const focusable = getFocusable(root)
        if (focusable.length === 0) {
          e.preventDefault()
          return
        }
        const first = focusable[0]!
        const last = focusable[focusable.length - 1]!
        const active = document.activeElement
        if (e.shiftKey) {
          if (active === first || !root.contains(active)) {
            e.preventDefault()
            last.focus()
          }
        } else if (active === last || !root.contains(active)) {
          e.preventDefault()
          first.focus()
        }
      }
    }

    window.addEventListener('keydown', onKeyDown, true)

    return () => {
      window.clearTimeout(focusTimer)
      window.removeEventListener('keydown', onKeyDown, true)
      releaseScan()
      const idx = popupStack.lastIndexOf(popupId)
      if (idx !== -1) popupStack.splice(idx, 1)
      const opener = openerRef.current
      if (opener && opener.isConnected) {
        opener.focus()
      }
    }
  }, [open, popupId, capturesDiagnostics])

  if (!open) return null

  return (
    <div
      data-slot="popup-backdrop"
      className="fixed inset-0 z-50 flex items-center justify-center bg-veil p-0 md:px-10 md:py-3"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-slot="popup"
        data-size={size}
        className={cn(
          'flex h-full w-full max-h-full max-w-full flex-col overflow-hidden rounded-none bg-surface shadow-lg outline-none animate-dialog md:h-auto md:rounded-card',
          SIZE_CLASSES[size],
          className,
        )}
      >
        <header
          className={cn(
            'flex min-h-header shrink-0 items-center justify-between gap-3 border-b border-line py-3 pr-3 pl-5.5',
            size === 'drugs' && 'md:min-h-22',
            roomy && 'px-popup-body pr-4 md:min-h-17',
            roomy && subtitle && 'md:min-h-popup-head',
          )}
        >
          <div className="min-w-0 flex-1">
            <h2
              id={titleId}
              className="truncate text-dialog font-bold text-ink"
            >
              {title}
            </h2>
            {subtitle ? (
              <div className="mt-0.5 truncate text-table text-ink-quiet">
                {subtitle}
              </div>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {headerAside}
            <button
              type="button"
              aria-label={closeLabel}
              onClick={onClose}
              className="flex h-control-sm w-control-sm items-center justify-center rounded-md text-ink-quiet outline-none hover:bg-page hover:text-ink focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2"
            >
              <X className="h-5 w-5" aria-hidden />
            </button>
          </div>
        </header>

        <div
          className={cn(
            'min-h-0 flex-1',
            bodyScroll
              ? cn(
                  'overflow-y-auto',
                  roomy
                    ? 'px-4 py-5 md:px-popup-body md:py-popup-body'
                    : 'px-6 py-5',
                )
              : 'flex flex-col overflow-hidden',
            bodyClassName,
          )}
        >
          {children}
        </div>

        {footer || footerStart ? (
          <footer
            className={cn(
              'flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-line bg-surface',
              roomy
                ? 'px-4 py-3 md:min-h-popup-foot md:px-popup-body'
                : 'px-5.5 py-4 [&_[data-slot=button]]:min-h-11 [&_[data-slot=button]]:px-6',
            )}
          >
            <div className="flex min-w-0 items-center gap-2">{footerStart}</div>
            {footerCenter}
            <div
              className={cn(
                'flex flex-wrap items-center justify-end gap-2',
                wideMain && 'flex-1 [&_[data-slot=button]]:flex-1',
              )}
            >
              {footer}
            </div>
          </footer>
        ) : null}
      </div>
    </div>
  )
}
