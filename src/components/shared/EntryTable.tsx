import * as React from 'react'
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { cn } from 'cn'
import { CheckIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Status } from '@/components/shared/Status'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

export interface EntryTableSelectOption {
  value: string
  label: string
}

export interface EntryTableColumn<T extends { id: string }> {
  key: string
  header: string
  kind?: 'text' | 'select' | 'display-link'
  align?: 'left' | 'right' | 'center'
  inputMode?: 'text' | 'numeric'
  getValue: (row: T) => string
  displayValue?: (raw: string, row: T) => string
  getSubtitle?: (row: T) => string | undefined
  getError?: (row: T) => string | undefined
  options?: readonly EntryTableSelectOption[]
  onChange?: (rowId: string, nextValue: string) => void
  onCommitRow?: (
    rowId: string,
    meta?: { advance?: boolean },
  ) => void | string | 'error'
  onLinkClick?: (rowId: string) => void
  placeholder?: string
}

export interface EntryTableRowState {
  status: 'saved' | 'pending' | 'new' | 'warn' | 'rejected'
  statusLabel?: string
}

export interface EntryTableProps<T extends { id: string }> {
  columns: readonly EntryTableColumn<T>[]
  rows: readonly T[]
  getRowState: (row: T) => EntryTableRowState
  /** Label for the final status column. */
  statusHeader: string
  /** Optional trailing action header & cell renderer per row. */
  actionHeader?: string
  renderRowAction?: (row: T) => React.ReactNode
  /** Optional button to reveal rows beyond the initial 100-row window. */
  showMoreLabel?: string
  /** Keep the final row visible even when rows exceed the initial window. */
  pinLastRow?: boolean
  /** Optional extra status cell decorator (used in tests/gallery without live-app overhead). */
  renderStatusExtra?: (row: T) => React.ReactNode
  className?: string
}

interface MemoEntryRowProps<T extends { id: string }> {
  row: T
  rowIndex: number
  columns: readonly EntryTableColumn<T>[]
  getRowState: (row: T) => EntryTableRowState
  registerCellRef: (
    key: string,
    node: HTMLInputElement | HTMLSelectElement | null,
  ) => void
  onCellKeyDown: (
    event: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement>,
    rowIndex: number,
    colIndex: number,
    isSelect: boolean,
  ) => void
  renderRowAction?: (row: T) => React.ReactNode
  renderStatusExtra?: (row: T) => React.ReactNode
}

function EntryRowInner<T extends { id: string }>({
  row,
  rowIndex,
  columns,
  getRowState,
  registerCellRef,
  onCellKeyDown,
  renderRowAction,
  renderStatusExtra,
}: MemoEntryRowProps<T>) {
  const state = getRowState(row)
  const [focusedColKey, setFocusedColKey] = useState<string | null>(null)
  const pendingSelectColRef = useRef<string | null>(null)
  const inputRefs = useRef<Map<string, HTMLInputElement>>(new Map())

  useEffect(() => {
    const colKey = pendingSelectColRef.current
    if (!colKey || focusedColKey !== colKey) return
    pendingSelectColRef.current = null
    const node = inputRefs.current.get(colKey)
    if (node && document.activeElement === node) {
      node.select()
    }
  }, [focusedColKey])

  return (
    <TableRow
      data-row-id={row.id}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          for (const col of columns) {
            if (col.onCommitRow) {
              col.onCommitRow(row.id)
              break
            }
          }
        }
      }}
    >
      {columns.map((col, colIndex) => {
        const error = col.getError?.(row)
        const cellKey = `${row.id}:${col.key}`
        const kind = col.kind ?? 'text'

        if (kind === 'display-link') {
          const subtitle = col.getSubtitle?.(row)
          return (
            <TableCell key={col.key} className="py-2 align-middle">
              <div className="flex flex-col">
                <button
                  type="button"
                  onClick={() => col.onLinkClick?.(row.id)}
                  className="text-left font-semibold text-ink underline underline-offset-4 outline-none focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2"
                >
                  {col.getValue(row)}
                </button>
                {subtitle ? (
                  <span className="text-sm text-ink-quiet">{subtitle}</span>
                ) : null}
              </div>
            </TableCell>
          )
        }

        if (kind === 'select') {
          return (
            <TableCell key={col.key} className="py-2 align-top">
              <select
                ref={(node) => registerCellRef(cellKey, node)}
                aria-label={`${col.header} ${rowIndex + 1}`}
                value={col.getValue(row)}
                onChange={(event) => {
                  col.onChange?.(row.id, event.target.value)
                }}
                onKeyDown={(event) =>
                  onCellKeyDown(event, rowIndex, colIndex, true)
                }
                className="h-control-sm w-full rounded-md border border-control bg-surface px-2 text-base text-ink outline-none focus-visible:border-2 focus-visible:border-main focus-visible:ring-3 focus-visible:ring-field-ring"
              >
                {(col.options ?? []).map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </TableCell>
          )
        }

        const isFocused = focusedColKey === col.key
        const rawValue = col.getValue(row)
        const displayedValue =
          !isFocused && col.displayValue
            ? col.displayValue(rawValue, row)
            : rawValue

        return (
          <TableCell key={col.key} className="py-2 align-top">
            <div className="flex flex-col gap-1">
              <input
                ref={(node) => {
                  registerCellRef(cellKey, node)
                  if (node) inputRefs.current.set(col.key, node)
                  else inputRefs.current.delete(col.key)
                }}
                type="text"
                inputMode={col.inputMode}
                aria-label={`${col.header} ${rowIndex + 1}`}
                aria-invalid={error ? true : undefined}
                value={displayedValue}
                placeholder={col.placeholder}
                onFocus={(event) => {
                  if (col.displayValue) {
                    pendingSelectColRef.current = col.key
                    setFocusedColKey(col.key)
                  } else {
                    setFocusedColKey(col.key)
                    event.currentTarget.select()
                  }
                }}
                onMouseUp={(event) => {
                  // Prevent the mouseup after initial focus from collapsing selection
                  if (pendingSelectColRef.current === col.key) {
                    event.preventDefault()
                  }
                }}
                onBlur={() =>
                  setFocusedColKey((cur) => (cur === col.key ? null : cur))
                }
                onChange={(event) => col.onChange?.(row.id, event.target.value)}
                onKeyDown={(event) =>
                  onCellKeyDown(event, rowIndex, colIndex, false)
                }
                className={cn(
                  'h-control-sm w-full rounded-md border border-control bg-surface px-3 text-base text-ink outline-none placeholder:text-ink-quiet focus-visible:border-2 focus-visible:border-main focus-visible:ring-3 focus-visible:ring-field-ring aria-invalid:border-2 aria-invalid:border-danger aria-invalid:ring-3 aria-invalid:ring-field-ring-bad',
                  col.align === 'right' && 'text-right tabular-nums',
                )}
              />
              {error ? (
                <span className="text-sm font-bold text-bad-ink">{error}</span>
              ) : null}
            </div>
          </TableCell>
        )
      })}
      <TableCell className="whitespace-nowrap align-middle">
        {state.status === 'saved' && state.statusLabel ? (
          <span className="inline-flex items-center gap-1 text-sm font-bold text-ok-ink">
            <CheckIcon className="size-4 animate-tick" />
            <span>{state.statusLabel}</span>
          </span>
        ) : state.status === 'rejected' && state.statusLabel ? (
          <Status tone="bad" label={state.statusLabel} />
        ) : state.status === 'warn' && state.statusLabel ? (
          <Status tone="warn" label={state.statusLabel} />
        ) : state.status === 'pending' && state.statusLabel ? (
          <span className="text-sm font-semibold text-warn-ink">
            {state.statusLabel}
          </span>
        ) : null}
        {renderStatusExtra?.(row)}
      </TableCell>
      {renderRowAction ? (
        <TableCell className="text-right whitespace-nowrap align-middle">
          {renderRowAction(row)}
        </TableCell>
      ) : null}
    </TableRow>
  )
}

const MemoEntryRow = memo(EntryRowInner) as typeof EntryRowInner

export function EntryTable<T extends { id: string }>({
  columns,
  rows,
  getRowState,
  statusHeader,
  actionHeader,
  renderRowAction,
  showMoreLabel,
  pinLastRow = false,
  renderStatusExtra,
  className,
}: EntryTableProps<T>) {
  const [windowLimit, setWindowLimit] = useState(100)
  const cellRefs = useRef<Map<string, HTMLInputElement | HTMLSelectElement>>(
    new Map(),
  )
  const pendingFocusRef = useRef<{ rowId: string; colKey: string } | null>(null)
  const hiddenCount =
    pinLastRow && rows.length > windowLimit
      ? Math.max(0, rows.length - 1 - windowLimit)
      : Math.max(0, rows.length - windowLimit)
  const visibleRows =
    pinLastRow && rows.length > windowLimit
      ? [...rows.slice(0, windowLimit), rows[rows.length - 1]]
      : rows.slice(0, windowLimit)

  const navStateRef = useRef({ rows, visibleRows, columns, windowLimit })
  useEffect(() => {
    navStateRef.current = { rows, visibleRows, columns, windowLimit }
  })

  useLayoutEffect(() => {
    const target = pendingFocusRef.current
    if (!target) return
    const node = cellRefs.current.get(`${target.rowId}:${target.colKey}`)
    if (node) {
      pendingFocusRef.current = null
      node.focus()
    }
  })

  const registerCellRef = useCallback(
    (key: string, node: HTMLInputElement | HTMLSelectElement | null) => {
      if (node) cellRefs.current.set(key, node)
      else cellRefs.current.delete(key)
    },
    [],
  )

  const handleCellKeyDown = useCallback(
    (
      event: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement>,
      rowIndex: number,
      colIndex: number,
      isSelect: boolean,
    ) => {
      const {
        rows: allRows,
        visibleRows: curRows,
        columns: curCols,
        windowLimit: curLimit,
      } = navStateRef.current
      const focusableCols = curCols
        .map((c, idx) => (c.kind === 'display-link' ? -1 : idx))
        .filter((idx) => idx !== -1)

      const focusCell = (r: number, c: number) => {
        const targetRow = curRows[r]
        const targetCol = curCols[c]
        if (!targetRow || !targetCol) return
        cellRefs.current.get(`${targetRow.id}:${targetCol.key}`)?.focus()
      }

      const curFocusPos = focusableCols.indexOf(colIndex)
      const isLastCol =
        curFocusPos !== -1 && curFocusPos === focusableCols.length - 1

      if (
        event.key === 'Enter' ||
        (event.key === 'Tab' && !event.shiftKey && isLastCol)
      ) {
        event.preventDefault()
        if (curFocusPos !== -1 && curFocusPos + 1 < focusableCols.length) {
          focusCell(rowIndex, focusableCols[curFocusPos + 1])
          return
        }

        const currentRow = curRows[rowIndex]
        const firstCol = curCols[focusableCols[0] ?? 0]
        if (!currentRow || !firstCol) return

        const fullIdx = allRows.findIndex((r) => r.id === currentRow.id)
        const commitFn = curCols.find((c) => c.onCommitRow)?.onCommitRow
        const result = commitFn
          ? commitFn(currentRow.id, { advance: true })
          : undefined
        if (result === 'error') {
          return
        }

        if (typeof result === 'string' && result.length > 0) {
          if (allRows.length >= curLimit) {
            setWindowLimit((prev) => Math.max(prev + 100, allRows.length + 2))
          }
          const direct = cellRefs.current.get(`${result}:${firstCol.key}`)
          if (direct) {
            direct.focus()
          } else {
            pendingFocusRef.current = { rowId: result, colKey: firstCol.key }
          }
          return
        }

        if (fullIdx !== -1 && fullIdx + 1 < allRows.length) {
          const nextRow = allRows[fullIdx + 1]
          const visibleIdx = curRows.findIndex((r) => r.id === nextRow.id)
          if (visibleIdx !== -1) {
            focusCell(visibleIdx, focusableCols[0] ?? 0)
          } else {
            setWindowLimit((prev) => Math.max(prev + 100, fullIdx + 2))
            pendingFocusRef.current = {
              rowId: nextRow.id,
              colKey: firstCol.key,
            }
          }
          return
        }

        if (rowIndex + 1 < curRows.length) {
          focusCell(rowIndex + 1, focusableCols[0] ?? 0)
        }
      } else if (!isSelect && event.key === 'ArrowDown') {
        event.preventDefault()
        if (rowIndex + 1 < curRows.length) {
          focusCell(rowIndex + 1, colIndex)
        }
      } else if (!isSelect && event.key === 'ArrowUp') {
        event.preventDefault()
        if (rowIndex > 0) {
          focusCell(rowIndex - 1, colIndex)
        }
      }
    },
    [],
  )

  return (
    <div
      data-slot="entry-table"
      className={cn(
        'overflow-hidden rounded-md border border-line bg-surface',
        className,
      )}
    >
      <Table>
        <TableHeader>
          <TableRow variant="heading">
            {columns.map((col) => (
              <TableHead
                key={col.key}
                className={cn(col.align === 'right' && 'text-right')}
              >
                {col.header}
              </TableHead>
            ))}
            <TableHead>{statusHeader}</TableHead>
            {renderRowAction ? (
              <TableHead className="text-right">{actionHeader ?? ''}</TableHead>
            ) : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {visibleRows.map((row, rowIndex) => (
            <MemoEntryRow
              key={row.id}
              row={row}
              rowIndex={rowIndex}
              columns={columns}
              getRowState={getRowState}
              registerCellRef={registerCellRef}
              onCellKeyDown={handleCellKeyDown}
              renderRowAction={renderRowAction}
              renderStatusExtra={renderStatusExtra}
            />
          ))}
        </TableBody>
      </Table>
      {hiddenCount > 0 && showMoreLabel ? (
        <div className="flex justify-center border-t border-line-soft p-3">
          <Button
            type="button"
            variant="other"
            onClick={() => setWindowLimit((prev) => prev + 100)}
          >
            {showMoreLabel}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
