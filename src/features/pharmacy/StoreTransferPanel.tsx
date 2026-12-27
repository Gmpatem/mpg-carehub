import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Status } from '@/components/shared/Status'
import { WorkspacePanel } from '@/components/shared/Workspace'
import {
  RecordTitle,
  WsField,
  WsTable,
  WsTableCell,
  WsTableRow,
  WsText,
  WsTextInput,
} from '@/components/shared/WorkspaceParts'
import { WsNoteBar } from '@/components/shared/WorkRowParts'
import { Button } from '@/components/ui/button'
import type { PendingPharmacyTransfer } from '@/db/stock'
import type { ClinicRecord } from '@/db/types'
import { formatDayMonthYear, formatInteger, formatTime } from '@/lib/format'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { confirmStockTransferOp } from '@/sync/stockApply'

/** A delivery of the store: the pharmacist says what really arrived. */
export function StoreTransferPanel({
  hospitalCode,
  clinic,
  staffId,
  deviceId,
  transfer,
}: {
  hospitalCode: string
  clinic: ClinicRecord
  staffId: string
  deviceId?: string
  transfer: PendingPharmacyTransfer
}) {
  const { t, i18n } = useTranslation(['pharmacy'])
  const lang = i18n.language
  const timeZone = clinic.time_zone ?? null
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [note, setNote] = useState('')
  const [problem, setProblem] = useState('')
  const [askMore, setAskMore] = useState(false)
  const { submitting, runLocked } = useSubmitLock()

  const lines = transfer.lines.map((line) => {
    const id = `${line.productId}:${line.batchId}`
    return {
      ...line,
      id,
      arrivedQuantity: typed[id] ? Number(typed[id]) : line.sentQuantity,
    }
  })
  const changed = lines.some((l) => l.arrivedQuantity !== l.sentQuantity)
  const more = lines.some((l) => l.arrivedQuantity > l.sentQuantity)
  const own = transfer.isSoloBothRoles || transfer.senderSameAsViewer

  const save = () => {
    if (more && !askMore) {
      setAskMore(true)
      return
    }
    void runLocked(async () => {
      try {
        await confirmStockTransferOp({
          hospitalCode,
          clinicId: clinic.id,
          staffId,
          deviceId,
          documentId: transfer.documentId,
          note: note.trim() || null,
          lines: lines.map((l) => ({
            productId: l.productId,
            batchId: l.batchId,
            sentQuantity: l.sentQuantity,
            arrivedQuantity: l.arrivedQuantity,
          })),
        })
        appFeedback.showToast({
          message: t('pharmacy:confirmTransfer.savedToast'),
        })
      } catch {
        setProblem(t('pharmacy:confirmTransfer.ownTransferError'))
      }
    })
  }

  return (
    <WorkspacePanel
      className="flex-1"
      headClassName="mx-4 px-0 pt-4 pb-3.5 md:mx-7"
      bodyClassName="px-4 py-5 md:px-7"
      footClassName="flex min-h-work-foot flex-wrap items-center justify-between gap-3 md:px-7"
      head={
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <RecordTitle>{t('pharmacy:confirmTransfer.title')}</RecordTitle>
            <Status
              tone={own ? 'neutral' : 'warn'}
              label={t(
                transfer.isSoloBothRoles
                  ? 'pharmacy:confirmTransfer.samePerson'
                  : 'pharmacy:queue.statusToConfirm',
              )}
            />
          </div>
          <WsText size="item" tone="quiet">
            {[
              t('pharmacy:confirmTransfer.sentBy', {
                name: transfer.senderName,
              }),
              formatDayMonthYear(transfer.createdAt, lang, timeZone),
              formatTime(transfer.createdAt, lang, timeZone),
            ].join(' · ')}
          </WsText>
        </div>
      }
      foot={
        own ? undefined : (
          <>
            <WsText size="item" weight="bold" tone="quiet">
              {t('pharmacy:confirmTransfer.notice', { count: lines.length })}
            </WsText>
            <Button
              type="button"
              variant="main"
              size="lg"
              className="min-w-55"
              loading={submitting}
              onClick={save}
            >
              {t(
                askMore && more
                  ? 'pharmacy:confirmTransfer.confirmMoreYes'
                  : changed
                    ? 'pharmacy:confirmTransfer.saveQty'
                    : 'pharmacy:confirmTransfer.allArrived',
              )}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-5">
        {own ? (
          <WsNoteBar tone="main" icon="users">
            {t('pharmacy:confirmTransfer.ownTransferError')}
          </WsNoteBar>
        ) : null}
        {problem ? (
          <WsNoteBar tone="bad" icon="alert-triangle" live>
            {problem}
          </WsNoteBar>
        ) : null}
        {askMore && more ? (
          <WsNoteBar tone="warn" icon="alert-triangle" live>
            {t('pharmacy:confirmTransfer.moreThanSentWarning')}
          </WsNoteBar>
        ) : null}
        <WsTable
          columns={[
            { key: 'product', label: t('pharmacy:confirmTransfer.colProduct') },
            {
              key: 'sent',
              label: t('pharmacy:confirmTransfer.colSent'),
              align: 'right',
              share: 'fifth',
            },
            {
              key: 'arrived',
              label: t('pharmacy:confirmTransfer.colArrived'),
              align: 'right',
              share: 'quarter',
            },
          ]}
        >
          {lines.map((line) => (
            <WsTableRow key={line.id} controls tall>
              <WsTableCell first>
                <div className="flex flex-col gap-1">
                  <WsText size="item" weight="bold">
                    {line.name}
                  </WsText>
                  <WsText tone="quiet">{line.batchNumber}</WsText>
                </div>
              </WsTableCell>
              <WsTableCell align="right">
                <WsText size="item" numeric>
                  {formatInteger(line.sentQuantity, lang)}
                </WsText>
              </WsTableCell>
              <WsTableCell align="right" last>
                {own ? (
                  <WsText size="item" numeric>
                    —
                  </WsText>
                ) : (
                  <div className="ml-auto w-24">
                    <WsTextInput
                      digitsOnly
                      maxLength={7}
                      ariaLabel={`${line.name} ${t('pharmacy:confirmTransfer.colArrived')}`}
                      value={typed[line.id] ?? String(line.sentQuantity)}
                      onChange={(value) => {
                        setAskMore(false)
                        setTyped((prev) => ({ ...prev, [line.id]: value }))
                      }}
                      align="right"
                    />
                  </div>
                )}
              </WsTableCell>
            </WsTableRow>
          ))}
        </WsTable>
        {own ? null : (
          <WsField
            label={t('pharmacy:confirmTransfer.noteOptional')}
            maxLength={500}
            value={note}
            onChange={setNote}
          />
        )}
      </div>
    </WorkspacePanel>
  )
}
