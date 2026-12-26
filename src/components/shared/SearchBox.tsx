import * as React from 'react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { cn } from '@/lib/cn'

export interface SearchBoxResult {
  id: string
  /** Primary bold line (e.g. item or patient name). */
  name: string
  /** Secondary quiet info (e.g. stock count or service category). */
  meta?: string
  /** Right-aligned price or status text. */
  trailing?: string
  disabled?: boolean
}

export interface SearchBoxProps {
  /** Input label (visually hidden if rendered under a page heading, or visible above). */
  label: string
  /** Show the label visibly above the input box. */
  visibleLabel?: boolean
  /** Placeholder text inside the search box. */
  placeholder: string
  /** Current search text. */
  value: string
  onChange: (value: string) => void
  /** Up to 8 matching results shown below the box. */
  results: readonly SearchBoxResult[]
  /** Query string that produced `results`. When provided, Enter waits until it matches `value`. */
  resultsQuery?: string
  /** Whether results for the current `value` are still loading. */
  loading?: boolean
  /** Called when the user picks a result via click or Enter. */
  onSelect: (result: SearchBoxResult) => void
  /** Message shown when query is non-empty and results is empty. */
  emptyText: string
  /** Optional action row always kept visible at the bottom of the dropdown (e.g. New patient). */
  footerAction?: { label: string; onClick: () => void }
  /** Focus automatically when the page opens (default true). */
  autoFocus?: boolean
  /** Keep focus and clear value after selecting a result (default true). */
  clearOnSelect?: boolean
  className?: string
}

export function SearchBox({
  label,
  visibleLabel = false,
  placeholder,
  value,
  onChange,
  results,
  resultsQuery,
  loading = false,
  onSelect,
  emptyText,
  footerAction,
  autoFocus = true,
  clearOnSelect = true,
  className,
}: SearchBoxProps) {
  const inputId = useId()
  const listId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const pendingEnterQueryRef = useRef<string | null>(null)
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null)
  const [activeIndex, setActiveIndex] = useState(0)
  const [open, setOpen] = useState(false)

  const visibleResults = useMemo(() => results.slice(0, 8), [results])
  const hasQuery = value.trim().length > 0
  const showDropdown =
    open &&
    hasQuery &&
    (visibleResults.length > 0 || Boolean(emptyText) || Boolean(footerAction))
  const isFresh =
    !loading && (resultsQuery === undefined ? true : resultsQuery === value)
  const safeActiveIndex = activeIndex < visibleResults.length ? activeIndex : 0

  const choose = React.useCallback(
    (result: SearchBoxResult) => {
      pendingEnterQueryRef.current = null
      onSelect(result)
      if (clearOnSelect) {
        onChange('')
      }
      setOpen(false)
      inputRef.current?.focus()
    },
    [onSelect, clearOnSelect, onChange],
  )

  useEffect(() => {
    const waitingQuery = pendingEnterQueryRef.current
    if (waitingQuery === null) return
    if (waitingQuery !== value) {
      pendingEnterQueryRef.current = null
      return
    }
    if (!hasQuery) {
      pendingEnterQueryRef.current = null
      return
    }
    if (!isFresh) return
    pendingEnterQueryRef.current = null
    if (visibleResults[0]) {
      choose(visibleResults[0])
    }
  }, [isFresh, value, hasQuery, visibleResults, choose])

  const handleKeyDown: React.KeyboardEventHandler<HTMLInputElement> = (
    event,
  ) => {
    if (!hasQuery) {
      pendingEnterQueryRef.current = null
      if (event.key === 'Escape' && value) {
        onChange('')
        setOpen(false)
      }
      return
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setOpen(true)
      setActiveIndex((prev) =>
        visibleResults.length ? (prev + 1) % visibleResults.length : 0,
      )
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setOpen(true)
      setActiveIndex((prev) =>
        visibleResults.length
          ? (prev - 1 + visibleResults.length) % visibleResults.length
          : 0,
      )
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (!isFresh) {
        pendingEnterQueryRef.current = value
        return
      }
      if (visibleResults[safeActiveIndex]) {
        choose(visibleResults[safeActiveIndex])
      }
    } else if (event.key === 'Escape') {
      event.preventDefault()
      pendingEnterQueryRef.current = null
      onChange('')
      setOpen(false)
    }
  }

  return (
    <div data-slot="search-box" className={cn('relative w-full', className)}>
      <label
        htmlFor={inputId}
        className={
          visibleLabel
            ? 'mb-1 block text-base font-medium text-ink-soft'
            : 'sr-only'
        }
      >
        {label}
      </label>
      <input
        ref={inputRef}
        id={inputId}
        type="search"
        role="combobox"
        aria-expanded={showDropdown}
        aria-controls={listId}
        aria-activedescendant={
          showDropdown && isFresh && visibleResults[safeActiveIndex]
            ? `${listId}-${visibleResults[safeActiveIndex].id}`
            : undefined
        }
        autoFocus={autoFocus}
        value={value}
        placeholder={placeholder}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          pendingEnterQueryRef.current = null
          setOpen(false)
        }}
        onChange={(event) => {
          pendingEnterQueryRef.current = null
          setActiveIndex(0)
          onChange(event.target.value)
          setOpen(true)
        }}
        onKeyDown={handleKeyDown}
        className="h-control w-full rounded-md border-2 border-main bg-surface px-3 text-base text-ink outline-none placeholder:text-ink-quiet focus-visible:ring-3 focus-visible:ring-field-ring"
      />

      {showDropdown ? (
        <ul
          id={listId}
          role="listbox"
          className="absolute top-full right-0 left-0 z-40 mt-1 overflow-hidden rounded-md border border-line bg-surface shadow-lg animate-dialog"
        >
          {visibleResults.length > 0 ? (
            visibleResults.map((result, index) => {
              const highlighted = index === safeActiveIndex
              return (
                <li
                  key={result.id}
                  id={`${listId}-${result.id}`}
                  role="option"
                  aria-selected={highlighted}
                  onMouseDown={(event) => {
                    event.preventDefault()
                    choose(result)
                  }}
                  onMouseMove={(event) => {
                    const prev = lastPointerRef.current
                    if (
                      prev === null ||
                      (prev.x === event.clientX && prev.y === event.clientY)
                    ) {
                      lastPointerRef.current = {
                        x: event.clientX,
                        y: event.clientY,
                      }
                      return
                    }
                    lastPointerRef.current = {
                      x: event.clientX,
                      y: event.clientY,
                    }
                    if (activeIndex !== index) {
                      setActiveIndex(index)
                    }
                  }}
                  className={cn(
                    'flex min-h-control cursor-pointer items-center justify-between gap-4 border-b border-line-soft px-3 py-2 text-base last:border-b-0',
                    highlighted
                      ? 'bg-main-soft text-main-dark'
                      : 'bg-surface text-ink',
                  )}
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="font-bold leading-snug">
                      {result.name}
                    </span>
                    {result.meta ? (
                      <span className="text-sm text-ink-quiet">
                        {result.meta}
                      </span>
                    ) : null}
                  </div>
                  {result.trailing ? (
                    <span className="shrink-0 font-semibold tabular-nums">
                      {result.trailing}
                    </span>
                  ) : null}
                </li>
              )
            })
          ) : isFresh ? (
            <li className="px-3 py-3 text-base text-ink-quiet">{emptyText}</li>
          ) : null}
          {footerAction ? (
            <li className="border-t border-line bg-page">
              <button
                type="button"
                onMouseDown={(event) => {
                  event.preventDefault()
                  footerAction.onClick()
                  setOpen(false)
                }}
                className="flex min-h-control w-full cursor-pointer items-center px-3 py-2 text-left text-base font-semibold text-main-dark outline-none hover:bg-main-soft focus-visible:outline-3 focus-visible:outline-focus focus-visible:-outline-offset-3"
              >
                {footerAction.label}
              </button>
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  )
}
