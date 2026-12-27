import type * as React from 'react'
import { Popup } from '@/components/shared/Popup'
import {
  SharedIcon,
  SubHeading,
  WsEmptyBox,
  WsTable,
  WsTableCell,
  WsTableRow,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'

export interface PharmacyShiftReportLabels {
  title: string
  product: string
  given: string
  returned: string
  removed: string
  reason: string
  note: string
  noNote: string
  empty: string
  /** Quiet words at the left of the footer. */
  foot?: string
  print?: string
  done: string
  close: string
}

export interface PharmacyShiftReportRow {
  id: string
  name: string
  given: string
  returned: string
  removed: string
  reason: string
}

/** What a pharmacist gave out, took back and removed in one shift. */
export function PharmacyShiftReportPopup({
  subtitle,
  labels,
  rows,
  note,
  onPrint,
  onClose,
}: {
  subtitle: string
  labels: PharmacyShiftReportLabels
  rows: readonly PharmacyShiftReportRow[]
  note: string
  onPrint?: () => void
  onClose: () => void
}) {
  const cell = (value: React.ReactNode) => (
    <WsTableCell align="right">
      <WsText size="item" numeric>
        {value}
      </WsText>
    </WsTableCell>
  )
  return (
    <Popup
      open
      size="report"
      title={labels.title}
      subtitle={subtitle}
      closeLabel={labels.close}
      onClose={onClose}
      footerStart={
        onPrint ? (
          <Button type="button" variant="other" onClick={onPrint}>
            <SharedIcon name="printer" />
            <span>{labels.print}</span>
          </Button>
        ) : labels.foot ? (
          <WsText tone="quiet">{labels.foot}</WsText>
        ) : undefined
      }
      footer={
        <Button
          type="button"
          variant="main"
          className="min-w-39"
          onClick={onClose}
        >
          {labels.done}
        </Button>
      }
    >
      <div className="flex flex-col gap-6">
        {rows.length === 0 ? (
          <WsEmptyBox>{labels.empty}</WsEmptyBox>
        ) : (
          <WsTable
            columns={[
              { key: 'product', label: labels.product },
              {
                key: 'given',
                label: labels.given,
                align: 'right',
                share: 'sixth',
              },
              {
                key: 'returned',
                label: labels.returned,
                align: 'right',
                share: 'sixth',
              },
              {
                key: 'removed',
                label: labels.removed,
                align: 'right',
                share: 'sixth',
              },
              {
                key: 'reason',
                label: labels.reason,
                share: 'quarter',
                gap: true,
              },
            ]}
          >
            {rows.map((row) => (
              <WsTableRow key={row.id} roomy>
                <WsTableCell first>
                  <WsText size="item" weight="bold">
                    {row.name}
                  </WsText>
                </WsTableCell>
                {cell(row.given)}
                {cell(row.returned)}
                {cell(row.removed)}
                <WsTableCell last gap>
                  <WsText size="item" tone="quiet">
                    {row.reason}
                  </WsText>
                </WsTableCell>
              </WsTableRow>
            ))}
          </WsTable>
        )}
        <div className="flex flex-col gap-2">
          <SubHeading>{labels.note}</SubHeading>
          <WsText
            size="item"
            tone={note ? 'ink' : 'quiet'}
            className="whitespace-pre-line"
          >
            {note || labels.noNote}
          </WsText>
        </div>
      </div>
    </Popup>
  )
}
