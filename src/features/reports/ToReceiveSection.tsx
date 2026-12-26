import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext } from 'react-router'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Money } from '@/components/shared/Money'
import { SectionCard } from '@/components/shared/SectionCard'
import { ShiftReportCard } from '@/components/shared/ShiftReportCard'
import { ShiftSteps } from '@/components/shared/ShiftSteps'
import { Status } from '@/components/shared/Status'
import { BodyText, HelpText, ToneText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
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
import { CashReceivedPopup } from '@/features/reports/CashReceivedPopup'
import { ReceiveCashPopup } from '@/features/reports/ReceiveCashPopup'
import { useReportsLayoutContext } from '@/features/reports/reportsContext'
import { formatDateTime, formatTime } from '@/lib/format'
import { paymentMethodLabel } from '@/lib/paymentMethod'
import { comparePaymentsOrder } from '@/rules/cashier'
import { canReceiveCashWithFallback } from '@/rules/permissions'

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

  useEffect(() => {
    setHeading(t('reports:toReceive.title'))
    setExportSpec(null)
  }, [setHeading, setExportSpec, t])

  const cashierNameOf = (closing: CashClosingRecord) =>
    data?.staffById.get(closing.cashier_id)?.full_name ?? ''
  const computerLabelOf = (closing: CashClosingRecord) =>
    data?.deviceById.get(closing.device_id)?.label ?? ''

  const openReceive = (closing: CashClosingRecord) => {
    // One pop-up at a time: the report closes when the counting starts.
    setSelectedClosing(null)
    setReceiveTarget(closing)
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

      {receiveTarget ? (
        <ReceiveCashPopup
          hospitalCode={hospitalCode}
          clinicId={clinic.id}
          currency={currency}
          timeZone={timeZone}
          staffId={activeStaffId}
          deviceId={outletCtx?.activeDeviceId}
          closing={receiveTarget}
          cashierName={cashierNameOf(receiveTarget)}
          computerLabel={computerLabelOf(receiveTarget)}
          onClose={() => setReceiveTarget(null)}
          onReceived={(handover) => {
            setReceiveTarget(null)
            setSelectedClosing(null)
            setLastSlip({ closing: receiveTarget, handover })
          }}
        />
      ) : null}

      {lastSlip ? (
        <CashReceivedPopup
          clinic={clinic}
          closing={lastSlip.closing}
          handover={lastSlip.handover}
          cashierName={cashierNameOf(lastSlip.closing)}
          computerLabel={computerLabelOf(lastSlip.closing)}
          receiverName={
            data.staffById.get(lastSlip.handover.received_by)?.full_name ?? ''
          }
          onClose={() => setLastSlip(null)}
        />
      ) : null}
    </>
  )
}
