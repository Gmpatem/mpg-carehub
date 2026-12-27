import { useTranslation } from 'react-i18next'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Status } from '@/components/shared/Status'
import { WorkspacePanel } from '@/components/shared/Workspace'
import {
  RecordTitle,
  SubHeading,
  WsTable,
  WsTableCell,
  WsTableRow,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { WsNoteBar } from '@/components/shared/WorkRowParts'
import { Button } from '@/components/ui/button'
import type { StockRequestViewRow } from '@/db/stock'
import type { ClinicRecord } from '@/db/types'
import { formatDayMonthYear, formatTime } from '@/lib/format'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { countWithUnit } from '@/rules/dispense'
import { closeStockRequestOp } from '@/sync/stockApply'

/** What the pharmacy asked the store for, and what the store answered. */
export function StockRequestPanel({
  hospitalCode,
  clinic,
  staffId,
  deviceId,
  row,
}: {
  hospitalCode: string
  clinic: ClinicRecord
  staffId: string
  deviceId?: string
  row: StockRequestViewRow
}) {
  const { t, i18n } = useTranslation(['pharmacy'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const timeZone = clinic.time_zone ?? null
  const { submitting, runLocked } = useSubmitLock()
  const { request } = row
  const sentOf = new Map(row.sentLines.map((l) => [l.product_id, l.quantity]))
  const count = (quantity: number, unitName: string) =>
    countWithUnit(
      quantity,
      { unitName, unitSize: 1, smallestUnitName: unitName },
      lang,
    )

  const takeBack = () =>
    void runLocked(async () => {
      await closeStockRequestOp({
        hospitalCode,
        clinicId: clinic.id,
        staffId,
        deviceId,
        payload: {
          request_id: row.id,
          reason: t('pharmacy:askStore.takenBackReason'),
        },
      })
      appFeedback.showToast({ message: t('pharmacy:askStore.takenBackToast') })
    })

  return (
    <WorkspacePanel
      className="flex-1"
      headClassName="mx-4 px-0 pt-4 pb-3.5 md:mx-7"
      bodyClassName="px-4 py-5 md:px-7"
      footClassName="flex min-h-work-foot flex-wrap items-center justify-between gap-3 md:px-7"
      head={
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <RecordTitle>{t('pharmacy:askStore.requestTitle')}</RecordTitle>
            {request.status === 'open' ? (
              <Status tone="warn" label={t('pharmacy:queue.statusWaiting')} />
            ) : request.status === 'sent' ? (
              <Status tone="ok" label={t('pharmacy:queue.statusSent')} />
            ) : (
              <Status tone="neutral" label={t('pharmacy:queue.statusClosed')} />
            )}
          </div>
          <WsText size="item" tone="quiet">
            {[
              row.askedByName,
              formatDayMonthYear(request.created_at, lang, timeZone),
              formatTime(request.created_at, lang, timeZone),
            ]
              .filter(Boolean)
              .join(' · ')}
          </WsText>
        </div>
      }
      foot={
        request.status === 'open' ? (
          <>
            <WsText size="item" weight="bold" tone="quiet">
              {t('pharmacy:askStore.waitingFoot')}
            </WsText>
            <Button
              type="button"
              variant="other"
              size="lg"
              loading={submitting}
              onClick={takeBack}
            >
              {t('pharmacy:askStore.takeBack')}
            </Button>
          </>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-5">
        {request.status === 'closed' ? (
          <WsNoteBar tone="main" icon="file">
            {t('pharmacy:askStore.closedNotice', {
              reason: request.reason ?? '—',
            })}
          </WsNoteBar>
        ) : null}
        <WsTable
          columns={[
            { key: 'product', label: t('pharmacy:askStore.columns.product') },
            {
              key: 'asked',
              label: t('pharmacy:askStore.columns.asked'),
              align: 'right',
              share: 'quarter',
            },
            {
              key: 'sent',
              label: t('pharmacy:queue.statusSent'),
              align: 'right',
              share: 'quarter',
            },
          ]}
        >
          {row.lines.map((line) => {
            const sent = sentOf.get(line.product_id)
            return (
              <WsTableRow key={line.product_id} roomy>
                <WsTableCell first>
                  <WsText size="item" weight="bold">
                    {line.name}
                  </WsText>
                </WsTableCell>
                <WsTableCell align="right">
                  <WsText size="item" numeric>
                    {count(line.quantity, line.unitName)}
                  </WsText>
                </WsTableCell>
                <WsTableCell align="right" last>
                  <WsText size="item" numeric>
                    {sent === undefined ? '—' : count(sent, line.unitName)}
                  </WsText>
                </WsTableCell>
              </WsTableRow>
            )
          })}
        </WsTable>
        {request.note ? (
          <div className="flex flex-col gap-2">
            <SubHeading>{t('pharmacy:askStore.note')}</SubHeading>
            <WsText size="item" className="whitespace-pre-line">
              {request.note}
            </WsText>
          </div>
        ) : null}
      </div>
    </WorkspacePanel>
  )
}
