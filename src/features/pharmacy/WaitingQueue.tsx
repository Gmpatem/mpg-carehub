import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BlankPaperForm } from '@/components/shared/paper/BlankPaperForm'
import { PrintPortal } from '@/components/shared/paper/PrintHost'
import { QueueList, type QueueListGroup } from '@/components/shared/QueueList'
import { Segment } from '@/components/shared/Segment'
import { SharedIcon, WsSearchInput } from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import type { PharmacyWaitingRow } from '@/db/pharmacy'
import type { PendingPharmacyTransfer, StockRequestViewRow } from '@/db/stock'
import type { ClinicRecord } from '@/db/types'
import {
  isAdmittedNow,
  waitingStatus,
} from '@/features/pharmacy/waitingStatus'
import { usePatientLines } from '@/i18n/usePatientLines'
import { formatTime } from '@/lib/format'

/** Left column of Waiting for drugs: patients, or what comes from the store. */
export function WaitingQueue({
  clinic,
  tab,
  onTab,
  query,
  onQuery,
  ready,
  unpaid,
  transfers,
  requests,
  selectedId,
  onSelect,
}: {
  clinic: ClinicRecord
  tab: 'patients' | 'store'
  onTab: (tab: 'patients' | 'store') => void
  query: string
  onQuery: (query: string) => void
  ready: readonly PharmacyWaitingRow[]
  unpaid: readonly PharmacyWaitingRow[]
  transfers: readonly PendingPharmacyTransfer[]
  requests: readonly StockRequestViewRow[]
  selectedId: string
  onSelect: (id: string) => void
}) {
  const { t, i18n } = useTranslation(['pharmacy', 'common'])
  const timeZone = clinic.time_zone ?? null
  const { nameOf } = usePatientLines(timeZone)
  const [printKey, setPrintKey] = useState<number | null>(null)

  const patientItem = (row: PharmacyWaitingRow) => {
    const { visit, patient, bed } = row
    const status = waitingStatus(t, visit, {
      paid: row.totals.paid,
      balance: row.totals.balance,
      missingPrices: row.totals.missing_prices > 0,
    })
    const place = bed
      ? bed.bed_label
        ? t('pharmacy:queue.ofBed', {
            room: bed.room_name,
            bed: bed.bed_label,
          })
        : bed.room_name
      : ''
    const drugs =
      row.drugs_to_give > 0
        ? t('pharmacy:queue.drugsCount', { count: row.drugs_to_give })
        : t('pharmacy:allGiven')
    const subtitle =
      isAdmittedNow(visit) && place
        ? [patient?.patient_number, place]
        : [row.receipt_number || visit.visit_number, drugs]
    return {
      id: row.visit_id,
      name: visit.is_walk_in
        ? visit.buyer_name || t('pharmacy:walkIn')
        : patient
          ? nameOf(patient)
          : visit.visit_number,
      time: formatTime(row.totals.last_activity_at, i18n.language, timeZone),
      subtitle: subtitle.filter(Boolean).join(' · '),
      statusLabel: status.label,
      statusTone: status.tone,
    }
  }
  const linesOf = (lines: readonly { name: string; quantity: number }[]) =>
    lines.map((l) => `${l.name} (${l.quantity})`).join(', ')

  const groups: QueueListGroup[] =
    tab === 'patients'
      ? [
          {
            id: 'ready',
            label: t('pharmacy:queue.groupReady'),
            count: ready.length,
            items: ready.map(patientItem),
          },
          {
            id: 'unpaid',
            label: t('pharmacy:queue.groupUnpaid'),
            count: unpaid.length,
            items: unpaid.map(patientItem),
          },
        ]
      : [
          {
            id: 'deliveries',
            label: t('pharmacy:queue.groupDeliveries'),
            count: transfers.length,
            items: transfers.map((tr) => ({
              id: `tr:${tr.documentId}`,
              name: t('pharmacy:confirmTransfer.notice', {
                count: tr.lines.length,
              }),
              time: formatTime(tr.createdAt, i18n.language, timeZone),
              subtitle: tr.senderName,
              statusLabel: t(
                tr.isSoloBothRoles
                  ? 'pharmacy:confirmTransfer.samePerson'
                  : 'pharmacy:queue.statusToConfirm',
              ),
              statusTone: tr.isSoloBothRoles ? 'info' : 'warn',
            })),
          },
          {
            id: 'requests',
            label: t('pharmacy:queue.groupRequests'),
            count: requests.length,
            items: requests.map((row) => ({
              id: `req:${row.id}`,
              name: linesOf(row.lines),
              time: formatTime(row.request.created_at, i18n.language, timeZone),
              subtitle:
                row.request.status === 'closed'
                  ? (row.request.reason ?? '—')
                  : row.request.status === 'sent'
                    ? linesOf(row.sentLines)
                    : row.askedByName,
              ...{
                open: {
                  statusLabel: t('pharmacy:queue.statusWaiting'),
                  statusTone: 'warn' as const,
                },
                sent: {
                  statusLabel: t('pharmacy:queue.statusSent'),
                  statusTone: 'ok' as const,
                },
                closed: {
                  statusLabel: t('pharmacy:queue.statusClosed'),
                  statusTone: 'info' as const,
                },
              }[row.request.status],
            })),
          },
        ]

  const emptyPatients = query.trim()
    ? t('pharmacy:searchNoMatches')
    : t('pharmacy:queue.nothingWaits')

  return (
    <>
      <QueueList
        ariaLabel={t('pharmacy:title')}
        tabs={
          <Segment<'patients' | 'store'>
            ariaLabel={t('pharmacy:title')}
            value={tab}
            onChange={onTab}
            options={[
              { value: 'patients', label: t('pharmacy:queue.tabPatients') },
              {
                value: 'store',
                label: t('pharmacy:queue.tabStore'),
                badge:
                  transfers.length +
                  requests.filter((r) => r.request.status === 'open').length,
                badgeWaits: true,
              },
            ]}
          />
        }
        search={
          tab === 'patients' ? (
            <WsSearchInput
              value={query}
              ariaLabel={t('pharmacy:searchLabel')}
              placeholder={t('pharmacy:searchPlaceholder')}
              clearLabel={t('common:actions.close')}
              onChange={onQuery}
              onClear={() => onQuery('')}
              onEnter={() => {
                const first = ready[0] ?? unpaid[0]
                if (query.trim() && first) onSelect(first.visit_id)
              }}
            />
          ) : undefined
        }
        groups={groups}
        selectedId={selectedId}
        onSelect={onSelect}
        emptyMessage={
          tab === 'patients' ? emptyPatients : t('pharmacy:queue.noStoreItems')
        }
        foot={
          tab === 'patients' ? (
            <Button
              type="button"
              variant="other"
              className="w-full justify-start"
              onClick={() => setPrintKey(Date.now())}
            >
              <SharedIcon name="printer" />
              <span>{t('pharmacy:printBlankForms')}</span>
            </Button>
          ) : undefined
        }
      />
      {printKey ? (
        <PrintPortal
          triggerKey={printKey}
          onAfterPrint={() => setPrintKey(null)}
        >
          <BlankPaperForm
            hospitalName={clinic.name}
            address={clinic.address}
            phone={clinic.phone}
            isTestData={clinic.is_sample}
          />
        </PrintPortal>
      ) : null}
    </>
  )
}
