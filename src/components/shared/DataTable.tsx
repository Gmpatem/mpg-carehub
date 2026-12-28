import * as React from 'react'
import { memo, useState } from 'react'
import { cn } from '@/lib/cn'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

export interface DataTableColumn<T extends { id: string }> {
  key: string
  header: string
  align?: 'left' | 'right' | 'center'
  /** Hide on tablet widths (900-1199 px), e.g. Price column on Bill. */
  hideOnCompact?: boolean
  render: (row: T) => React.ReactNode
}

export interface DataTableProps<T extends { id: string }> {
  columns: readonly DataTableColumn<T>[]
  rows: readonly T[]
  /** Optional totals footer cells keyed by column key. */
  totals?: Partial<Record<string, React.ReactNode>>
  /** Row IDs that should play the single glow highlight. */
  highlightedIds?: ReadonlySet<string>
  /** Optional click/Enter handler for list rows (renders first cell as an underlined link). */
  onRowOpen?: (row: T) => void
  /** Number of rows shown before "Show more" (default 50). */
  pageSize?: number
  /** Label for the "Show more" button (required when rows may exceed pageSize). */
  showMoreLabel?: string
  /** Empty state rendered inside when rows is empty. */
  empty?: React.ReactNode
  /** Tighter horizontal cell padding for wide inline-entry tables. */
  compact?: boolean
  /** Stack each row as a card below 640px (desktop unchanged). */
  mobileCards?: boolean
  /** Approved office tables: tinted headings and comfortable operational rows. */
  office?: boolean
  footer?: React.ReactNode
  className?: string
}

interface MemoRowProps<T extends { id: string }> {
  row: T
  columns: readonly DataTableColumn<T>[]
  highlighted: boolean
  compact?: boolean
  mobileCards?: boolean
  office?: boolean
  onRowOpen?: (row: T) => void
}

function RowInner<T extends { id: string }>({
  row,
  columns,
  highlighted,
  compact,
  mobileCards,
  office,
  onRowOpen,
}: MemoRowProps<T>) {
  return (
    <TableRow
      data-row-id={row.id}
      data-highlighted={highlighted ? 'true' : undefined}
      onClick={onRowOpen ? () => onRowOpen(row) : undefined}
      className={cn(
        office && 'h-office-row',
        highlighted && 'animate-glow',
        onRowOpen && 'cursor-pointer hover:bg-page',
        mobileCards &&
          'max-sm:flex max-sm:h-auto max-sm:min-h-fit max-sm:flex-col max-sm:gap-1.5 max-sm:rounded-md max-sm:border max-sm:border-line max-sm:bg-surface max-sm:p-3',
      )}
    >
      {columns.map((col, index) => {
        const content = col.render(row)
        const isFirst = index === 0
        return (
          <TableCell
            key={col.key}
            data-mobile-label={
              mobileCards && !isFirst && col.header ? col.header : undefined
            }
            className={cn(
              compact && 'px-2',
              isFirst && 'font-semibold',
              col.align === 'right' && 'text-right tabular-nums',
              col.align === 'center' && 'text-center',
              col.hideOnCompact && 'hidden lg:table-cell',
              mobileCards &&
                'max-sm:flex max-sm:w-full max-sm:items-center max-sm:justify-between max-sm:gap-3 max-sm:border-0 max-sm:p-0 max-sm:text-left max-sm:whitespace-normal',
              mobileCards &&
                !isFirst &&
                col.header &&
                'max-sm:before:shrink-0 max-sm:before:text-xs max-sm:before:font-semibold max-sm:before:text-ink-quiet max-sm:before:content-[attr(data-mobile-label)]',
            )}
          >
            {isFirst && onRowOpen ? (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation()
                  onRowOpen(row)
                }}
                className={cn(
                  'text-left font-semibold outline-none focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2',
                  !office && 'underline underline-offset-4',
                  mobileCards && 'max-sm:min-h-11',
                )}
              >
                {content}
              </button>
            ) : mobileCards && !isFirst ? (
              <div className="min-w-0 max-sm:flex max-sm:items-center max-sm:justify-end">
                {content}
              </div>
            ) : (
              content
            )}
          </TableCell>
        )
      })}
    </TableRow>
  )
}

function shallowEqualRow(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): boolean {
  if (a === b) return true
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false
  for (const k of keysA) {
    if (!Object.is(a[k], b[k])) return false
  }
  return true
}

const MemoTableRow = memo(RowInner, (prev, next) => {
  return (
    prev.columns === next.columns &&
    prev.highlighted === next.highlighted &&
    prev.compact === next.compact &&
    prev.mobileCards === next.mobileCards &&
    prev.office === next.office &&
    prev.onRowOpen === next.onRowOpen &&
    shallowEqualRow(
      prev.row as Record<string, unknown>,
      next.row as Record<string, unknown>,
    )
  )
}) as typeof RowInner

function DataTableInner<T extends { id: string }>({
  columns,
  rows,
  totals,
  highlightedIds,
  onRowOpen,
  pageSize = 50,
  showMoreLabel,
  empty,
  compact,
  mobileCards,
  office,
  footer,
  className,
}: DataTableProps<T>) {
  const [limit, setLimit] = useState(pageSize)

  if (rows.length === 0 && empty) {
    return <>{empty}</>
  }

  const visibleRows = rows.slice(0, limit)
  const hasMore = rows.length > visibleRows.length

  return (
    <div
      data-slot="data-table"
      className={cn(
        'overflow-hidden rounded-md border border-line bg-surface',
        className,
      )}
    >
      <Table className={cn(mobileCards && 'max-sm:block')}>
        <TableHeader
          className={cn(office && 'bg-info-bg', mobileCards && 'max-sm:hidden')}
        >
          <TableRow variant="heading">
            {columns.map((col) => (
              <TableHead
                key={col.key}
                className={cn(
                  compact && 'px-2',
                  col.align === 'right' && 'text-right',
                  col.align === 'center' && 'text-center',
                  col.hideOnCompact && 'hidden lg:table-cell',
                )}
              >
                {col.header}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody
          className={cn(
            mobileCards &&
              'max-sm:flex max-sm:flex-col max-sm:gap-2 max-sm:p-2',
          )}
        >
          {visibleRows.map((row) => (
            <MemoTableRow
              key={row.id}
              row={row}
              columns={columns}
              highlighted={highlightedIds?.has(row.id) ?? false}
              compact={compact}
              mobileCards={mobileCards}
              office={office}
              onRowOpen={onRowOpen}
            />
          ))}
        </TableBody>
        {totals ? (
          <TableFooter>
            <TableRow>
              {columns.map((col) => (
                <TableCell
                  key={col.key}
                  className={cn(
                    compact && 'px-2',
                    'font-bold',
                    col.align === 'right' && 'text-right tabular-nums',
                    col.align === 'center' && 'text-center',
                    col.hideOnCompact && 'hidden lg:table-cell',
                  )}
                >
                  {totals[col.key] ?? null}
                </TableCell>
              ))}
            </TableRow>
          </TableFooter>
        ) : null}
      </Table>
      {footer ? (
        <div className="border-t border-line px-3 py-2 text-sm text-ink-quiet">
          {footer}
        </div>
      ) : null}

      {hasMore && showMoreLabel ? (
        <div className="flex justify-center border-t border-line-soft p-3">
          <Button
            type="button"
            variant="other"
            onClick={() => setLimit((prev) => prev + pageSize)}
          >
            {showMoreLabel}
          </Button>
        </div>
      ) : null}
    </div>
  )
}

export const DataTable = memo(DataTableInner) as typeof DataTableInner
