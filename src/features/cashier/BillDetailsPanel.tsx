import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Fold } from '@/components/shared/Fold'
import { Status } from '@/components/shared/Status'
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
  WsIconButton,
  WsInlineQty,
  WsMiniToggle,
  WsMoreMenu,
  WsSearchInput,
  WsTable,
  WsTableCell,
  WsTableRow,
  WsText,
  type WsMenuOption,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import type { CatalogBillItemOption, EarlierVisitRow } from '@/db/cashier'
import type { PatientRecord, PaymentRecord, VisitRecord } from '@/db/types'
import {
  billStatusTone,
  paymentMethodLabel,
} from '@/features/cashier/cashierFormat'
import type { BillTableRow } from '@/features/cashier/cashierWorkspaceTypes'
import { formatDate, formatTime, todayIsoDateInTimeZone } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { computePaymentRefundEligibility } from '@/rules/cashier'
import { ageFromBirthDate } from '@/rules/patients'

export interface BillDetailsPanelProps {
  currency: string
  lang: 'en' | 'fr'
  timeZone?: string | null
  readOnly?: boolean
  backLabel?: string
  onBack?: () => void
  visit: VisitRecord | null
  patient: PatientRecord | null
  patientLabel: string
  statusBadge: {
    tone: 'ok' | 'warn' | 'bad' | 'info' | 'unpaid' | 'debt'
    label: string
  }
  isAdmitted: boolean
  isDischarged: boolean
  roomBadgeLabel?: string | null
  tableRows: readonly BillTableRow[]
  payments: readonly PaymentRecord[]
  earlierVisits: readonly EarlierVisitRow[]
  billTotal: number
  paidTotal: number
  olderDebtTotal: number
  oldestDebtVisitId: string | null
  canEditBill: boolean
  canAdmit: boolean
  canAttachPatient: boolean
  canSetPrice: boolean
  canCancelItem: boolean
  canTakeOffReturn: boolean
  canTakePayment: boolean
  canRefundOrCorrect: boolean
  isWalkIn: boolean
  isEmergency: boolean
  searchQuery: string
  onSearchQueryChange: (q: string) => void
  catalogOptions: readonly CatalogBillItemOption[]
  onAddCatalogOption: (opt: CatalogBillItemOption) => void
  onChangeDraftQty: (rowId: string, nextQty: number) => void
  onRemoveDraftRow: (rowId: string) => void
  onCancelItem: (row: BillTableRow) => void
  onSetPrice: (row: BillTableRow) => void
  onTakeOffReturn: (row: BillTableRow) => void
  onPrintBill: () => void
  onPrintPayment: (pay: PaymentRecord) => void
  onRefundPayment: (pay: PaymentRecord) => void
  onCorrectPayment: (pay: PaymentRecord) => void
  onOpenPatientDetails: () => void
  onOpenAdmit: () => void
  onOpenChangeBed: () => void
  onOpenDischarge: () => void
  onOpenUndoDischarge: () => void
  onOpenWhoIsPatient: () => void
  onOpenPaymentEarlier: () => void
  onOpenEarlierVisit: (visitId: string) => void
  onViewDebt: () => void
  addItemInputRef?: React.RefObject<HTMLInputElement | null>
  /** Shown as a bottom button on phones to advance from Bill details to Receive payment. */
  onGoToPayment?: () => void
  className?: string
}

export function BillDetailsPanel({
  currency,
  lang,
  timeZone,
  readOnly = false,
  backLabel,
  onBack,
  visit,
  patient,
  patientLabel,
  statusBadge,
  isAdmitted,
  isDischarged,
  roomBadgeLabel,
  tableRows,
  payments,
  earlierVisits,
  billTotal,
  paidTotal,
  olderDebtTotal,
  oldestDebtVisitId,
  canEditBill,
  canAdmit,
  canAttachPatient,
  canSetPrice,
  canCancelItem,
  canTakeOffReturn,
  canTakePayment,
  canRefundOrCorrect,
  isWalkIn,
  isEmergency,
  searchQuery,
  onSearchQueryChange,
  catalogOptions,
  onAddCatalogOption,
  onChangeDraftQty,
  onRemoveDraftRow,
  onCancelItem,
  onSetPrice,
  onTakeOffReturn,
  onPrintBill,
  onPrintPayment,
  onRefundPayment,
  onCorrectPayment,
  onOpenPatientDetails,
  onOpenAdmit,
  onOpenChangeBed,
  onOpenDischarge,
  onOpenUndoDischarge,
  onOpenWhoIsPatient,
  onOpenPaymentEarlier,
  onOpenEarlierVisit,
  onViewDebt,
  addItemInputRef,
  onGoToPayment,
  className,
}: BillDetailsPanelProps) {
  const { t } = useTranslation(['cashier', 'common'])
  const [viewMode, setViewMode] = useState<'item' | 'day'>('item')
  const fmt = (v: number) => formatMoney(v, currency, lang, true)
  const fmtPlain = (v: number) => formatMoney(v, currency, lang, false)

  const patientMeta = (() => {
    if (isWalkIn) return t('cashier:status.walk_in')
    const parts: string[] = []
    if (patient?.patient_number) parts.push(patient.patient_number)
    if (patient && !patient.is_unknown_patient) {
      const sexLabel =
        patient.sex === 'female'
          ? t('cashier:bill.sexFemale')
          : patient.sex === 'male'
            ? t('cashier:bill.sexMale')
            : null
      const age = ageFromBirthDate(patient.birth_date, new Date(), timeZone)
      const ageLabel = age
        ? age.unit === 'years'
          ? `${age.value} ${t('cashier:bill.yearsShort')}`
          : `${age.value} ${t('cashier:bill.monthsShort')}`
        : null
      const sexAge = [sexLabel, ageLabel].filter(Boolean).join(', ')
      if (sexAge) parts.push(sexAge)
    }
    parts.push(
      isAdmitted
        ? roomBadgeLabel || t('cashier:admission.admitted')
        : isDischarged && visit?.discharged_at
          ? t('cashier:admission.discharged', {
              date: formatDate(visit.discharged_at, lang, timeZone),
            })
          : t('cashier:ws.outpatient'),
    )
    return parts.join(' · ')
  })()

  const showPrintBill =
    Boolean(visit || tableRows.length > 0) &&
    !(isWalkIn && paidTotal <= 0 && billTotal > 0)

  const headerMenuItems: WsMenuOption[] = []
  if (!readOnly) {
    if (
      canAdmit &&
      !isWalkIn &&
      !isAdmitted &&
      !isDischarged &&
      (visit || tableRows.length > 0)
    ) {
      headerMenuItems.push({
        label: t('cashier:admission.admit'),
        onSelect: onOpenAdmit,
      })
    }
    if (canAdmit && isAdmitted) {
      headerMenuItems.push(
        {
          label: t('cashier:admission.changeBed'),
          onSelect: onOpenChangeBed,
        },
        {
          label: t('cashier:admission.discharge'),
          onSelect: onOpenDischarge,
        },
      )
    }
    if (canAdmit && isDischarged) {
      headerMenuItems.push({
        label: t('cashier:admission.undoDischarge'),
        onSelect: onOpenUndoDischarge,
      })
    }
    if (canAttachPatient) {
      headerMenuItems.push({
        label: t('cashier:bill.addPatientDetails'),
        onSelect: onOpenWhoIsPatient,
      })
    }
    if (canTakePayment && !isWalkIn && visit) {
      headerMenuItems.push({
        label: t('cashier:ws.paymentTakenEarlier'),
        onSelect: onOpenPaymentEarlier,
      })
    }
  }

  const columns = [
    { key: 'item', label: t('cashier:columns.item'), align: 'left' as const },
    { key: 'qty', label: t('cashier:columns.qty'), align: 'center' as const },
    {
      key: 'price',
      label: t('cashier:columns.unitPrice'),
      align: 'right' as const,
    },
    {
      key: 'amount',
      label: t('cashier:columns.amount'),
      align: 'right' as const,
    },
  ]

  const groupedByDay = (() => {
    if (!(isAdmitted || isDischarged) || viewMode !== 'day') return null
    const map = new Map<string, BillTableRow[]>()
    for (const r of tableRows) {
      const iso =
        r.givenAt ?? r.createdAt ?? visit?.opened_at ?? new Date().toISOString()
      const dayKey = todayIsoDateInTimeZone(new Date(iso), timeZone)
      const list = map.get(dayKey) ?? []
      list.push(r)
      map.set(dayKey, list)
    }
    return Array.from(map.entries()).sort((a, b) => b[0].localeCompare(a[0]))
  })()

  const renderItemRow = (row: BillTableRow) => {
    const rowMenuItems: WsMenuOption[] = []
    if (!row.isDraft && !row.cancelledAt && !readOnly) {
      if (canTakeOffReturn && row.returnedNotTakenOffUnits > 0) {
        rowMenuItems.push({
          label: t('cashier:returns.takeOffBill'),
          onSelect: () => onTakeOffReturn(row),
        })
      }
      if (canSetPrice && row.unitPrice === null) {
        rowMenuItems.push({
          label: t('cashier:bill.setPrice'),
          onSelect: () => onSetPrice(row),
        })
      }
      if (canCancelItem && row.kind !== 'room') {
        rowMenuItems.push({
          label: t('cashier:bill.cancelItem'),
          onSelect: () => onCancelItem(row),
          danger: true,
        })
      }
    }

    return (
      <WsTableRow key={row.id} cancelled={Boolean(row.cancelledAt)}>
        <WsTableCell first>
          <div className="flex flex-wrap items-center gap-1.5">
            <WsText weight="medium">{row.name}</WsText>
            {row.isDraft ? (
              <Status tone="info" label={t('cashier:bill.unsavedBadge')} />
            ) : null}
            {row.cancelledAt ? (
              <Status tone="disabled" label={t('cashier:status.cancelled')} />
            ) : null}
            {row.returnedNotTakenOffUnits > 0 ? (
              <Status
                tone="warn"
                label={t('cashier:returns.badge', {
                  count: row.returnedNotTakenOffUnits,
                })}
              />
            ) : null}
            {row.isRejected ? (
              <Status tone="bad" label={t('cashier:status.not_saved')} />
            ) : row.isPending ? (
              <Status tone="warn" label={t('cashier:status.waiting')} />
            ) : null}
          </div>
        </WsTableCell>
        <WsTableCell align="center">
          {row.isDraft && !readOnly ? (
            <WsInlineQty
              value={row.quantity}
              decreaseLabel={t('cashier:bill.decreaseQty')}
              increaseLabel={t('cashier:bill.increaseQty')}
              onDecrease={() =>
                row.quantity > 1
                  ? onChangeDraftQty(row.id, row.quantity - 1)
                  : onRemoveDraftRow(row.id)
              }
              onIncrease={() => onChangeDraftQty(row.id, row.quantity + 1)}
            />
          ) : (
            <WsText numeric>
              {row.quantity}
              {row.unitName && row.kind === 'product' && row.unitSize > 1
                ? ` ${row.unitName}`
                : ''}
            </WsText>
          )}
        </WsTableCell>
        <WsTableCell align="right">
          {row.unitPrice !== null ? (
            <WsText numeric>{fmtPlain(row.unitPrice)}</WsText>
          ) : (
            <Status tone="warn" label={t('cashier:status.price_needed')} />
          )}
        </WsTableCell>
        <WsTableCell align="right" last>
          <div className="flex items-center justify-end gap-1.5">
            {row.amount !== null ? (
              <WsText weight="semibold" numeric>
                {fmtPlain(row.amount)}
              </WsText>
            ) : (
              <Status tone="warn" label={t('cashier:status.price_needed')} />
            )}
            {row.isDraft && !readOnly ? (
              <WsIconButton
                icon="x"
                size="xs"
                bordered={false}
                danger
                ariaLabel={t('cashier:ws.removeRow')}
                onClick={() => onRemoveDraftRow(row.id)}
              />
            ) : (
              <WsMoreMenu
                ariaLabel={t('cashier:ws.rowActions')}
                bordered={false}
                revealOnRowHover
                items={rowMenuItems}
              />
            )}
          </div>
        </WsTableCell>
      </WsTableRow>
    )
  }

  return (
    <WorkspacePanel
      slot="ws-bill"
      dividerRight={!readOnly}
      ariaLabel={t('cashier:ws.billDetails')}
      className={className}
      headClassName="flex items-center justify-between gap-2 px-5 py-3"
      bodyClassName="flex flex-col gap-4 px-5 py-4"
      footClassName="px-5 py-2.5"
      head={
        <>
          <div className="flex min-w-0 items-center gap-2.5">
            {onBack && backLabel ? (
              <Button type="button" variant="ghost" size="sm" onClick={onBack}>
                {backLabel}
              </Button>
            ) : null}
            <PanelTitle>{t('cashier:ws.billDetails')}</PanelTitle>
            {readOnly ? (
              <Status tone="info" label={t('cashier:ws.readOnlyBill')} />
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {showPrintBill ? (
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
              items={headerMenuItems}
            />
          </div>
        </>
      }
      foot={
        olderDebtTotal > 0 || onGoToPayment ? (
          <div className="flex flex-col gap-2">
            {olderDebtTotal > 0 ? (
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <SharedIcon name="alert-circle" />
                  <WsText weight="semibold" tone="debt">
                    {t('cashier:ws.olderDebt', { amount: fmt(olderDebtTotal) })}
                  </WsText>
                </div>
                {oldestDebtVisitId ? (
                  <ActionLink trailingChevron onClick={onViewDebt}>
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
          </div>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2.5">
          <RecordTitle>{patientLabel}</RecordTitle>
          <Status tone={statusBadge.tone} label={statusBadge.label} />
          {isEmergency ? (
            <Status tone="bad" label={t('cashier:status.emergency')} />
          ) : null}
          {isWalkIn ? (
            <Status tone="info" label={t('cashier:status.walk_in')} />
          ) : null}
        </div>
        <WsText tone="quiet">{patientMeta}</WsText>
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <WsText weight="semibold" numeric>
            {visit
              ? t('cashier:bill.title', { number: visit.visit_number })
              : t('cashier:newBill')}
          </WsText>
          {patient && !isWalkIn ? (
            <ActionLink trailingChevron onClick={onOpenPatientDetails}>
              {t('cashier:ws.patientDetails')}
            </ActionLink>
          ) : null}
        </div>
      </div>

      <div className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <SubHeading>{t('cashier:ws.billItems')}</SubHeading>
            {isAdmitted || isDischarged ? (
              <WsMiniToggle<'item' | 'day'>
                value={viewMode}
                onChange={setViewMode}
                options={[
                  { value: 'item', label: t('cashier:admission.byItem') },
                  { value: 'day', label: t('cashier:admission.dayByDay') },
                ]}
              />
            ) : null}
          </div>

          {canEditBill && !readOnly ? (
            <WsSearchInput
              ref={addItemInputRef}
              compact
              value={searchQuery}
              ariaLabel={t('cashier:ws.addServiceOrScan')}
              placeholder={t('cashier:ws.addServiceOrScan')}
              onChange={onSearchQueryChange}
              onClear={() => onSearchQueryChange('')}
              onEnter={() => {
                if (catalogOptions.length > 0) {
                  onAddCatalogOption(catalogOptions[0]!)
                  onSearchQueryChange('')
                }
              }}
              emptyText={t('cashier:bill.noItemsMatch', { query: searchQuery })}
              results={catalogOptions.slice(0, 12).map((opt) => ({
                key: opt.key,
                label: opt.displayLabel,
                meta:
                  opt.kind === 'product'
                    ? opt.pharmacyStockSmallest && opt.pharmacyStockSmallest > 0
                      ? t('cashier:bill.stockCount', {
                          count: opt.pharmacyStockSmallest,
                          unit: opt.smallestUnitName,
                        })
                      : t('cashier:bill.noStock')
                    : undefined,
                trailing:
                  opt.price !== null
                    ? fmtPlain(opt.price)
                    : t('cashier:status.price_needed'),
              }))}
              onSelectResult={(key) => {
                const found = catalogOptions.find((o) => o.key === key)
                if (found) {
                  onAddCatalogOption(found)
                  onSearchQueryChange('')
                }
              }}
              className="w-full sm:w-56"
            />
          ) : null}
        </div>

        {tableRows.length === 0 ? (
          <WsEmptyBox>{t('cashier:bill.noItems')}</WsEmptyBox>
        ) : groupedByDay ? (
          <div className="flex flex-col gap-3">
            {groupedByDay.map(([dayKey, dayRows]) => (
              <div key={dayKey} className="flex flex-col gap-1">
                <WsText size="label" weight="semibold" tone="quiet">
                  {formatDate(`${dayKey}T12:00:00Z`, lang, timeZone)}
                </WsText>
                <WsTable columns={columns}>
                  {dayRows.map(renderItemRow)}
                </WsTable>
              </div>
            ))}
          </div>
        ) : (
          <WsTable columns={columns}>{tableRows.map(renderItemRow)}</WsTable>
        )}

        <div className="flex flex-col items-end gap-1 pt-2 pr-2">
          <div className="flex w-56 items-center justify-between">
            <WsText tone="quiet">{t('cashier:ws.billTotal')}</WsText>
            <WsText weight="bold" numeric>
              {fmt(billTotal)}
            </WsText>
          </div>
          <div className="flex w-56 items-center justify-between">
            <WsText tone="quiet">{t('cashier:ws.alreadyPaid')}</WsText>
            <WsText weight="semibold" numeric>
              {fmt(paidTotal)}
            </WsText>
          </div>
        </div>
      </div>

      <div className="flex flex-col">
        <Fold
          title={t('cashier:ws.paymentHistory')}
          summary={
            payments.length > 0
              ? t('cashier:ws.paymentCount', { count: payments.length })
              : undefined
          }
        >
          {payments.length === 0 ? (
            <div className="px-2">
              <WsText tone="quiet">{t('cashier:bill.noPayments')}</WsText>
            </div>
          ) : (
            <WsDividerList>
              {payments.map((pay) => {
                const eligibility = computePaymentRefundEligibility(
                  pay,
                  payments,
                )
                const isProvider = Boolean(pay.provider)
                return (
                  <div
                    key={pay.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-2 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <SharedIcon name="history" />
                        <WsText weight="semibold" numeric>
                          {pay.receipt_number}
                        </WsText>
                        <WsText weight="semibold">
                          · {paymentMethodLabel(t, pay.method)}
                        </WsText>
                      </div>
                      <div className="pl-6">
                        <WsText size="label" tone="quiet" numeric>
                          {formatDate(pay.taken_at, lang, timeZone)}{' '}
                          {formatTime(pay.taken_at, lang, timeZone)}
                          {pay.reason ? ` · ${pay.reason}` : ''}
                        </WsText>
                      </div>
                      <div className="flex items-center gap-3 pl-6 pt-1">
                        <ActionLink
                          size="label"
                          onClick={() => onPrintPayment(pay)}
                        >
                          {t('cashier:bill.print')}
                        </ActionLink>
                        {canRefundOrCorrect &&
                        !readOnly &&
                        eligibility.canRefund ? (
                          <ActionLink
                            size="label"
                            onClick={() => onRefundPayment(pay)}
                          >
                            {t('cashier:bill.refund')}
                          </ActionLink>
                        ) : null}
                        {canRefundOrCorrect &&
                        !readOnly &&
                        eligibility.canCorrect &&
                        !isProvider ? (
                          <ActionLink
                            size="label"
                            onClick={() => onCorrectPayment(pay)}
                          >
                            {t('cashier:bill.correct')}
                          </ActionLink>
                        ) : null}
                      </div>
                    </div>
                    <WsText weight="semibold" numeric>
                      {fmt(pay.amount)}
                    </WsText>
                  </div>
                )
              })}
            </WsDividerList>
          )}
        </Fold>

        {!isWalkIn && earlierVisits.length > 0 ? (
          <Fold
            title={t('cashier:ws.earlierVisits')}
            summary={String(earlierVisits.length)}
          >
            <WsDividerList>
              {earlierVisits.map((ev) => (
                <WsButtonSurface
                  key={ev.visit.id}
                  onClick={() => onOpenEarlierVisit(ev.visit.id)}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <SharedIcon name="calendar" />
                    <div className="min-w-0 flex flex-col">
                      <WsText weight="semibold" numeric truncate>
                        {ev.visit.visit_number}
                      </WsText>
                      <WsText size="label" tone="quiet" numeric>
                        {formatDate(ev.visit.opened_at, lang, timeZone)}
                      </WsText>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <WsText weight="semibold" numeric>
                      {fmt(ev.balance > 0 ? ev.balance : ev.total)}
                    </WsText>
                    <Status
                      tone={billStatusTone(ev.status)}
                      label={t(`cashier:status.${ev.status}`)}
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
