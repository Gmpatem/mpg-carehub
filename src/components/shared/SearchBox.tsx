import * as React from 'react'
import { useId, useRef, useState } from 'react'
import { cn } from 'cn'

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
  /** Placeholder text inside the search box. */
  placeholder: string
  /** Current search text. */
  value: string
  onChange: (value: string) => void
  /** Up to 8 matching results shown below the box. */
  results: readonly SearchBoxResult[]
  /** Called when the user picks a result via click or Enter. */
  onSelect: (result: SearchBoxResult) => void
  /** Message shown when query is non-empty and results is empty. */
  emptyText: string
  /** Focus automatically when the page opens (default true). */
  autoFocus?: boolean
  /** Keep focus and clear value after selecting a result (default true). */
  clearOnSelect?: boolean
  className?: string
}

export function SearchBox({
  label,
  placeholder,
  value,
  onChange,
  results,
  onSelect,
  emptyText,
  autoFocus = true,
  clearOnSelect = true,
  className,
}: SearchBoxProps) {
  const inputId = useId()
  const listId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [activeIndex, setActiveIndex] = useState(0)
  const [open, setOpen] = useState(false)

  const visibleResults = results.slice(0, 8)
  const hasQuery = value.trim().length > 0
  const showDropdown = open && hasQuery
  const safeActiveIndex = activeIndex < visibleResults.length ? activeIndex : 0

  const choose = (result: SearchBoxResult) => {
    onSelect(result)
    if (clearOnSelect) {
      onChange('')
    }
    setOpen(false)
    inputRef.current?.focus()
  }

  const handleKeyDown: React.KeyboardEventHandler<HTMLInputElement> = (
    event,
  ) => {
    if (!hasQuery) {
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
    } else if (event.key === 'Enter' && visibleResults[safeActiveIndex]) {
      event.preventDefault()
      choose(visibleResults[safeActiveIndex])
    } else if (event.key === 'Escape') {
      event.preventDefault()
      onChange('')
      setOpen(false)
    }
  }

  return (
    <div data-slot="search-box" className={cn('relative w-full', className)}>
      <label htmlFor={inputId} className="sr-only">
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
          showDropdown && visibleResults[safeActiveIndex]
            ? `${listId}-${visibleResults[safeActiveIndex].id}`
            : undefined
        }
        autoFocus={autoFocus}
        value={value}
        placeholder={placeholder}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onChange={(event) => {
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
                  onMouseEnter={() => setActiveIndex(index)}
                  className={cn(
                    'flex min-h-control cursor-pointer items-center justify-between gap-4 border-b border-line-soft px-3 py-2 text-base last:border-b-0',
                    highlighted
                      ? 'bg-main-soft text-main-dark'
                      : 'bg-surface text-ink',
                  )}
                >
                  <div className="flex min-w-0 flex-1 items-baseline gap-3">
                    <span className="truncate font-bold">{result.name}</span>
                    {result.meta ? (
                      <span className="shrink-0 text-sm text-ink-quiet">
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
          ) : (
            <li className="px-3 py-3 text-base text-ink-quiet">{emptyText}</li>
          )}
        </ul>
      ) : null}
    </div>
  )
}
