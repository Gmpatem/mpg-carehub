import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import {
  SubHeading,
  WsDividerList,
  WsTable,
  WsTableCell,
  WsTableRow,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import type { DispenseRecord } from '@/db/types'
import type { Dispense } from '@/features/pharmacy/useDispense'
import { formatDayMonthRecent, formatTime } from '@/lib/format'
import { usePanelLayout } from '@/lib/usePanelLayout'
import { countWithUnit } from '@/rules/dispense'

export interface GivenOutRow {
  dispense: DispenseRecord
  name: string
  given: string
  cameBack: number
  /** Smallest units that can still come back. */
  maxReturn: number
  batch: string
  by: string
}

/** Drugs that were handed over already; each can be taken back. */
export function GivenOutTable({
  detail,
  timeZone,
  onTakeBack,
}: {
  detail: NonNullable<Dispense['detail']>
  timeZone: string | null
  onTakeBack: (row: GivenOutRow) => void
}) {
  const { t, i18n } = useTranslation(['pharmacy'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const phone = usePanelLayout() === 'phone'

  const rows = useMemo<GivenOutRow[]>(() => {
    const items = new Map(detail.items.map((d) => [d.item.id, d]))
    return detail.dispenses
      .filter((d) => d.kind === 'dispense')
      .map((dispense) => {
        const line = items.get(dispense.bill_item_id)
        const batchId = (detail.movsByDispense.get(dispense.id) ?? []).find(
          (m) => m.kind === 'dispense',
        )?.batch_id
        const batch = batchId ? detail.batchById.get(batchId) : undefined
        const given = line?.dispensedSmallest ?? 0
        const cameBack = line?.returnedSmallest ?? 0
        return {
          dispense,
          name: line?.item.name ?? '—',
          given: line
            ? countWithUnit(
                dispense.quantity,
                {
                  unitName: line.item.unit_name,
                  unitSize: line.item.unit_size,
                  smallestUnitName:
                    line.product?.smallest_unit_name ?? line.item.unit_name,
                },
                lang,
              )
            : String(dispense.quantity),
          cameBack,
          maxReturn: Math.max(0, Math.min(dispense.quantity, given - cameBack)),
          batch:
            (!batch?.is_not_known && batch?.batch_number) ||
            t('pharmacy:dispense.notKnown'),
          by: detail.staffNames[dispense.created_by] ?? '—',
        }
      })
  }, [detail, lang, t])

  if (rows.length === 0) return null

  const givenAt = (row: GivenOutRow) =>
    `${formatDayMonthRecent(row.dispense.given_at, lang, timeZone)} · ${formatTime(row.dispense.given_at, lang, timeZone)}`
  const nameOf = (row: GivenOutRow) => (
    <div className="flex min-w-0 flex-col gap-0.5">
      <WsText size="item" weight="bold">
        {row.name}
      </WsText>
      {row.cameBack > 0 ? (
        <WsText size="label" tone="quiet">
          {t('pharmacy:dispense.cameBack', { count: row.cameBack })}
        </WsText>
      ) : null}
    </div>
  )
  const takeBack = (row: GivenOutRow) =>
    row.maxReturn > 0 ? (
      <Button
        type="button"
        variant="other"
        size="sm"
        onClick={() => onTakeBack(row)}
      >
        {t('pharmacy:dispense.takeBack')}
      </Button>
    ) : null

  return (
    <section className="flex flex-col gap-4">
      <SubHeading size="section">
        {t('pharmacy:dispense.givenOutHeading')}
      </SubHeading>
      {phone ? (
        <WsDividerList>
          {rows.map((row) => (
            <div
              key={row.dispense.id}
              className="flex items-center justify-between gap-3 py-3"
            >
              <div className="flex min-w-0 flex-col gap-0.5">
                {nameOf(row)}
                <WsText tone="quiet">
                  {[row.given, givenAt(row), row.by].join(' · ')}
                </WsText>
              </div>
              {takeBack(row)}
            </div>
          ))}
        </WsDividerList>
      ) : (
        <WsTable
          columns={[
            { key: 'drug', label: t('pharmacy:dispense.columns.drug') },
            {
              key: 'given',
              label: t('pharmacy:dispense.givenOutHeading'),
              align: 'right',
              share: 'sixth',
            },
            {
              key: 'at',
              label: t('pharmacy:dispense.givenAt'),
              share: 'quarter',
              gap: true,
            },
            { key: 'by', label: t('pharmacy:byColumn'), share: 'fifth' },
            { key: 'back', label: '', share: 'eighth' },
          ]}
        >
          {rows.map((row) => (
            <WsTableRow key={row.dispense.id} controls>
              <WsTableCell first>{nameOf(row)}</WsTableCell>
              <WsTableCell align="right">
                <WsText size="item" numeric>
                  {row.given}
                </WsText>
              </WsTableCell>
              <WsTableCell gap>
                <WsText size="item" tone="quiet" numeric>
                  {givenAt(row)}
                </WsText>
              </WsTableCell>
              <WsTableCell>
                <WsText size="item" tone="quiet">
                  {row.by}
                </WsText>
              </WsTableCell>
              <WsTableCell align="right" last>
                {takeBack(row)}
              </WsTableCell>
            </WsTableRow>
          ))}
        </WsTable>
      )}
    </section>
  )
}
