import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Fold } from '@/components/shared/Fold'
import { Status } from '@/components/shared/Status'
import { ToneArea } from '@/components/shared/ToneArea'
import { WorkspacePanel } from '@/components/shared/Workspace'
import {
  ActionLink,
  PanelTitle,
  RecordTitle,
  SharedIcon,
  SubHeading,
  WsButtonSurface,
  WsDividerList,
  WsEmptyBox,
  WsField,
  WsMiniToggle,
  WsMoreMenu,
  WsRule,
  WsSearchInput,
  WsText,
  type WsMenuOption,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import {
  useCatalogSearchForBill,
  type BillDetailData,
  type CatalogBillItemOption,
  type EarlierVisitRow,
} from '@/db/cashier'
import type { PatientRecord, PaymentRecord } from '@/db/types'
import { BillPaymentHistory } from '@/features/cashier/BillPaymentHistory'
import {
  BillRowsTable,
  type BillRowActions,
} from '@/features/cashier/BillRowsTable'
import { billStatusTone } from '@/features/cashier/cashierFormat'
import type { BillTableRow } from '@/features/cashier/cashierWorkspaceTypes'
import { usePatientLines } from '@/i18n/usePatientLines'
import { formatDate, formatDateTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'

export interface BillDetailsPanelProps {
  hospitalCode: string
  clinicId: string
  currency: string
  timeZone: string | null
  /** For the offices: the bill as it is, without anything to change. */
  readOnly?: boolean
  back?: { label: string; onClick: () => void }
  detail: BillDetailData | null
  patient: PatientRecord | null
  patientLabel: string
  status: {
    tone: 'ok' | 'warn' | 'info' | 'unpaid'
    label: string
  }
  isWalkIn: boolean
  isEmergency: boolean
  /** For a patient who is in a bed now. */
  admission: {
    place: string
    stays: readonly {
      id: string
      place: string
      startedAt: string
      endedAt: string | null
    }[]
    onChangeBed?: () => void
    onDischarge?: () => void
  } | null
  rows: readonly BillTableRow[]
  rowActions: BillRowActions
  /** Set where rows can be added. */
  onAddItem?: (opt: CatalogBillItemOption) => boolean
  addItemInputRef?: React.RefObject<HTMLInputElement | null>
  /** Day and time for items added to an older or finished bill. */
  givenAt?: {
    date: string
    time: string
    onDate: (date: string) => void
    onTime: (time: string) => void
  }
  /** Name on the receipt of a sale that is not paid yet. */
  buyerName?: { value: string; onChange: (name: string) => void }
  earlierVisits: readonly EarlierVisitRow[]
  total: number
  paid: number
  balance: number
  missingPrices: number
  canSetPrice?: boolean
  canChangePayments: boolean
  olderDebt: { total: number; onView?: () => void } | null
  menu: readonly WsMenuOption[]
  onPrintBill?: () => void
  onPrintPayment: (payment: PaymentRecord) => void
  onDownloadPayment?: (payment: PaymentRecord) => void
  itemEditingNote?: string
  onRefundPayment: (payment: PaymentRecord) => void
  onCorrectPayment: (payment: PaymentRecord) => void
  onOpenPatient?: () => void
  onOpenVisit: (visitId: string) => void
  /** On phones, where the payment is the next step. */
  onGoToPayment?: () => void
  className?: string
}

export function BillDetailsPanel({
  hospitalCode,
  clinicId,
  currency,
  timeZone,
  readOnly = false,
  back,
  detail,
  patient,
  patientLabel,
  status,
  isWalkIn,
  isEmergency,
  admission,
  rows,
  rowActions,
  onAddItem,
  addItemInputRef,
  givenAt,
  buyerName,
  earlierVisits,
  total,
  paid,
  balance,
  missingPrices,
  canSetPrice = false,
  canChangePayments,
  olderDebt,
  menu,
  onPrintBill,
  onPrintPayment,
  onDownloadPayment,
  itemEditingNote,
  onRefundPayment,
  onCorrectPayment,
  onOpenPatient,
  onOpenVisit,
  onGoToPayment,
  className,
}: BillDetailsPanelProps) {
  const { t, i18n } = useTranslation(['cashier', 'common', 'patients'])
  const lang = i18n.language
  const { numberSexAgeLine } = usePatientLines(timeZone)
  const [viewMode, setViewMode] = useState<'item' | 'day'>('item')
  const visit = detail?.visit ?? null
  const wasAdmitted = Boolean(visit?.admitted_at)
  const inBed = wasAdmitted && !visit?.discharged_at
  const byDay = wasAdmitted && viewMode === 'day'
  // Cancelled rows stay in the day by day view of a long stay.
  const shownRows =
    wasAdmitted && !byDay ? rows.filter((r) => !r.cancelledAt) : rows
  const drugsOnBill = [
    ...new Set(
      rows
        .filter((r) => r.kind === 'product' && !r.cancelledAt)
        .map((r) => r.name),
    ),
  ]
  const fmt = (value: number) => formatMoney(value, currency, lang, true)

  const whoLine = isWalkIn
    ? t('cashier:status.walk_in')
    : [
        patient ? numberSexAgeLine(patient) : null,
        inBed && visit
          ? t('cashier:bill.title', { number: visit.visit_number })
          : visit?.discharged_at
            ? t('cashier:admission.discharged', {
                date: formatDate(visit.discharged_at, lang, timeZone),
              })
            : t('cashier:ws.outpatient'),
      ]
        .filter(Boolean)
        .join(' · ')

  return (
    <WorkspacePanel
      slot="ws-bill"
      dividerRight={!readOnly}
      ariaLabel={t('cashier:ws.billDetails')}
      className={className}
      headClassName="flex min-h-panel-head items-center justify-between gap-2 px-5 py-2"
      bodyClassName="flex flex-col px-5"
      footClassName="flex min-h-panel-foot flex-col justify-center gap-2 px-5 py-2"
      head={
        <>
          <div className="flex min-w-0 items-center gap-2.5">
            {back ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={back.onClick}
              >
                {back.label}
              </Button>
            ) : null}
            <PanelTitle>{t('cashier:ws.billDetails')}</PanelTitle>
            {readOnly ? (
              <Status tone="info" label={t('cashier:ws.readOnlyBill')} />
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {onPrintBill ? (
              <Button
                type="button"
                variant="other"
                size="sm"
                onClick={onPrintBill}
              >
                <SharedIcon name="printer" />
                <span>{t('cashier:bill.printBill')}</span>
              </Button>
            ) : null}
            <WsMoreMenu
              ariaLabel={t('cashier:ws.moreActions')}
              bordered={false}
              items={
                admission?.onChangeBed && onOpenPatient
                  ? [
                      {
                        label: t('cashier:ws.patientDetails'),
                        onSelect: onOpenPatient,
                      },
                      ...menu,
                    ]
                  : menu
              }
            />
          </div>
        </>
      }
      foot={
        olderDebt || onGoToPayment || admission ? (
          <>
            {admission ? (
              <div className="flex items-center justify-between gap-2">
                <WsText size="label" tone="quiet">
                  {t('cashier:ws.inpatientNotFinal')}
                </WsText>
                {admission.onDischarge ? (
                  <ActionLink onClick={admission.onDischarge}>
                    {t('cashier:admission.discharge')}
                  </ActionLink>
                ) : null}
              </div>
            ) : null}
            {olderDebt ? (
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <SharedIcon name="alert-circle" tone="debt" />
                  <WsText tone="debt">
                    {t('cashier:ws.olderDebt', {
                      amount: fmt(olderDebt.total),
                    })}
                  </WsText>
                </div>
                {olderDebt.onView ? (
                  <ActionLink trailingChevron onClick={olderDebt.onView}>
                    {t('cashier:ws.viewDebt')}
                  </ActionLink>
                ) : null}
              </div>
            ) : null}
            {onGoToPayment ? (
              <Button
                type="button"
                variant="main"
                size="lg"
                onClick={onGoToPayment}
                className="w-full"
              >
                {t('cashier:ws.receivePayment')}
              </Button>
            ) : null}
          </>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-1.5 pt-3.5 pb-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <RecordTitle>{patientLabel}</RecordTitle>
          <Status tone={status.tone} label={status.label} />
          {isEmergency ? (
            <Status tone="bad" label={t('cashier:status.emergency')} />
          ) : null}
          {isWalkIn ? (
            <Status tone="info" label={t('cashier:status.walk_in')} />
          ) : null}
          {detail?.visitRejected ? (
            <Status tone="bad" label={t('cashier:status.not_saved')} />
          ) : detail?.visitPending ? (
            <Status tone="warn" label={t('cashier:status.waiting')} />
          ) : null}
        </div>
        <WsText tone="quiet">{whoLine}</WsText>
        <div className="flex items-center justify-between gap-2 pt-1">
          <WsText weight="semibold" numeric>
            {admission
              ? admission.place
              : visit
                ? t('cashier:bill.title', { number: visit.visit_number })
                : t('cashier:newBill')}
          </WsText>
          {admission?.onChangeBed ? (
            <ActionLink onClick={admission.onChangeBed}>
              {t('cashier:admission.changeBed')}
            </ActionLink>
          ) : onOpenPatient ? (
            <ActionLink trailingChevron onClick={onOpenPatient}>
              {t('cashier:ws.patientDetails')}
            </ActionLink>
          ) : null}
        </div>
        {buyerName ? (
          <WsField
            label={t('cashier:bill.buyerNameLabel')}
            value={buyerName.value}
            maxLength={120}
            onChange={buyerName.onChange}
          />
        ) : null}
      </div>

      <div className="-mx-5">
        <WsRule />
      </div>

      <div className="flex flex-col gap-3.5 pt-2.5">
        {givenAt ? (
          <div className="grid grid-cols-2 gap-3">
            <WsField
              label={t('cashier:bill.givenAtDateLabel')}
              type="date"
              value={givenAt.date}
              onChange={givenAt.onDate}
            />
            <WsField
              label={t('cashier:bill.givenAtTimeLabel')}
              type="time"
              value={givenAt.time}
              onChange={givenAt.onTime}
            />
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {!wasAdmitted ? (
              <SubHeading>{t('cashier:ws.billItems')}</SubHeading>
            ) : (
              <WsMiniToggle<'item' | 'day'>
                value={viewMode}
                onChange={setViewMode}
                options={[
                  { value: 'item', label: t('cashier:ws.billItems') },
                  { value: 'day', label: t('cashier:admission.dayByDay') },
                ]}
              />
            )}
          </div>
          {onAddItem ? (
            <AddItemSearch
              hospitalCode={hospitalCode}
              clinicId={clinicId}
              currency={currency}
              onlyProducts={isWalkIn}
              inputRef={addItemInputRef}
              onAdd={onAddItem}
            />
          ) : null}
        </div>

        {itemEditingNote ? (
          <WsText size="label" tone="quiet">
            {itemEditingNote}
          </WsText>
        ) : null}

        {isEmergency && !readOnly && drugsOnBill.length > 0 ? (
          <ToneArea tone="warn" compact>
            <div className="flex flex-col gap-0.5">
              <WsText weight="semibold" tone="warn">
                {t('cashier:bill.emergencyPharmacyNotice')}
              </WsText>
              <WsText size="label" tone="warn">
                {t('cashier:bill.emergencyExistingDrugs', {
                  list: drugsOnBill.join(', '),
                })}
              </WsText>
            </div>
          </ToneArea>
        ) : null}

        {missingPrices > 0 ? (
          <ToneArea tone="warn" compact>
            <WsText weight="semibold" tone="warn">
              {t('cashier:bill.missingPriceNotice', { count: missingPrices })}
            </WsText>
            {!canSetPrice ? (
              <WsText size="label" tone="warn">
                {' '}
                {t('cashier:bill.missingPriceAdminHint')}
              </WsText>
            ) : null}
          </ToneArea>
        ) : null}

        {shownRows.length === 0 ? (
          <WsEmptyBox>{t('cashier:bill.noItems')}</WsEmptyBox>
        ) : (
          <BillRowsTable
            rows={shownRows}
            byDay={byDay}
            openedAt={visit?.opened_at}
            currency={currency}
            timeZone={timeZone}
            actions={rowActions}
          />
        )}

        {rows.some((r) => r.isDraft) ? (
          <WsText size="label" tone="quiet">
            {t('cashier:bill.draftSavedNote')}
          </WsText>
        ) : null}

        <div className="flex flex-col items-end gap-3 pr-2.5 pb-6">
          <TotalLine
            label={
              inBed
                ? t('patients:admittedWs.chargesToDate')
                : t('cashier:ws.billTotal')
            }
            value={fmt(total)}
          />
          <TotalLine
            label={
              inBed
                ? t('patients:admittedWs.depositsPaid')
                : t('cashier:ws.alreadyPaid')
            }
            value={fmt(paid)}
            tone={paid > 0 ? 'ok' : 'ink'}
          />
          {balance < 0 ? (
            <>
              <TotalLine
                label={
                  inBed
                    ? t('patients:admission.leftFromDeposit')
                    : t('cashier:bill.toGiveBack')
                }
                value={fmt(-balance)}
                tone={inBed ? 'ok' : 'warn'}
              />
              {!inBed && !readOnly ? (
                <WsText size="label" tone="quiet">
                  {t('cashier:bill.giveBackHint')}
                </WsText>
              ) : null}
            </>
          ) : null}
        </div>
      </div>

      <div className="mt-auto flex flex-col">
        <BillPaymentHistory
          payments={detail?.payments ?? []}
          staffNames={detail?.staffNames ?? {}}
          pendingIds={detail?.pendingPaymentIds}
          rejectedIds={detail?.rejectedPaymentIds}
          currency={currency}
          timeZone={timeZone}
          canChange={canChangePayments}
          onPrint={onPrintPayment}
          onDownload={onDownloadPayment}
          onRefund={onRefundPayment}
          onCorrect={onCorrectPayment}
        />

        {admission ? (
          <Fold
            title={t('cashier:ws.bedStayHistory')}
            icon={<SharedIcon name="bed" />}
          >
            <WsDividerList>
              {admission.stays.map((stay) => (
                <div
                  key={stay.id}
                  className="flex items-center justify-between gap-2 py-2"
                >
                  <WsText weight="semibold">{stay.place}</WsText>
                  <WsText size="label" tone="quiet" numeric>
                    {stay.endedAt
                      ? t('cashier:ws.fromTo', {
                          start: formatDateTime(stay.startedAt, lang, timeZone),
                          end: formatDateTime(stay.endedAt, lang, timeZone),
                        })
                      : t('cashier:ws.sinceStart', {
                          date: formatDateTime(stay.startedAt, lang, timeZone),
                        })}
                  </WsText>
                </div>
              ))}
            </WsDividerList>
          </Fold>
        ) : null}

        {!isWalkIn && earlierVisits.length > 0 ? (
          <Fold
            title={t('cashier:ws.earlierVisits')}
            icon={<SharedIcon name="receipt" />}
            summary={String(earlierVisits.length)}
          >
            <WsDividerList>
              {earlierVisits.map((earlier) => (
                <WsButtonSurface
                  key={earlier.visit.id}
                  onClick={() => onOpenVisit(earlier.visit.id)}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <SharedIcon name="calendar" />
                    <div className="flex min-w-0 flex-col">
                      <WsText weight="semibold" numeric truncate>
                        {earlier.visit.visit_number}
                      </WsText>
                      <WsText size="label" tone="quiet" numeric>
                        {formatDate(earlier.visit.opened_at, lang, timeZone)}
                      </WsText>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <WsText weight="semibold" numeric>
                      {fmt(
                        earlier.balance > 0 ? earlier.balance : earlier.total,
                      )}
                    </WsText>
                    <Status
                      tone={billStatusTone(earlier.status)}
                      label={t(`cashier:status.${earlier.status}`)}
                    />
                  </div>
                </WsButtonSurface>
              ))}
            </WsDividerList>
          </Fold>
        ) : null}
      </div>
    </WorkspacePanel>
  )
}

function TotalLine({
  label,
  value,
  tone = 'ink',
}: {
  label: string
  value: string
  tone?: 'ink' | 'ok' | 'warn'
}) {
  return (
    <div className="flex w-64 items-center justify-between">
      <WsText tone="quiet">{label}</WsText>
      <WsText weight="bold" tone={tone} numeric>
        {value}
      </WsText>
    </div>
  )
}

function AddItemSearch({
  hospitalCode,
  clinicId,
  currency,
  onlyProducts,
  inputRef,
  onAdd,
}: {
  hospitalCode: string
  clinicId: string
  currency: string
  /** A walk-in buys from the pharmacy only. */
  onlyProducts: boolean
  inputRef?: React.RefObject<HTMLInputElement | null>
  onAdd: (opt: CatalogBillItemOption) => boolean
}) {
  const { t, i18n } = useTranslation('cashier')
  const [query, setQuery] = useState('')
  const { options, resolvedQuery } = useCatalogSearchForBill(
    hospitalCode,
    clinicId,
    query,
    {
      onlyProducts,
    },
  )
  const choose = (opt: CatalogBillItemOption | undefined) => {
    if (opt && onAdd(opt)) setQuery('')
  }
  return (
    <WsSearchInput
      ref={inputRef}
      size="compact"
      value={query}
      ariaLabel={t('cashier:ws.addServiceOrScan')}
      placeholder={t('cashier:ws.addServiceOrScan')}
      clearLabel={t('cashier:ws.clearSearch')}
      onChange={setQuery}
      onClear={() => setQuery('')}
      onEscape={() => setQuery('')}
      resultsQuery={resolvedQuery}
      emptyText={t('cashier:bill.noItemsMatch', { query })}
      results={options.slice(0, 12).map((opt) => ({
        key: opt.key,
        label: opt.displayLabel,
        meta:
          opt.kind !== 'product'
            ? undefined
            : (opt.pharmacyStockSmallest ?? 0) > 0
              ? t('cashier:bill.stockCount', {
                  count: opt.pharmacyStockSmallest ?? 0,
                  unit: opt.smallestUnitName,
                })
              : t('cashier:bill.noStock'),
        trailing:
          opt.price !== null
            ? formatMoney(opt.price, currency, i18n.language, false)
            : t('cashier:status.price_needed'),
      }))}
      onSelectResult={(key) => choose(options.find((o) => o.key === key))}
      className="w-full sm:w-bill-search"
    />
  )
}
