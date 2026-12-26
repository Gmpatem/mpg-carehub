import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext } from 'react-router'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { Field } from '@/components/shared/Field'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Money } from '@/components/shared/Money'
import { PrintPortal } from '@/components/shared/paper/PrintHost'
import { ReceiptPaper } from '@/components/shared/paper/ReceiptPaper'
import { SectionCard } from '@/components/shared/SectionCard'
import { ShiftReportCard } from '@/components/shared/ShiftReportCard'
import { ShiftSteps } from '@/components/shared/ShiftSteps'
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
import { hospitalPath } from '@/config/hospital'
import {
  formatDayHeadingLabel,
  useToReceiveData,
  type DayReportSummaryRow,
} from '@/db/reports'
import type {
  CashClosingRecord,
  CashHandoverRecord,
  ClinicRecord,
} from '@/db/types'
import { useReportsLayoutContext } from '@/features/reports/reportsContext'
import { formatDateTime, formatTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { paymentMethodLabel } from '@/lib/paymentMethod'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { comparePaymentsOrder } from '@/rules/cashier'
import { canReceiveCashWithFallback } from '@/rules/permissions'
import { receiveCashOp } from '@/sync/cashierOps'

export function ToReceiveSection({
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
  const navigate = useNavigate()
  const outletCtx = useOutletContext<{
    activeStaffId?: string
    activeStaffRoles?: string[]
    activeDeviceId?: string
  }>()
  const { setHeading, setExportSpec } = useReportsLayoutContext()

  const activeStaffId = outletCtx?.activeStaffId ?? ''
  const activeRoles = outletCtx?.activeStaffRoles ?? []
  const cashHandoverEnabled = clinic.cash_handover_enabled !== false
  const currency = clinic.currency
  const timeZone = clinic.time_zone
  const methods = useMemo(
    () => clinic.payment_methods ?? ['cash', 'mtn_momo', 'orange_money'],
    [clinic.payment_methods],
  )

  const { data, loading } = useToReceiveData(hospitalCode, clinic, todayDateKey)
  const activeStaffList = useMemo(
    () => (data ? Array.from(data.staffById.values()) : []),
    [data],
  )
  const canReceiveForClosing = (closingCashierId: string) =>
    canReceiveCashWithFallback(
      activeRoles,
      clinic.cash_handover_receiver ?? 'accountant',
      activeStaffList,
      closingCashierId,
    )
  const [selectedClosing, setSelectedClosing] =
    useState<CashClosingRecord | null>(null)
  const [receiveTarget, setReceiveTarget] = useState<CashClosingRecord | null>(
    null,
  )
  const [lastSlip, setLastSlip] = useState<{
    closing: CashClosingRecord
    handover: CashHandoverRecord
  } | null>(null)
  const [slipPrintKey, setSlipPrintKey] = useState<number | null>(null)
  const [amountStr, setAmountStr] = useState('')
  const [reason, setReason] = useState('')
  const [remark, setRemark] = useState('')
  const [error, setError] = useState('')
  const { submitting, runLocked } = useSubmitLock()

  useEffect(() => {
    setHeading(t('reports:toReceive.title'))
    setExportSpec(null)
  }, [setHeading, setExportSpec, t])

  const parsedAmount = amountStr.replace(/\D+/g, '')
  const hasAmount = parsedAmount.length > 0
  const numericAmount = hasAmount ? Number(parsedAmount) : 0
  const liveDiff = receiveTarget
    ? numericAmount - receiveTarget.counted_cash
    : 0
  const needsReason = Boolean(receiveTarget && hasAmount && liveDiff !== 0)

  const openReceive = (closing: CashClosingRecord) => {
    setAmountStr('')
    setReason('')
    setRemark('')
    setError('')
    setReceiveTarget(closing)
  }

  const handleConfirm = () => {
    if (!receiveTarget || submitting) return
    if (!hasAmount || !Number.isFinite(numericAmount) || numericAmount < 0) {
      setError(t('reports:closings.amountRequired'))
      return
    }
    if (needsReason && !reason.trim()) {
      setError(t('reports:closings.reasonRequired'))
      return
    }
    setError('')
    const target = receiveTarget
    void runLocked(async () => {
      const { handover } = await receiveCashOp({
        hospitalCode,
        clinicId: clinic.id,
        staffId: activeStaffId,
        deviceId: outletCtx?.activeDeviceId,
        closingId: target.id,
        countedCash: target.counted_cash,
        amountReceived: numericAmount,
        reason: reason.trim() || null,
        remark: remark.trim() || null,
      })
      setReceiveTarget(null)
      setSelectedClosing(null)
      setLastSlip({ closing: target, handover })
    })
  }

  const waitingColumns = useMemo<readonly DataTableColumn<CashClosingRecord>[]>(
    () => [
      {
        key: 'cashier',
        header: t('reports:closings.colCashier'),
        render: (row) => (
          <BodyText weight="semibold">
            {data?.staffById.get(row.cashier_id)?.full_name ?? ''}
          </BodyText>
        ),
      },
      {
        key: 'period',
        header: t('reports:closings.colFrom'),
        render: (row) => {
          const fromAt = data?.periodFromByClosing.get(row.id)
          return fromAt
            ? t('cashier:closeDay.periodLabel', {
                from: formatDateTime(fromAt, lang, timeZone),
                to: formatDateTime(row.closed_at, lang, timeZone),
              })
            : formatDateTime(row.closed_at, lang, timeZone)
        },
      },
      {
        key: 'counted',
        header: t('reports:closings.colCounted'),
        align: 'right',
        render: (row) => (
          <BodyText weight="bold" numeric>
            <Money
              amount={row.counted_cash}
              currency={currency}
              locale={lang}
            />
          </BodyText>
        ),
      },
      {
        key: 'action',
        header: '',
        align: 'right',
        render: (row) =>
          row.cashier_id === activeStaffId ? (
            <HelpText>{t('reports:closings.ownClosingNote')}</HelpText>
          ) : canReceiveForClosing(row.cashier_id) ? (
            <Button
              type="button"
              variant="main"
              size="sm"
              onClick={(e) => {
                e.stopPropagation()
                openReceive(row)
              }}
            >
              {t('reports:closings.receiveCash')}
            </Button>
          ) : null,
      },
    ],
    [
      activeStaffId,
      activeRoles,
      activeStaffList,
      clinic.cash_handover_receiver,
      currency,
      data,
      lang,
      t,
      timeZone,
    ],
  )

  const dayColumns = useMemo<readonly DataTableColumn<DayReportSummaryRow>[]>(
    () => [
      {
        key: 'day',
        header: t('reports:toReceive.colDay'),
        render: (row) => (
          <div className="flex flex-col gap-0.5">
            <BodyText weight="semibold">
              {formatDayHeadingLabel(row.dayKey, lang)}
            </BodyText>
            {row.incompleteDevices.map((d) => (
              <ToneText key={d.label} tone="warn">
                {t('reports:toReceive.incompleteDevice', {
                  device: d.label,
                  time: d.lastSeen
                    ? formatTime(d.lastSeen, lang, timeZone)
                    : '—',
                })}
              </ToneText>
            ))}
          </div>
        ),
      },
      ...methods.map((m): DataTableColumn<DayReportSummaryRow> => ({
        key: m,
        header: paymentMethodLabel(t, m),
        align: 'right',
        render: (row) => (
          <Money
            amount={row.receivedByMethod[m] ?? 0}
            currency={currency}
            locale={lang}
          />
        ),
      })),
      {
        key: 'total',
        header: t('reports:money.colTotal'),
        align: 'right',
        render: (row) => (
          <BodyText weight="bold" numeric>
            <Money
              amount={row.receivedTotal}
              currency={currency}
              locale={lang}
            />
          </BodyText>
        ),
      },
      {
        key: 'unclosed',
        header: t('reports:toReceive.colNotClosed'),
        align: 'right',
        render: (row) =>
          row.unclosedPeopleCount > 0 ? (
            <Status tone="warn" label={String(row.unclosedPeopleCount)} />
          ) : (
            <HelpText>0</HelpText>
          ),
      },
    ],
    [currency, lang, methods, t, timeZone],
  )

  if (loading || !data) {
    return <LoadingRows rows={6} />
  }

  const selectedPayments = selectedClosing
    ? [...(data.paymentsByClosing.get(selectedClosing.id) ?? [])].sort(
        comparePaymentsOrder,
      )
    : []

  return (
    <>
      <div className="flex flex-col gap-4">
        {cashHandoverEnabled ? (
          <SectionCard title={t('reports:toReceive.waitingHeading')}>
            {data.waitingClosings.length === 0 ? (
              <HelpText>{t('reports:toReceive.noneWaiting')}</HelpText>
            ) : (
              <DataTable
                columns={waitingColumns}
                rows={data.waitingClosings}
                onRowOpen={(row) => setSelectedClosing(row)}
              />
            )}
          </SectionCard>
        ) : null}

        <SectionCard title={t('reports:toReceive.dayReportsHeading')}>
          <div className="flex flex-col gap-2">
            <HelpText>{t('reports:toReceive.dayReportsHelp')}</HelpText>
            <DataTable
              columns={dayColumns}
              rows={data.dayReports}
              onRowOpen={(row) =>
                void navigate(
                  hospitalPath(
                    hospitalCode,
                    `reports/money?mode=day&date=${row.dayKey}`,
                  ),
                )
              }
            />
          </div>
        </SectionCard>

        <SectionCard title={t('reports:toReceive.pharmacyShiftsHeading')}>
          {data.pharmacyShifts.length === 0 ? (
            <HelpText>{t('reports:toReceive.nonePharmacyShifts')}</HelpText>
          ) : (
            <div className="flex flex-col gap-2">
              {data.pharmacyShifts.map((s) => (
                <div
                  key={s.id}
                  className="flex flex-wrap items-start justify-between gap-2 pb-2"
                >
                  <div className="flex flex-col gap-0.5">
                    <BodyText weight="semibold">
                      {data.staffById.get(s.pharmacist_id)?.full_name ?? '—'}
                    </BodyText>
                    <HelpText>
                      {s.period_from
                        ? t('cashier:closeDay.periodLabel', {
                            from: formatDateTime(s.period_from, lang, timeZone),
                            to: formatDateTime(s.closed_at, lang, timeZone),
                          })
                        : formatDateTime(s.closed_at, lang, timeZone)}
                    </HelpText>
                    {s.note ? <BodyText>{s.note}</BodyText> : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <HelpText>
                      {data.deviceById.get(s.device_id)?.label ?? ''}
                    </HelpText>
                    <Button
                      type="button"
                      variant="other"
                      size="sm"
                      onClick={() =>
                        void navigate(
                          hospitalPath(
                            hospitalCode,
                            `reports/closings?pharmacyShift=${s.id}`,
                          ),
                        )
                      }
                    >
                      {t('reports:toReceive.openPharmacyShift')}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      </div>

      <Dialog
        open={selectedClosing !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedClosing(null)
        }}
      >
        <DialogContent className="max-w-2xl">
          {selectedClosing ? (
            <>
              <DialogHeader>
                <DialogTitle>
                  {t('reports:closings.detailTitle', {
                    name:
                      data.staffById.get(selectedClosing.cashier_id)
                        ?.full_name ?? '',
                  })}
                </DialogTitle>
              </DialogHeader>
              <ShiftSteps
                steps={[
                  { label: t('cashier:closeDay.stepClosed'), state: 'done' },
                  {
                    label: t('cashier:closeDay.stepBringCash'),
                    state: 'current',
                  },
                  {
                    label: t('cashier:closeDay.stepReceived'),
                    state: 'waiting',
                  },
                ]}
              />
              <ShiftReportCard
                cashierName={
                  data.staffById.get(selectedClosing.cashier_id)?.full_name ??
                  ''
                }
                computerLabel={
                  data.deviceById.get(selectedClosing.device_id)?.label ?? ''
                }
                periodLabel={(() => {
                  const fromAt =
                    selectedPayments[0]?.created_at ??
                    data.periodFromByClosing.get(selectedClosing.id)
                  return fromAt
                    ? t('cashier:closeDay.periodLabel', {
                        from: formatDateTime(fromAt, lang, timeZone),
                        to: formatDateTime(
                          selectedClosing.closed_at,
                          lang,
                          timeZone,
                        ),
                      })
                    : formatDateTime(selectedClosing.closed_at, lang, timeZone)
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
                    expected: selectedClosing.expected_by_method[m] ?? 0,
                  }
                })}
                corrections={Object.entries(
                  selectedClosing.corrections_by_method ?? {},
                ).map(([m, amount]) => ({
                  id: m,
                  methodLabel: paymentMethodLabel(t, m),
                  amount,
                }))}
                expectedCash={selectedClosing.expected_by_method.cash ?? 0}
                countedCash={selectedClosing.counted_cash}
                difference={selectedClosing.difference}
                note={selectedClosing.note}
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
              <DialogFooter>
                {canReceiveForClosing(selectedClosing.cashier_id) &&
                selectedClosing.cashier_id !== activeStaffId ? (
                  <Button
                    type="button"
                    variant="main"
                    onClick={() => openReceive(selectedClosing)}
                  >
                    {t('reports:closings.receiveCash')}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="other"
                  onClick={() => setSelectedClosing(null)}
                >
                  {t('reports:closings.close')}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog
        open={receiveTarget !== null}
        onOpenChange={(open) => {
          if (!open) setReceiveTarget(null)
        }}
      >
        <DialogContent>
          {receiveTarget ? (
            <>
              <DialogHeader>
                <DialogTitle>
                  {t('reports:closings.receiveTitle', {
                    name:
                      data.staffById.get(receiveTarget.cashier_id)?.full_name ??
                      '',
                  })}
                </DialogTitle>
                <DialogDescription>
                  {formatDateTime(receiveTarget.closed_at, lang, timeZone)}
                </DialogDescription>
              </DialogHeader>
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <BodyText>{t('reports:closings.cashCounted')}</BodyText>
                  <Money
                    amount={receiveTarget.counted_cash}
                    currency={currency}
                    locale={lang}
                  />
                </div>
                <Field
                  label={t('reports:closings.amountReceivedLabel')}
                  type="number-formatted"
                  value={amountStr}
                  onChange={(val) => {
                    setAmountStr(val)
                    setError('')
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
                      setError('')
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
                {error ? (
                  <ToneText tone="bad" size="base">
                    {error}
                  </ToneText>
                ) : null}
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="other"
                  onClick={() => setReceiveTarget(null)}
                >
                  {t('reports:closings.cancelReceive')}
                </Button>
                <Button
                  type="button"
                  variant="main"
                  disabled={submitting}
                  onClick={handleConfirm}
                >
                  {t('reports:closings.confirmReceive')}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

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
              <ShiftSteps
                steps={[
                  { label: t('cashier:closeDay.stepClosed'), state: 'done' },
                  { label: t('cashier:closeDay.stepBringCash'), state: 'done' },
                  { label: t('cashier:closeDay.stepReceived'), state: 'done' },
                ]}
              />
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
    </>
  )
}
