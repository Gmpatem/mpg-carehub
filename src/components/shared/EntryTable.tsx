import * as React from 'react'
import { useRef, useState } from 'react'
import { cn } from 'cn'
import { CheckIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

export interface EntryTableColumn<T extends { id: string }> {
  key: string
  header: string
  align?: 'left' | 'right' | 'center'
  inputMode?: 'text' | 'numeric'
  getValue: (row: T) => string
  getError?: (row: T) => string | undefined
  onChange: (rowId: string, nextValue: string) => void
  onCommitRow?: (rowId: string) => void
  placeholder?: string
}

export interface EntryTableRowState {
  status: 'saved' | 'pending' | 'new'
  statusLabel?: string
}

export interface EntryTableProps<T extends { id: string }> {
  columns: readonly EntryTableColumn<T>[]
  rows: readonly T[]
  getRowState: (row: T) => EntryTableRowState
  /** Label for the final status column. */
  statusHeader: string
  /** Optional button to reveal rows beyond the initial 100-row window. */
  showMoreLabel?: string
  className?: string
}

export function EntryTable<T extends { id: string }>({
  columns,
  rows,
  getRowState,
  statusHeader,
  showMoreLabel,
  className,
}: EntryTableProps<T>) {
  const [windowLimit, setWindowLimit] = useState(100)
  const cellRefs = useRef<Map<string, HTMLInputElement>>(new Map())
  const visibleRows = rows.slice(0, windowLimit)

  const focusCell = (rowIndex: number, colIndex: number) => {
    const targetRow = visibleRows[rowIndex]
    const targetCol = columns[colIndex]
    if (!targetRow || !targetCol) return
    cellRefs.current.get(`${targetRow.id}:${targetCol.key}`)?.focus()
  }

  const handleCellKeyDown = (
    event: React.KeyboardEvent<HTMLInputElement>,
    rowIndex: number,
    colIndex: number,
  ) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      if (colIndex + 1 < columns.length) {
        focusCell(rowIndex, colIndex + 1)
      } else if (rowIndex + 1 < visibleRows.length) {
        focusCell(rowIndex + 1, 0)
      }
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (rowIndex + 1 < visibleRows.length) {
        focusCell(rowIndex + 1, colIndex)
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (rowIndex > 0) {
        focusCell(rowIndex - 1, colIndex)
      }
    }
  }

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
          <TableRow className="h-heading">
            {columns.map((col) => (
              <TableHead
                key={col.key}
                className={cn(col.align === 'right' && 'text-right')}
              >
                {col.header}
              </TableHead>
            ))}
            <TableHead>{statusHeader}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {visibleRows.map((row, rowIndex) => {
            const state = getRowState(row)
            return (
              <TableRow key={row.id} data-row-id={row.id}>
                {columns.map((col, colIndex) => {
                  const error = col.getError?.(row)
                  const cellKey = `${row.id}:${col.key}`
                  return (
                    <TableCell key={col.key} className="align-top py-2">
                      <div className="flex flex-col gap-1">
                        <input
                          ref={(node) => {
                            if (node) cellRefs.current.set(cellKey, node)
                            else cellRefs.current.delete(cellKey)
                          }}
                          type="text"
                          inputMode={col.inputMode}
                          aria-label={`${col.header} ${rowIndex + 1}`}
                          aria-invalid={error ? true : undefined}
                          value={col.getValue(row)}
                          placeholder={col.placeholder}
                          onChange={(event) =>
                            col.onChange(row.id, event.target.value)
                          }
                          onBlur={() => col.onCommitRow?.(row.id)}
                          onKeyDown={(event) =>
                            handleCellKeyDown(event, rowIndex, colIndex)
                          }
                          className={cn(
                            'h-control-sm w-full rounded-md border border-control bg-surface px-3 text-base text-ink outline-none placeholder:text-ink-quiet focus-visible:border-2 focus-visible:border-main focus-visible:ring-3 focus-visible:ring-field-ring aria-invalid:border-2 aria-invalid:border-danger aria-invalid:ring-3 aria-invalid:ring-field-ring-bad',
                            col.align === 'right' && 'text-right tabular-nums',
                          )}
                        />
                        {error ? (
                          <span className="text-sm font-bold text-bad-ink">
                            {error}
                          </span>
                        ) : null}
                      </div>
                    </TableCell>
                  )
                })}
                <TableCell className="whitespace-nowrap">
                  {state.status === 'saved' && state.statusLabel ? (
                    <span className="inline-flex items-center gap-1 text-sm font-bold text-ok-ink">
                      <CheckIcon className="size-4 animate-tick" />
                      <span>{state.statusLabel}</span>
                    </span>
                  ) : state.status === 'pending' && state.statusLabel ? (
                    <span className="text-sm font-semibold text-warn-ink">
                      {state.statusLabel}
                    </span>
                  ) : null}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
      {rows.length > visibleRows.length && showMoreLabel ? (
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
