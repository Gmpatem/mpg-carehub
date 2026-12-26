import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useOutletContext, useSearchParams } from 'react-router'
import { Choice } from '@/components/shared/Choice'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Money } from '@/components/shared/Money'
import { PrintPortal } from '@/components/shared/paper/PrintHost'
import { ReceiptPaper } from '@/components/shared/paper/ReceiptPaper'
import { SectionCard } from '@/components/shared/SectionCard'
import { ShiftReportCard } from '@/components/shared/ShiftReportCard'
import { Status } from '@/components/shared/Status'
import { BodyText, HelpText, ToneText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { getHospitalDb } from '@/db/database'
import {
  useClosingsReportData,
  usePharmacyShiftReportDetail,
} from '@/db/reports'
import type {
  CashClosingRecord,
  CashHandoverRecord,
  ClinicRecord,
  PaymentRecord,
} from '@/db/types'
import { paymentMethodLabel } from '@/lib/paymentMethod'
import { useReportsLayoutContext } from '@/features/reports/reportsContext'
import type { ExcelSheetSpec } from '@/lib/exportExcel'
import { formatDateTime, formatTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { canReceiveCashWithFallback } from '@/rules/permissions'
import { comparePaymentsOrder } from '@/rules/cashier'
import {
  isNoCashClosing,
  monthKeyFromDateKey,
  type NotClosedYetRow,
} from '@/rules/reports'
import { receiveCashOp } from '@/sync/cashierOps'

interface ReceiveDialogState {
  closing: CashClosingRecord
  correctsHandoverId: string | null
}

export function ClosingsSection({
  hospitalCode,
  clinic,
  todayDateKey,
}: {
  hospitalCode: string
  clinic: ClinicRecord
  todayDateKey: string
}) {
  const { t, i18n } = useTranslation(['reports', 'cashier', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const outletCtx = useOutletContext<{
    activeStaffId?: string
    activeStaffName?: string
    activeStaffRoles?: string[]
    activeDeviceId?: string
  }>()
  const [searchParams, setSearchParams] = useSearchParams()
  const pharmacyShiftId = searchParams.get('pharmacyShift')
  const { setExportSpec, setHeading } = useReportsLayoutContext()

  const defaultFrom = `${monthKeyFromDateKey(todayDateKey)}-01`
  const [fromDate, setFromDate] = useState(defaultFrom)
  const [toDate, setToDate] = useState(todayDateKey)
  const [diffOnly, setDiffOnly] = useState(searchParams.get('diff') === '1')
  const [selected, setSelected] = useState<CashClosingRecord | null>(null)
  const [selectedPayments, setSelectedPayments] = useState<PaymentRecord[]>([])
  useEffect(() => {
    if (!selected) {
      setSelectedPayments([])
      return
    }
    let cancelled = false
    void getHospitalDb(hospitalCode)
      .payments.where('closing_id')
      .equals(selected.id)
      .toArray()
      .then((rows) => {
        if (!cancelled) {
          setSelectedPayments([...rows].sort(comparePaymentsOrder))
        }
      })
    return () => {
      cancelled = true
    }
  }, [hospitalCode, selected])
  const [printKey, setPrintKey] = useState<number | null>(null)
  const [slipPrintKey, setSlipPrintKey] = useState<number | null>(null)
  const [lastSlip, setLastSlip] = useState<{
    closing: CashClosingRecord
    handover: CashHandoverRecord
  } | null>(null)

  const [receiveState, setReceiveState] = useState<ReceiveDialogState | null>(
    null,
  )
  const [amountStr, setAmountStr] = useState('')
  const [reason, setReason] = useState('')
  const [remark, setRemark] = useState('')
  const [receiveError, setReceiveError] = useState('')
  const { submitting, runLocked } = useSubmitLock()

  const [fallbackStaff, setFallbackStaff] = useState<{
    id: string
    name: string
    roles: string[]
  } | null>(null)
  useEffect(() => {
    if (outletCtx?.activeStaffId || !hospitalCode) return
    let cancelled = false
    void getHospitalDb(hospitalCode)
      .local_staff_auth.toCollection()
      .first()
      .then((s) => {
        if (!cancelled && s) {
          setFallbackStaff({
            id: s.staff_id,
            name: s.full_name,
            roles: s.roles,
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [outletCtx?.activeStaffId, hospitalCode])

  const activeStaffId = outletCtx?.activeStaffId || fallbackStaff?.id || ''
  const activeRoles = outletCtx?.activeStaffRoles ?? fallbackStaff?.roles ?? []
  const cashHandoverEnabled = clinic.cash_handover_enabled !== false

  const currency = clinic.currency
  const timeZone = clinic.time_zone
  const methods = useMemo(
    () => clinic.payment_methods ?? ['cash', 'mtn_momo', 'orange_money'],
    [clinic.payment_methods],
  )

  const { data, loading } = useClosingsReportData(
    hospitalCode,
    clinic,
    fromDate,
    toDate,
    diffOnly,
  )
  const { data: pharmShiftDetail, loading: pharmShiftLoading } =
    usePharmacyShiftReportDetail(hospitalCode, clinic.id, pharmacyShiftId)
  const activeStaffList = useMemo(
    () => (data ? Array.from(data.staffById.values()) : []),
    [data],
  )
  const canReceiveCash = selected
    ? canReceiveCashWithFallback(
        activeRoles,
        clinic.cash_handover_receiver ?? 'accountant',
        activeStaffList,
        selected.cashier_id,
      )
    : false

  useEffect(() => {
    setHeading(t('reports:closings.title'))
  }, [setHeading, t])

  const openReceiveDialog = (
    closing: CashClosingRecord,
    correctsHandoverId: string | null = null,
  ) => {
    setAmountStr('')
    setReason('')
    setRemark('')
    setReceiveError('')
    setReceiveState({ closing, correctsHandoverId })
  }

  const parsedAmount = amountStr.replace(/\D+/g, '')
  const hasAmount = parsedAmount.length > 0
  const numericAmount = hasAmount ? Number(parsedAmount) : 0
  const liveDiff = receiveState
    ? numericAmount - receiveState.closing.counted_cash
    : 0
  const needsReason = Boolean(
    receiveState &&
    (receiveState.correctsHandoverId !== null || (hasAmount && liveDiff !== 0)),
  )

  const handleConfirmReceive = () => {
    if (!receiveState || submitting) return
    if (!hasAmount || !Number.isFinite(numericAmount) || numericAmount < 0) {
      setReceiveError(t('reports:closings.amountRequired'))
      return
    }
    if (needsReason && !reason.trim()) {
      setReceiveError(t('reports:closings.reasonRequired'))
      return
    }
    setReceiveError('')
    const targetClosing = receiveState.closing
    const corrId = receiveState.correctsHandoverId
    void runLocked(async () => {
      const res = await receiveCashOp({
        hospitalCode,
        clinicId: clinic.id,
        staffId: activeStaffId,
        deviceId: outletCtx?.activeDeviceId,
        closingId: targetClosing.id,
        countedCash: targetClosing.counted_cash,
        amountReceived: numericAmount,
        reason: reason.trim() || null,
        remark: remark.trim() || null,
        correctsHandoverId: corrId,
      })
      setReceiveState(null)
      setSelected(null)
      setLastSlip({ closing: targetClosing, handover: res.handover })
      appFeedback.showToast({ message: t('reports:closings.slipTitle') })
    })
  }

  const exportSpec = useMemo((): {
    fileName: string
    sheets: ExcelSheetSpec[]
  } | null => {
    if (!data) return null
    return {
      fileName: `closings-${fromDate}-${toDate}.xlsx`,
      sheets: [
        {
          sheetName: t('reports:closings.title'),
          title: t('reports:closings.title'),
          periodLabel: `${fromDate} – ${toDate}`,
          hospitalName: clinic.name,
          columns: [
            { header: t('reports:closings.colFrom'), width: 20 },
            { header: t('reports:closings.colClosed'), width: 20 },
            { header: t('reports:closings.colCashier'), width: 24 },
            { header: t('reports:closings.colComputer'), width: 18 },
            {
              header: t('reports:closings.colExpected'),
              width: 16,
              format: '#,##0',
            },
            {
              header: t('reports:closings.colCounted'),
              width: 16,
              format: '#,##0',
            },
            {
              header: t('reports:closings.colDifference'),
              width: 16,
              format: '#,##0',
            },
            { header: t('reports:closings.colNote'), width: 24 },
            { header: t('reports:closings.colReceived'), width: 32 },
            { header: t('reports:closings.colRemark'), width: 28 },
          ],
          rows: data.closings.map((c) => {
            const eff = data.effectiveHandoverByClosing.get(c.id)
            const beforeStart = Boolean(
              clinic.cash_handover_from &&
              c.closed_at < clinic.cash_handover_from,
            )
            const receivedLabel = eff
              ? t('reports:closings.receivedByShort', {
                  name: data.staffById.get(eff.received_by)?.full_name ?? '—',
                  when: formatDateTime(eff.received_at, lang, timeZone),
                  amount: formatMoney(eff.amount_received, currency, lang),
                })
              : isNoCashClosing(c)
                ? t('reports:closings.noCashToBring')
                : !beforeStart && cashHandoverEnabled
                  ? t('reports:closings.waitingHandover')
                  : '—'
            const fromAt = data.periodFromByClosing.get(c.id)
            return [
              fromAt ? formatDateTime(fromAt, lang, timeZone) : '—',
              formatDateTime(c.closed_at, lang, timeZone),
              data.staffById.get(c.cashier_id)?.full_name ?? '',
              data.deviceById.get(c.device_id)?.label ?? '',
              c.expected_by_method.cash ?? 0,
              c.counted_cash,
              c.difference,
              c.note ?? '',
              receivedLabel,
              eff?.remark ?? '',
            ]
          }),
        },
      ],
    }
  }, [
    data,
    clinic.name,
    clinic.cash_handover_from,
    cashHandoverEnabled,
    currency,
    fromDate,
    toDate,
    lang,
    t,
    timeZone,
  ])

  useEffect(() => {
    setExportSpec(exportSpec)
    return () => setExportSpec(null)
  }, [exportSpec, setExportSpec])

  const openColumns = useMemo<readonly DataTableColumn<NotClosedYetRow>[]>(
    () => [
      {
        key: 'cashier',
        header: t('reports:closings.colCashier'),
        render: (row) => (
          <BodyText weight="semibold">
            {data?.staffById.get(row.staffId)?.full_name ?? ''}
          </BodyText>
        ),
      },
      {
        key: 'device',
        header: t('reports:closings.colComputer'),
        render: (row) => data?.deviceById.get(row.deviceId)?.label ?? '',
      },
      {
        key: 'since',
        header: t('reports:closings.colSince'),
        render: (row) => formatDateTime(row.earliestTakenAt, lang, timeZone),
      },
      {
        key: 'lastSync',
        header: t('reports:closings.colLastSync'),
        render: (row) => {
          const seen = data?.deviceById.get(row.deviceId)?.last_seen
          return seen ? formatTime(seen, lang, timeZone) : '—'
        },
      },
      {
        key: 'expected',
        header: t('reports:closings.colCashExpected'),
        align: 'right',
        render: (row) => (
          <BodyText weight="bold" numeric>
            <Money
              amount={row.expectedCash}
              currency={currency}
              locale={lang}
            />
          </BodyText>
        ),
      },
    ],
    [currency, data, lang, t, timeZone],
  )

  const closedColumns = useMemo<readonly DataTableColumn<CashClosingRecord>[]>(
    () => [
      {
        key: 'from',
        header: t('reports:closings.colFrom'),
        render: (row) => {
          const fromAt = data?.periodFromByClosing.get(row.id)
          return fromAt ? formatDateTime(fromAt, lang, timeZone) : '—'
        },
      },
      {
        key: 'closed',
        header: t('reports:closings.colClosed'),
        render: (row) => (
          <Button type="button" variant="link" onClick={() => setSelected(row)}>
            {formatDateTime(row.closed_at, lang, timeZone)}
          </Button>
        ),
      },
      {
        key: 'cashier',
        header: t('reports:closings.colCashier'),
        render: (row) => data?.staffById.get(row.cashier_id)?.full_name ?? '',
      },
      {
        key: 'device',
        header: t('reports:closings.colComputer'),
        render: (row) => data?.deviceById.get(row.device_id)?.label ?? '',
      },
      {
        key: 'expected',
        header: t('reports:closings.colExpected'),
        align: 'right',
        render: (row) => (
          <Money
            amount={row.expected_by_method.cash ?? 0}
            currency={currency}
            locale={lang}
          />
        ),
      },
      {
        key: 'counted',
        header: t('reports:closings.colCounted'),
        align: 'right',
        render: (row) => (
          <Money amount={row.counted_cash} currency={currency} locale={lang} />
        ),
      },
      {
        key: 'diff',
        header: t('reports:closings.colDifference'),
        align: 'right',
        render: (row) => (
          <BodyText weight="bold" numeric>
            {row.difference > 0 ? '+' : ''}
            <Money amount={row.difference} currency={currency} locale={lang} />
          </BodyText>
        ),
      },
      {
        key: 'received',
        header: t('reports:closings.colReceived'),
        render: (row) => {
          const eff = data?.effectiveHandoverByClosing.get(row.id)
          if (eff) {
            return (
              <div className="flex flex-col gap-0.5">
                <Status tone="ok" label={t('reports:closings.receivedState')} />
                <HelpText>
                  {t('reports:closings.receivedByShort', {
                    name:
                      data?.staffById.get(eff.received_by)?.full_name ?? '—',
                    when: formatDateTime(eff.received_at, lang, timeZone),
                    amount: formatMoney(eff.amount_received, currency, lang),
                  })}
                </HelpText>
                {eff.difference !== 0 && eff.reason ? (
                  <HelpText>{eff.reason}</HelpText>
                ) : null}
                {eff.remark ? <HelpText>{eff.remark}</HelpText> : null}
              </div>
            )
          }
          if (isNoCashClosing(row)) {
            return (
              <Status tone="info" label={t('reports:closings.noCashToBring')} />
            )
          }
          const beforeStart = Boolean(
            clinic.cash_handover_from &&
            row.closed_at < clinic.cash_handover_from,
          )
          if (!beforeStart && cashHandoverEnabled) {
            return (
              <Status
                tone="warn"
                label={t('reports:closings.waitingHandover')}
              />
            )
          }
          return <HelpText>—</HelpText>
        },
      },
      {
        key: 'note',
        header: t('reports:closings.colNote'),
        render: (row) => row.note ?? '',
      },
    ],
    [
      cashHandoverEnabled,
      clinic.cash_handover_from,
      currency,
      data,
      lang,
      t,
      timeZone,
    ],
  )

  if (loading || !data) {
    return <LoadingRows rows={6} />
  }

  const selectedCorrections = Object.entries(
    selected?.corrections_by_method ?? {},
  )
  const selectedEffHandover = selected
    ? (data.effectiveHandoverByClosing.get(selected.id) ?? null)
    : null
  const selectedHandovers = selected
    ? (data.handoversByClosing.get(selected.id) ?? [])
    : []

  return (
    <>
      <div className="flex flex-col gap-4">
        <SectionCard title={t('reports:closings.notClosedYet')}>
          {data.notClosedYet.length === 0 ? (
            <HelpText>{t('reports:closings.noneOpen')}</HelpText>
          ) : (
            <div className="flex flex-col gap-2">
              <DataTable columns={openColumns} rows={data.notClosedYet} />
              <HelpText>{t('reports:closings.notClosedHelp')}</HelpText>
            </div>
          )}
        </SectionCard>

        <SectionCard title={t('reports:closings.closedHeading')}>
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end gap-3">
              <Choice<'all' | 'diff'>
                ariaLabel={t('reports:closings.closedHeading')}
                options={[
                  { value: 'all', label: t('reports:closings.filterAll') },
                  {
                    value: 'diff',
                    label: t('reports:closings.filterDiff', {
                      count: data.diffCount,
                    }),
                  },
                ]}
                value={diffOnly ? 'diff' : 'all'}
                onChange={(v) => {
                  const isDiff = v === 'diff'
                  setDiffOnly(isDiff)
                  setSearchParams(isDiff ? { diff: '1' } : {})
                }}
              />
              <Field
                label={t('reports:closings.from')}
                type="date"
                value={fromDate}
                onChange={(val) => {
                  if (val) setFromDate(val)
                }}
              />
              <Field
                label={t('reports:closings.to')}
                type="date"
                value={toDate}
                onChange={(val) => {
                  if (val) setToDate(val)
                }}
              />
            </div>

            {data.closings.length === 0 ? (
              <EmptyState
                title={t('reports:closings.emptyTitle')}
                body={t('reports:closings.emptyBody')}
              />
            ) : (
              <DataTable columns={closedColumns} rows={data.closings} />
            )}
          </div>
        </SectionCard>
      </div>

      {/* Closing detail dialog */}
      <Dialog
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null)
        }}
      >
        <DialogContent>
          {selected ? (
            <>
              <DialogHeader>
                <DialogTitle>
                  {t('reports:closings.detailTitle', {
                    name:
                      data.staffById.get(selected.cashier_id)?.full_name ?? '',
                  })}
                </DialogTitle>
                <DialogDescription>
                  <span className="inline-flex flex-wrap items-center gap-2">
                    <span>
                      {formatDateTime(selected.closed_at, lang, timeZone)},{' '}
                      {data.deviceById.get(selected.device_id)?.label ?? ''}
                    </span>
                    <Status
                      tone="info"
                      label={t('reports:closings.copyBadge')}
                    />
                  </span>
                </DialogDescription>
              </DialogHeader>
              <div className="flex flex-col gap-3">
                <ShiftReportCard
                  cashierName={
                    data.staffById.get(selected.cashier_id)?.full_name ?? ''
                  }
                  computerLabel={
                    data.deviceById.get(selected.device_id)?.label ?? ''
                  }
                  periodLabel={(() => {
                    const fromAt =
                      selectedPayments[0]?.created_at ??
                      data.periodFromByClosing.get(selected.id)
                    return fromAt
                      ? t('cashier:closeDay.periodLabel', {
                          from: formatDateTime(fromAt, lang, timeZone),
                          to: formatDateTime(
                            selected.closed_at,
                            lang,
                            timeZone,
                          ),
                        })
                      : formatDateTime(selected.closed_at, lang, timeZone)
                  })()}
                  methods={methods.map((m) => {
                    let paymentCount = 0
                    let received = 0
                    let refundCount = 0
                    let refunds = 0
                    for (const p of selectedPayments) {
                      if (p.method !== m) continue
                      if (p.kind === 'refund' || p.amount < 0) {
                        refunds += Math.abs(p.amount)
                        if (p.kind === 'refund') refundCount += 1
                      } else {
                        received += p.amount
                        if (p.kind === 'payment' || p.kind === 'deposit') {
                          paymentCount += 1
                        }
                      }
                    }
                    return {
                      id: m,
                      methodLabel: paymentMethodLabel(t, m),
                      paymentCount,
                      received,
                      refundCount,
                      refunds,
                      expected: selected.expected_by_method[m] ?? 0,
                    }
                  })}
                  corrections={selectedCorrections.map(([m, amount]) => ({
                    id: m,
                    methodLabel: paymentMethodLabel(t, m),
                    amount,
                  }))}
                  expectedCash={selected.expected_by_method.cash ?? 0}
                  countedCash={selected.counted_cash}
                  difference={selected.difference}
                  note={selected.note}
                  transactions={selectedPayments.map((p) => ({
                    id: p.id,
                    timeLabel: formatTime(p.created_at, lang, timeZone),
                    receiptNumber: p.receipt_number,
                    methodLabel: paymentMethodLabel(t, p.method),
                    amount: p.amount,
                  }))}
                  currency={currency}
                  locale={lang}
                  labels={{
                    cashier: t('reports:closings.colCashier'),
                    computer: t('reports:closings.colComputer'),
                    period: t('reports:closings.colFrom'),
                    method: t('cashier:columns.method'),
                    paymentsCount: t('reports:closings.paymentsCount'),
                    received: t('cashier:columns.received'),
                    refundsCount: t('reports:closings.refundsCount'),
                    refunds: t('cashier:columns.refunds'),
                    expected: t('cashier:columns.expected'),
                    correctionsTitle: t('reports:closings.correctionsEarlier'),
                    expectedCash: t('reports:closings.cashExpected'),
                    countedCash: t('reports:closings.cashCounted'),
                    difference: t('reports:closings.difference'),
                    note: t('reports:closings.note'),
                    transactionsTitle: t('reports:closings.transactionsTitle'),
                    time: t('reports:closings.colTime'),
                    receipt: t('reports:closings.colReceipt'),
                    amount: t('reports:closings.colAmount'),
                    noTransactions: t('reports:closings.noTransactions'),
                  }}
                />
                {selectedHandovers.length > 0 ? (
                  <div className="flex flex-col gap-1">
                    <BodyText weight="semibold">
                      {t('reports:closings.colReceived')}
                    </BodyText>
                    {selectedHandovers.map((h) => (
                      <HelpText key={h.id}>
                        {t('reports:closings.receivedByShort', {
                          name:
                            data.staffById.get(h.received_by)?.full_name ?? '—',
                          when: formatDateTime(h.received_at, lang, timeZone),
                          amount: formatMoney(
                            h.amount_received,
                            currency,
                            lang,
                          ),
                        })}
                        {h.difference !== 0 || h.reason
                          ? ` (${h.difference > 0 ? '+' : ''}${formatMoney(h.difference, currency, lang)}${h.reason ? `: ${h.reason}` : ''})`
                          : ''}
                        {h.remark ? ` — ${h.remark}` : ''}
                      </HelpText>
                    ))}
                  </div>
                ) : null}
              </div>
              <DialogFooter>
                {canReceiveCash &&
                selectedEffHandover &&
                selected.cashier_id !== activeStaffId ? (
                  <Button
                    type="button"
                    variant="other"
                    onClick={() =>
                      openReceiveDialog(selected, selectedEffHandover.id)
                    }
                  >
                    {t('reports:closings.correct')}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="other"
                  onClick={() => setPrintKey(Date.now())}
                >
                  {t('reports:closings.printAgain')}
                </Button>
                <Button
                  type="button"
                  variant="main"
                  onClick={() => setSelected(null)}
                >
                  {t('reports:closings.close')}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Receive cash / Correct handover dialog */}
      <Dialog
        open={receiveState !== null}
        onOpenChange={(open) => {
          if (!open) setReceiveState(null)
        }}
      >
        <DialogContent>
          {receiveState ? (
            <>
              <DialogHeader>
                <DialogTitle>
                  {receiveState.correctsHandoverId
                    ? t('reports:closings.receiveCorrectTitle', {
                        name:
                          data.staffById.get(receiveState.closing.cashier_id)
                            ?.full_name ?? '',
                      })
                    : t('reports:closings.receiveTitle', {
                        name:
                          data.staffById.get(receiveState.closing.cashier_id)
                            ?.full_name ?? '',
                      })}
                </DialogTitle>
                <DialogDescription>
                  {formatDateTime(
                    receiveState.closing.closed_at,
                    lang,
                    timeZone,
                  )}
                </DialogDescription>
              </DialogHeader>

              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <BodyText>{t('reports:closings.cashExpected')}</BodyText>
                  <Money
                    amount={receiveState.closing.expected_by_method.cash ?? 0}
                    currency={currency}
                    locale={lang}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <BodyText weight="semibold">
                    {t('reports:closings.cashCounted')}
                  </BodyText>
                  <Money
                    amount={receiveState.closing.counted_cash}
                    currency={currency}
                    locale={lang}
                  />
                </div>

                {methods.filter((m) => m !== 'cash').length > 0 ? (
                  <div className="flex flex-col gap-0.5">
                    <HelpText>{t('reports:closings.mobileMoneyInfo')}</HelpText>
                    {methods
                      .filter((m) => m !== 'cash')
                      .map((m) => (
                        <div
                          key={m}
                          className="flex items-center justify-between"
                        >
                          <HelpText>{paymentMethodLabel(t, m)}</HelpText>
                          <HelpText>
                            {formatMoney(
                              receiveState.closing.expected_by_method[m] ?? 0,
                              currency,
                              lang,
                            )}
                          </HelpText>
                        </div>
                      ))}
                  </div>
                ) : null}

                <Field
                  label={t('reports:closings.amountReceivedLabel')}
                  type="number-formatted"
                  value={amountStr}
                  onChange={(val) => {
                    setAmountStr(val)
                    setReceiveError('')
                  }}
                  autoFocus
                />

                {hasAmount ? (
                  <div className="flex items-center justify-between">
                    <BodyText>{t('reports:closings.difference')}</BodyText>
                    <ToneText tone={liveDiff === 0 ? 'ok' : 'bad'} numeric>
                      {liveDiff > 0 ? '+' : ''}
                      {formatMoney(liveDiff, currency, lang, true)}
                    </ToneText>
                  </div>
                ) : null}

                {needsReason ? (
                  <Field
                    label={t('reports:closings.reasonLabel')}
                    value={reason}
                    onChange={(val) => {
                      setReason(val)
                      setReceiveError('')
                    }}
                    maxLength={240}
                  />
                ) : null}

                <Field
                  label={t('reports:closings.remarkLabel')}
                  value={remark}
                  onChange={setRemark}
                  maxLength={300}
                />

                {receiveError ? (
                  <ToneText tone="bad" size="base">
                    {receiveError}
                  </ToneText>
                ) : null}
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="other"
                  onClick={() => setReceiveState(null)}
                >
                  {t('reports:closings.cancelReceive')}
                </Button>
                <Button
                  type="button"
                  variant="main"
                  disabled={submitting}
                  onClick={handleConfirmReceive}
                >
                  {t('reports:closings.confirmReceive')}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Slip printed after Receive cash */}
      <Dialog
        open={lastSlip !== null}
        onOpenChange={(open) => {
          if (!open) setLastSlip(null)
        }}
      >
        <DialogContent>
          {lastSlip ? (
            <>
              <DialogHeader>
                <DialogTitle>{t('reports:closings.slipTitle')}</DialogTitle>
                <DialogDescription>
                  {t('reports:closings.receivedByShort', {
                    name:
                      data.staffById.get(lastSlip.handover.received_by)
                        ?.full_name ?? '—',
                    when: formatDateTime(
                      lastSlip.handover.received_at,
                      lang,
                      timeZone,
                    ),
                    amount: formatMoney(
                      lastSlip.handover.amount_received,
                      currency,
                      lang,
                      true,
                    ),
                  })}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button
                  type="button"
                  variant="other"
                  onClick={() => setSlipPrintKey(Date.now())}
                >
                  {t('reports:closings.printSlip')}
                </Button>
                <Button
                  type="button"
                  variant="main"
                  onClick={() => setLastSlip(null)}
                >
                  {t('reports:closings.close')}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      <PrintPortal triggerKey={printKey} onAfterPrint={() => setPrintKey(null)}>
        {selected ? (
          <ReceiptPaper
            header={{
              hospitalName: clinic.name,
              address: clinic.address,
              phone: clinic.phone,
              footer: clinic.receipt_footer,
              isTestData: clinic.is_sample,
              isCopy: true,
            }}
            title={t('cashier:paper.closingTitle')}
            isClosingSummary
            dateLabel={formatDateTime(selected.closed_at, lang, timeZone)}
            cashierName={
              data.staffById.get(selected.cashier_id)?.full_name ?? ''
            }
            computerLabel={data.deviceById.get(selected.device_id)?.label ?? ''}
            currency={currency}
            closingRows={methods.map((m) => ({
              methodLabel: paymentMethodLabel(t, m),
              received: selected.expected_by_method[m] ?? 0,
              refunds: 0,
              expected: selected.expected_by_method[m] ?? 0,
            }))}
            correctionsRows={selectedCorrections.map(([method, amount]) => ({
              methodLabel: paymentMethodLabel(t, method),
              amount,
            }))}
            expectedCash={selected.expected_by_method.cash ?? 0}
            countedCash={selected.counted_cash}
            difference={selected.difference}
            note={selected.note}
            showHandoverLines={cashHandoverEnabled}
            receivedByName={
              selectedEffHandover
                ? (data.staffById.get(selectedEffHandover.received_by)
                    ?.full_name ?? '')
                : null
            }
            receivedAtLabel={
              selectedEffHandover
                ? formatDateTime(
                    selectedEffHandover.received_at,
                    lang,
                    timeZone,
                  )
                : null
            }
            receivedAmount={selectedEffHandover?.amount_received ?? null}
          />
        ) : null}
      </PrintPortal>

      <PrintPortal
        triggerKey={slipPrintKey}
        onAfterPrint={() => setSlipPrintKey(null)}
      >
        {lastSlip ? (
          <ReceiptPaper
            header={{
              hospitalName: clinic.name,
              address: clinic.address,
              phone: clinic.phone,
              footer: clinic.receipt_footer,
              isTestData: clinic.is_sample,
            }}
            title={t('reports:closings.slipTitle')}
            isClosingSummary
            dateLabel={formatDateTime(
              lastSlip.closing.closed_at,
              lang,
              timeZone,
            )}
            cashierName={
              data.staffById.get(lastSlip.closing.cashier_id)?.full_name ?? ''
            }
            currency={currency}
            countedCash={lastSlip.closing.counted_cash}
            expectedCash={lastSlip.closing.expected_by_method.cash ?? 0}
            difference={lastSlip.handover.difference}
            note={lastSlip.handover.reason}
            showHandoverLines
            receivedByName={
              data.staffById.get(lastSlip.handover.received_by)?.full_name ?? ''
            }
            receivedAtLabel={formatDateTime(
              lastSlip.handover.received_at,
              lang,
              timeZone,
            )}
            receivedAmount={lastSlip.handover.amount_received}
          />
        ) : null}
      </PrintPortal>

      <Dialog
        open={Boolean(pharmacyShiftId)}
        onOpenChange={(open) => {
          if (!open) {
            const next = new URLSearchParams(searchParams)
            next.delete('pharmacyShift')
            setSearchParams(next)
          }
        }}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {t('reports:toReceive.pharmacyShiftReportTitle', {
                name: pharmShiftDetail?.pharmacistName ?? '—',
              })}
            </DialogTitle>
            {pharmShiftDetail ? (
              <DialogDescription>
                {pharmShiftDetail.periodFrom
                  ? t('cashier:closeDay.periodLabel', {
                      from: formatDateTime(
                        pharmShiftDetail.periodFrom,
                        lang,
                        timeZone,
                      ),
                      to: formatDateTime(
                        pharmShiftDetail.closedAt,
                        lang,
                        timeZone,
                      ),
                    })
                  : formatDateTime(pharmShiftDetail.closedAt, lang, timeZone)}
                {pharmShiftDetail.computerLabel
                  ? ` · ${pharmShiftDetail.computerLabel}`
                  : ''}
              </DialogDescription>
            ) : null}
          </DialogHeader>
          {pharmShiftLoading ? (
            <LoadingRows rows={4} />
          ) : pharmShiftDetail ? (
            <div className="flex flex-col gap-4">
              {pharmShiftDetail.note ? (
                <BodyText>{pharmShiftDetail.note}</BodyText>
              ) : null}
              <SectionCard
                title={`${t('reports:toReceive.pharmacyShiftGiven')} (${pharmShiftDetail.totalGiven}) / ${t('reports:toReceive.pharmacyShiftReturned')} (${pharmShiftDetail.totalReturned})`}
              >
                {pharmShiftDetail.products.length === 0 ? (
                  <HelpText>
                    {t('reports:toReceive.pharmacyShiftNoDispenses')}
                  </HelpText>
                ) : (
                  <DataTable
                    compact
                    columns={[
                      {
                        key: 'name',
                        header: t('reports:toReceive.pharmacyShiftColProduct'),
                        render: (r) => r.productName,
                      },
                      {
                        key: 'given',
                        header: t('reports:toReceive.pharmacyShiftGiven'),
                        align: 'right',
                        render: (r) => {
                          const unit = r.unitName
                            ? t(
                                `reports:toReceive.units.${r.unitName.toLowerCase()}`,
                                {
                                  defaultValue: r.unitName,
                                },
                              )
                            : ''
                          return `${r.givenOut}${unit ? ` ${unit}` : ''}`
                        },
                      },
                      {
                        key: 'returned',
                        header: t('reports:toReceive.pharmacyShiftReturned'),
                        align: 'right',
                        render: (r) => {
                          const unit = r.unitName
                            ? t(
                                `reports:toReceive.units.${r.unitName.toLowerCase()}`,
                                {
                                  defaultValue: r.unitName,
                                },
                              )
                            : ''
                          return `${r.takenBack}${unit ? ` ${unit}` : ''}`
                        },
                      },
                    ]}
                    rows={pharmShiftDetail.products}
                  />
                )}
              </SectionCard>
              <SectionCard
                title={`${t('reports:toReceive.pharmacyShiftWaiting')} (${pharmShiftDetail.waiting.length})`}
              >
                {pharmShiftDetail.waiting.length === 0 ? (
                  <HelpText>
                    {t('reports:toReceive.pharmacyShiftNoWaiting')}
                  </HelpText>
                ) : (
                  <DataTable
                    compact
                    columns={[
                      {
                        key: 'patient',
                        header: t('reports:overview.colPatient'),
                        render: (r) => r.patientName,
                      },
                      {
                        key: 'visit',
                        header: t('reports:debts.detailVisit'),
                        render: (r) => r.visitNumber,
                      },
                      {
                        key: 'count',
                        header: t('reports:toReceive.pharmacyShiftWaiting'),
                        align: 'right',
                        render: (r) => String(r.drugsToGive),
                      },
                    ]}
                    rows={pharmShiftDetail.waiting}
                  />
                )}
              </SectionCard>
            </div>
          ) : (
            <HelpText>{t('reports:toReceive.nonePharmacyShifts')}</HelpText>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="main"
              onClick={() => {
                const next = new URLSearchParams(searchParams)
                next.delete('pharmacyShift')
                setSearchParams(next)
              }}
            >
              {t('reports:closings.close')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
