import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Status, type StatusTone } from '@/components/shared/Status'
import { ToneArea } from '@/components/shared/ToneArea'
import { WorkspacePanel } from '@/components/shared/Workspace'
import {
  RecordTitle,
  SharedIcon,
  UnderlineTabs,
  WsEmptyState,
  WsFact,
  WsIconButton,
  WsRowButton,
  WsTable,
  WsTableCell,
  WsTableRow,
  WsText,
  RowArrow,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import type {
  PatientDetailSnapshot,
  PatientDetailVisitRow,
} from '@/db/patients'
import { usePatientLines } from '@/i18n/usePatientLines'
import { formatDayMonthYear, formatTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'

export interface PatientRecordPanelProps {
  /** Undefined while the record is being read. */
  detail: PatientDetailSnapshot | undefined
  currency: string
  timeZone: string | null
  canUpdate: boolean
  canBill: boolean
  billingBusy: boolean
  openVisit: PatientDetailVisitRow | null
  onEdit: () => void
  onClose: () => void
  onOpenBill: () => void
  onOpenVisit: (visitId: string) => void
}

const VISIT_TONE: Record<
  PatientDetailVisitRow['summary']['status'],
  StatusTone
> = { paid: 'ok', part_paid: 'warn', credit: 'info', unpaid: 'unpaid' }

const VISIT_LABEL = {
  paid: 'patients:visitStatusPaid',
  part_paid: 'patients:visitStatusPartPaid',
  credit: 'patients:visitStatusCredit',
  unpaid: 'patients:visitStatusUnpaid',
} as const

export function PatientRecordPanel({
  detail,
  currency,
  timeZone,
  canUpdate,
  canBill,
  billingBusy,
  openVisit,
  onEdit,
  onClose,
  onOpenBill,
  onOpenVisit,
}: PatientRecordPanelProps) {
  const { t, i18n } = useTranslation(['patients', 'common'])
  const lang = i18n.language
  const { nameOf, numberSexAgeLine } = usePatientLines(timeZone)
  const [tab, setTab] = useState<'visits' | 'payments'>('visits')

  const patient = detail?.patient ?? null
  const plain = (amount: number) => formatMoney(amount, currency, lang, false)

  const closeButton = (
    <WsIconButton
      icon="x"
      bordered={false}
      ariaLabel={t('patients:backToPatients')}
      onClick={onClose}
    />
  )

  if (!detail || !patient) {
    return (
      <WorkspacePanel
        ariaLabel={t('patients:detailsHeading')}
        className="min-w-0 flex-1"
        headClassName="flex justify-end px-5 py-4"
        head={closeButton}
      >
        {detail ? (
          <WsEmptyState
            icon="users"
            title={t('patients:patientNotFoundTitle')}
            body={t('patients:patientNotFoundBody')}
            action={
              <Button type="button" variant="main" onClick={onClose}>
                {t('patients:backToPatients')}
              </Button>
            }
          />
        ) : null}
      </WorkspacePanel>
    )
  }

  const unknown = patient.is_unknown_patient
  const owed = detail.totalOwed
  const place = [detail.admittedRoomName, detail.admittedBedLabel]
    .filter(Boolean)
    .join(', ')
  const fact = (label: string, value: string | null) => (
    <WsFact
      label={label}
      value={value || t('patients:ws.notProvided')}
      missing={!value}
    />
  )

  return (
    <WorkspacePanel
      ariaLabel={nameOf(patient)}
      className="min-w-0 flex-1"
      headClassName="flex items-start justify-between gap-3 px-5 py-4"
      bodyClassName="flex flex-col gap-4 px-5 py-4"
      footClassName="flex items-center justify-between gap-3 px-5 py-4"
      head={
        <>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <RecordTitle>{nameOf(patient)}</RecordTitle>
            <div className="flex flex-wrap items-center gap-2">
              <WsText size="item" tone="quiet" numeric>
                {numberSexAgeLine(patient)}
              </WsText>
              {place ? (
                <Status
                  tone="ok"
                  label={t('patients:ws.admittedBadgeRoom', { place })}
                />
              ) : null}
              {detail.isPending ? (
                <Status tone="warn" label={t('patients:statusWaiting')} />
              ) : detail.isRejected ? (
                <Status tone="bad" label={t('patients:statusNotSaved')} />
              ) : null}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {canUpdate ? (
              <Button type="button" variant="other" size="sm" onClick={onEdit}>
                {t('patients:ws.editDetails')}
              </Button>
            ) : null}
            {closeButton}
          </div>
        </>
      }
      foot={
        openVisit || canBill ? (
          <>
            <div className="flex flex-col gap-0.5">
              {openVisit ? (
                <>
                  <WsText tone="quiet">{t('patients:ws.currentBill')}</WsText>
                  <WsText size="item" weight="bold" numeric>
                    {openVisit.visit.visit_number}
                  </WsText>
                </>
              ) : null}
            </div>
            {canBill ? (
              <Button
                type="button"
                variant="main"
                loading={billingBusy}
                className="min-w-0 basis-1/3 justify-start"
                onClick={onOpenBill}
              >
                <SharedIcon name={openVisit ? 'receipt' : 'plus'} />
                {openVisit
                  ? t('patients:ws.openBill')
                  : t('patients:ws.newBill')}
                <SharedIcon name="chevron-right" className="ml-auto" />
              </Button>
            ) : null}
          </>
        ) : undefined
      }
    >
      {detail.isRejected ? (
        <ToneArea tone="bad" compact>
          <WsText weight="bold" tone="bad" className="block">
            {t('patients:ws.notAccepted')}
          </WsText>
          <WsText tone="bad">{t('patients:ws.notAcceptedBody')}</WsText>
        </ToneArea>
      ) : null}

      {unknown ? (
        <ToneArea tone="warn">
          <WsText weight="bold" tone="warn" className="block">
            {t('patients:ws.identityNotConfirmed')}
          </WsText>
          <WsText tone="warn">
            {t('patients:ws.identityNotConfirmedBody')}
          </WsText>
        </ToneArea>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {fact(t('patients:colPhone'), patient.phone)}
          {fact(t('patients:ws.address'), patient.address)}
          {fact(t('patients:ws.nextOfKin'), patient.next_of_kin)}
        </div>
      )}

      <ToneArea tone={owed > 0 ? 'debt' : 'ok'}>
        <div className="flex items-center justify-between gap-3">
          <div className="flex flex-col">
            <WsText weight="bold" tone={owed > 0 ? 'debt' : 'ok'}>
              {owed < 0
                ? t('patients:ws.toGiveBack')
                : t('patients:ws.totalOutstanding')}
            </WsText>
            <WsText
              size="cash"
              weight="bold"
              tone={owed > 0 ? 'debt' : 'ok'}
              numeric
            >
              {formatMoney(Math.abs(owed), currency, lang, true)}
            </WsText>
          </div>
          {owed > 0 ? (
            <div className="flex flex-col items-end gap-2">
              <WsText tone="debt">
                {t('patients:ws.unpaidVisitsCount', {
                  count: detail.unpaidVisitCount,
                })}
              </WsText>
              <WsText tone="quiet">{t('patients:ws.allVisits')}</WsText>
            </div>
          ) : null}
        </div>
      </ToneArea>

      {unknown ? (
        <WsText tone="quiet">{t('patients:ws.linkExistingHint')}</WsText>
      ) : null}

      <UnderlineTabs<'visits' | 'payments'>
        ariaLabel={t('patients:detailsHeading')}
        value={tab}
        onChange={setTab}
        options={[
          {
            value: 'visits',
            label: t('patients:ws.tabVisits'),
            badge: detail.visits.length,
          },
          {
            value: 'payments',
            label: t('patients:ws.tabPayments'),
            badge: detail.payments.length,
          },
        ]}
      />

      {tab === 'visits' ? (
        detail.visits.length === 0 ? (
          <WsEmptyState
            icon="receipt"
            title={t('patients:ws.noVisitsYet')}
            body={t('patients:ws.createBillToBegin')}
          />
        ) : (
          <WsTable
            columns={[
              { key: 'visit', label: t('patients:ws.colVisitBill') },
              { key: 'total', label: t('patients:colTotal'), align: 'right' },
              { key: 'paid', label: t('patients:colPaid'), align: 'right' },
              {
                key: 'balance',
                label: t('patients:colBalance'),
                align: 'right',
              },
              { key: 'status', label: t('patients:columnStatus') },
              { key: 'open', label: '' },
            ]}
          >
            {detail.visits.map((v) => (
              <WsTableRow key={v.id} roomy onClick={() => onOpenVisit(v.id)}>
                <WsTableCell first>
                  <WsRowButton onClick={() => onOpenVisit(v.id)}>
                    <WsText size="item" weight="bold" tone="main" numeric>
                      {v.visit.visit_number}
                    </WsText>
                  </WsRowButton>
                  <WsText tone="quiet" numeric className="block">
                    {formatDayMonthYear(v.visit.opened_at, lang, timeZone)}
                  </WsText>
                </WsTableCell>
                <WsTableCell align="right">
                  <WsText size="item" numeric>
                    {plain(v.summary.total)}
                  </WsText>
                </WsTableCell>
                <WsTableCell align="right">
                  <WsText size="item" numeric>
                    {plain(v.summary.paid)}
                  </WsText>
                </WsTableCell>
                <WsTableCell align="right">
                  <WsText
                    size="item"
                    weight={v.summary.balance === 0 ? 'normal' : 'bold'}
                    tone={
                      v.summary.balance > 0
                        ? 'debt'
                        : v.summary.balance < 0
                          ? 'ok'
                          : 'quiet'
                    }
                    numeric
                  >
                    {plain(v.summary.balance)}
                  </WsText>
                </WsTableCell>
                <WsTableCell>
                  <Status
                    tone={VISIT_TONE[v.summary.status]}
                    label={t(VISIT_LABEL[v.summary.status])}
                  />
                </WsTableCell>
                <WsTableCell align="right" last>
                  <RowArrow />
                </WsTableCell>
              </WsTableRow>
            ))}
          </WsTable>
        )
      ) : detail.payments.length === 0 ? (
        <WsEmptyState icon="receipt" title={t('patients:noPaymentsBody')} />
      ) : (
        <WsTable
          columns={[
            { key: 'receipt', label: t('patients:ws.colReceiptDate') },
            { key: 'method', label: t('patients:ws.colMethod') },
            { key: 'cashier', label: t('patients:colCashier') },
            {
              key: 'amount',
              label: t('patients:ws.colAmountIn', { currency }),
              align: 'right',
            },
          ]}
        >
          {detail.payments.map((row) => {
            const at = row.payment.taken_at ?? row.payment.created_at
            return (
              <WsTableRow key={row.id} roomy>
                <WsTableCell first>
                  <WsText size="item" weight="bold" numeric className="block">
                    {row.payment.receipt_number}
                  </WsText>
                  <WsText tone="quiet" numeric>
                    {formatDayMonthYear(at, lang, timeZone)} ·{' '}
                    {formatTime(at, lang, timeZone)}
                  </WsText>
                </WsTableCell>
                <WsTableCell>
                  <WsText>
                    {t(`patients:paymentMethods.${row.payment.method}`, {
                      defaultValue: row.payment.method,
                    })}
                  </WsText>
                </WsTableCell>
                <WsTableCell>
                  <WsText>{row.cashierName}</WsText>
                </WsTableCell>
                <WsTableCell align="right" last>
                  <WsText size="item" weight="bold" numeric>
                    {plain(row.payment.amount)}
                  </WsText>
                </WsTableCell>
              </WsTableRow>
            )
          })}
        </WsTable>
      )}

      {tab === 'visits' && detail.visits.length > 0 ? (
        <WsText tone="quiet" className="px-2.5">
          {t('patients:ws.amountsIn', { currency })}
        </WsText>
      ) : null}
    </WorkspacePanel>
  )
}
