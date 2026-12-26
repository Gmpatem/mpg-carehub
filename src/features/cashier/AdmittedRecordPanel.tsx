import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Status } from '@/components/shared/Status'
import { ToneArea } from '@/components/shared/ToneArea'
import { WorkspacePanel } from '@/components/shared/Workspace'
import {
  ActionLink,
  RecordTitle,
  SharedIcon,
  SubHeading,
  UnderlineTabs,
  WsEmptyState,
  WsIconButton,
  WsSummaryRow,
  WsText,
  WsRule,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import type { AdmittedListRow } from '@/db/admission'
import type { BillItemRecord } from '@/db/types'
import { AdmissionBillTable } from '@/features/cashier/AdmissionBillTable'
import { AdmissionDayTables } from '@/features/cashier/AdmissionDayTables'
import { formatDayMonth, formatDayMonthYear, formatTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { usePatientLines } from '@/i18n/usePatientLines'

export interface AdmittedRecordPanelProps {
  /** Null while nothing is known about the address, or the stay is over. */
  row: AdmittedListRow | null
  items: readonly BillItemRecord[]
  currency: string
  timeZone: string | null
  perDay: boolean
  canChangeBed: boolean
  canDischarge: boolean
  canUndoDischarge: boolean
  canTakePayment: boolean
  onClose: () => void
  onChangeBed: () => void
  onDischarge: () => void
  onOpenBill: () => void
  onReceiveDeposit: () => void
  onPrintFinalBill: () => void
  onUndoDischarge: () => void
}

/** The right side of Admitted: a patient in a bed, or one who left today. */
export function AdmittedRecordPanel({
  row,
  items,
  currency,
  timeZone,
  perDay,
  canChangeBed,
  canDischarge,
  canUndoDischarge,
  canTakePayment,
  onClose,
  onChangeBed,
  onDischarge,
  onOpenBill,
  onReceiveDeposit,
  onPrintFinalBill,
  onUndoDischarge,
}: AdmittedRecordPanelProps) {
  const { t, i18n } = useTranslation(['patients', 'cashier', 'common'])
  const lang = i18n.language
  const { nameOf } = usePatientLines(timeZone)
  const [tab, setTab] = useState<'items' | 'day'>('items')
  const money = (amount: number) => formatMoney(amount, currency, lang, true)

  const closeButton = (
    <WsIconButton
      icon="x"
      bordered={false}
      ariaLabel={t('common:actions.close')}
      onClick={onClose}
    />
  )

  if (!row) {
    return (
      <WorkspacePanel
        className="min-w-0 flex-1"
        headClassName="flex justify-end px-5 py-4"
        head={closeButton}
      >
        <WsEmptyState
          icon="bed"
          title={t('patients:admittedWs.notInList')}
          action={
            <Button type="button" variant="other" onClick={onOpenBill}>
              <SharedIcon name="receipt" />
              {t('patients:admittedWs.openBill')}
            </Button>
          }
        />
      </WorkspacePanel>
    )
  }

  const discharged = row.isDischargedToday
  const name = row.patient ? nameOf(row.patient) : row.visit.visit_number
  const place = [row.roomName, row.bedLabel].filter(Boolean).join(' · ')
  const lines = items.filter((i) => !i.cancelled_at)
  const credit = row.liveBalance < 0
  const since = row.activeBed?.started_at ?? row.visit.admitted_at

  const fact = (label: string, value: string) => (
    <div className="flex flex-col gap-1">
      <WsText tone="quiet">{label}</WsText>
      <WsText size="item" weight="bold" numeric>
        {value}
      </WsText>
    </div>
  )

  return (
    <WorkspacePanel
      ariaLabel={name}
      className="min-w-0 flex-1"
      headClassName="flex items-start justify-between gap-3 px-5 py-4"
      bodyClassName="flex flex-col gap-4 px-5 py-4"
      footClassName="flex flex-wrap items-center justify-between gap-3 px-5 py-4"
      head={
        <>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-3">
              <RecordTitle>{name}</RecordTitle>
              <Status
                tone={discharged ? 'info' : 'ok'}
                label={
                  discharged
                    ? t('patients:admittedWs.dischargedStatus')
                    : t('cashier:admission.admitted')
                }
              />
            </div>
            <WsText size="item" tone="quiet" numeric>
              {[row.patient?.patient_number, row.visit.visit_number]
                .filter(Boolean)
                .join(' · ')}
            </WsText>
          </div>
          {closeButton}
        </>
      }
      foot={
        discharged ? (
          <>
            <span />
            <Button
              type="button"
              variant="main"
              className="min-w-0 basis-1/3 justify-start"
              onClick={onOpenBill}
            >
              <SharedIcon name="receipt" />
              {t('patients:admittedWs.openBill')}
            </Button>
          </>
        ) : (
          <>
            <div className="flex items-center gap-3">
              <Button type="button" variant="other" onClick={onOpenBill}>
                <SharedIcon name="receipt" />
                {t('patients:admittedWs.openBill')}
              </Button>
              {canDischarge ? (
                <Button type="button" variant="other" onClick={onDischarge}>
                  {t('patients:admittedWs.discharge')}
                </Button>
              ) : null}
            </div>
            {canTakePayment ? (
              <Button
                type="button"
                variant="main"
                className="min-w-0 basis-1/3 justify-start"
                onClick={onReceiveDeposit}
              >
                <SharedIcon name="banknote" />
                {t('patients:admittedWs.receiveDeposit')}
              </Button>
            ) : null}
          </>
        )
      }
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <SubHeading size="section">{place}</SubHeading>
          <WsText tone="quiet" numeric>
            {discharged
              ? t('patients:admittedWs.dischargedAt', {
                  time: formatTime(row.visit.discharged_at, lang, timeZone),
                })
              : t('patients:admittedWs.since', {
                  date: formatDayMonth(since, lang, timeZone),
                  time: formatTime(since, lang, timeZone),
                  price: t(
                    perDay
                      ? 'patients:admission.perDay'
                      : 'patients:admission.perNight',
                    { amount: money(row.activeBed?.price_per_night ?? 0) },
                  ),
                })}
          </WsText>
        </div>
        {!discharged && canChangeBed && row.activeBed ? (
          <Button type="button" variant="other" size="sm" onClick={onChangeBed}>
            {t('patients:admission.changeBedButton')}
          </Button>
        ) : null}
      </div>

      {discharged ? (
        <>
          <ToneArea
            tone={row.liveBalance > 0 ? 'debt' : 'ok'}
            label={
              credit
                ? t('patients:ws.toGiveBack')
                : t('patients:admittedWs.finalBalance')
            }
          >
            <WsText
              size="cash"
              weight="bold"
              tone={row.liveBalance > 0 ? 'debt' : 'ok'}
              numeric
            >
              {money(Math.abs(row.liveBalance))}
            </WsText>
          </ToneArea>
          <div className="flex flex-col gap-2">
            <WsSummaryRow
              label={t('patients:admittedWs.billTotal')}
              value={money(row.liveTotal)}
            />
            <WsSummaryRow
              label={t('patients:admittedWs.paid')}
              value={money(row.paid)}
              tone="ok"
            />
          </div>
          <WsRule />
          <SubHeading>{t('patients:admittedWs.finalBill')}</SubHeading>
          <AdmissionBillTable
            items={lines}
            room={null}
            perDay={perDay}
            currency={currency}
          />
          <div className="flex items-center justify-between gap-3 pt-4">
            <Button type="button" variant="other" onClick={onPrintFinalBill}>
              <SharedIcon name="printer" />
              {t('patients:admittedWs.printFinalBill')}
            </Button>
            {canUndoDischarge ? (
              <ActionLink tone="danger" onClick={onUndoDischarge}>
                {t('patients:admittedWs.undoDischarge')}
              </ActionLink>
            ) : null}
          </div>
        </>
      ) : (
        <>
          <ToneArea tone={credit ? 'ok' : 'main'}>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="col-span-2 flex flex-col gap-0.5">
                <WsText weight="semibold" tone="quiet">
                  {credit
                    ? t('patients:ws.toGiveBack')
                    : t('patients:admittedWs.currentBalance')}
                </WsText>
                <WsText
                  size="cash"
                  weight="bold"
                  tone={credit ? 'ok' : 'main'}
                  numeric
                >
                  {money(Math.abs(row.liveBalance))}
                </WsText>
              </div>
              {fact(
                t('patients:admittedWs.chargesToDate'),
                money(row.liveTotal),
              )}
              {fact(t('patients:admittedWs.depositsPaid'), money(row.paid))}
            </div>
          </ToneArea>

          <UnderlineTabs<'items' | 'day'>
            ariaLabel={t('patients:admittedWs.billItems')}
            value={tab}
            onChange={setTab}
            options={[
              { value: 'items', label: t('patients:admittedWs.billItems') },
              { value: 'day', label: t('patients:admittedWs.dayByDay') },
            ]}
          />

          {tab === 'items' ? (
            <AdmissionBillTable
              items={lines}
              room={row.roomSoFar}
              roomNote={t('patients:admittedWs.accrued')}
              perDay={perDay}
              currency={currency}
            />
          ) : (
            <AdmissionDayTables
              items={lines}
              room={row.roomSoFar}
              currency={currency}
              timeZone={timeZone}
              dayLabel={(iso) => formatDayMonthYear(iso, lang, timeZone)}
            />
          )}

          <WsText tone="quiet" className="px-2.5">
            {t('patients:admittedWs.roomChargesUpdateNote', { currency })}
          </WsText>
        </>
      )}
    </WorkspacePanel>
  )
}
