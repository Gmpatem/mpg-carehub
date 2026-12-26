import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext, useParams } from 'react-router'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { Field } from '@/components/shared/Field'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Money } from '@/components/shared/Money'
import { Notice } from '@/components/shared/Notice'
import { PharmacyShiftPaper } from '@/components/shared/paper/PharmacyShiftPaper'
import { PrintPortal } from '@/components/shared/paper/PrintHost'
import { ReceiptPaper } from '@/components/shared/paper/ReceiptPaper'
import { SectionCard } from '@/components/shared/SectionCard'
import { ShiftSteps } from '@/components/shared/ShiftSteps'
import { SidePanel, type SidePanelFact } from '@/components/shared/SidePanel'
import { HelpText } from '@/components/shared/Text'
import { WorkPage } from '@/components/shared/WorkPage'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import {
  useCashClosingData,
  useCashierRecentClosings,
  useUnfinishedBillDrafts,
  useWaitingPaymentRequestsCount,
} from '@/db/cashier'
import { getHospitalDb } from '@/db/database'
import { useHospitalRecord } from '@/db/hospital'
import { usePharmacyShiftData, type PharmacyShiftProductRow } from '@/db/stock'
import type {
  CashClosingRecord,
  ComputerConfig,
  PharmacyShiftRecord,
} from '@/db/types'
import { paymentMethodLabel } from '@/features/cashier/cashierFormat'
import { useI18nNamespaces } from '@/i18n'
import { formatDateTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { useSubmitLock } from '@/lib/useSubmitLock'
import type { MethodTotalsRow } from '@/rules/cashier'
import { isNoCashClosing } from '@/rules/reports'
import { closeCashDayOp } from '@/sync/cashierOps'
import { useSyncSnapshot } from '@/sync/receiver'
import { closePharmacyShiftOp } from '@/sync/stockApply'

interface CloseDayOutletContext {
  activeStaffId?: string
  activeStaffName?: string
  activeStaffUsername?: string
  activeStaffRoles?: readonly string[]
  activeDeviceId?: string
}

export function CloseDayPage() {
  const i18nReady = useI18nNamespaces(['cashier', 'pharmacy'])
  if (!i18nReady) {
    return <LoadingRows rows={5} />
  }
  return <CloseDayPageContent />
}

function CloseDayPageContent() {
  const { code = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['cashier', 'pharmacy', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const outletCtx = useOutletContext<CloseDayOutletContext | undefined>()

  const clinic = useHospitalRecord(normalizedCode)
  const clinicId = clinic?.id ?? ''
  const currency = clinic?.currency ?? 'XAF'
  const timeZone = clinic?.time_zone ?? null
  const clinicMethods = useMemo(
    () => clinic?.payment_methods ?? ['cash', 'mtn_momo', 'orange_money'],
    [clinic?.payment_methods],
  )

  const [fallback, setFallback] = useState<{
    staffId: string
    staffName: string
    staffUsername: string
    deviceId: string
    deviceLabel: string
  } | null>(null)

  useEffect(() => {
    if (!normalizedCode) return
    let cancelled = false
    const db = getHospitalDb(normalizedCode)
    void Promise.all([
      outletCtx?.activeStaffId
        ? Promise.resolve(null)
        : db.local_staff_auth.toCollection().first(),
      db.device_settings.get('computer'),
    ]).then(([staff, compEntry]) => {
      if (cancelled) return
      const comp = compEntry?.value as ComputerConfig | undefined
      setFallback({
        staffId: outletCtx?.activeStaffId || staff?.staff_id || '',
        staffName: outletCtx?.activeStaffName || staff?.full_name || '',
        staffUsername: outletCtx?.activeStaffUsername || staff?.username || '',
        deviceId: outletCtx?.activeDeviceId || comp?.device_id || '',
        deviceLabel: comp?.label || '',
      })
    })
    return () => {
      cancelled = true
    }
  }, [
    normalizedCode,
    outletCtx?.activeStaffId,
    outletCtx?.activeStaffName,
    outletCtx?.activeStaffUsername,
    outletCtx?.activeDeviceId,
  ])

  const staffId = outletCtx?.activeStaffId || fallback?.staffId || ''
  const staffName = outletCtx?.activeStaffName || fallback?.staffName || ''
  const staffRoles = outletCtx?.activeStaffRoles ?? []
  const isCashier = staffRoles.includes('cashier') || staffRoles.length === 0
  const isPharmacist = staffRoles.includes('pharmacist')
  const isPharmacistOnly = isPharmacist && !isCashier
  const deviceId = outletCtx?.activeDeviceId || fallback?.deviceId || ''
  const deviceLabel = fallback?.deviceLabel || ''

  const { data: closingData, loading } = useCashClosingData(
    normalizedCode,
    isCashier ? clinicId : '',
    staffId,
    deviceId,
    clinicMethods,
  )
  const { data: pharmShiftData, loading: pharmLoading } = usePharmacyShiftData(
    normalizedCode,
    isPharmacist ? clinicId : '',
    staffId,
    deviceId,
  )
  const [pharmNote, setPharmNote] = useState('')
  const [savedPharmShift, setSavedPharmShift] = useState<{
    record: PharmacyShiftRecord
    rows: PharmacyShiftProductRow[]
  } | null>(null)
  const [pharmPrintKey, setPharmPrintKey] = useState<number | null>(null)
  const recentClosings = useCashierRecentClosings(
    normalizedCode,
    clinic ?? undefined,
    staffId,
  )
  const cashHandoverEnabled = clinic?.cash_handover_enabled !== false
  const unfinishedDrafts = useUnfinishedBillDrafts(normalizedCode, staffId)
  const syncSnap = useSyncSnapshot(normalizedCode)
  const waitingRequestsCount = useWaitingPaymentRequestsCount(
    normalizedCode,
    clinicId,
    staffId,
  )

  const [countedStr, setCountedStr] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | undefined>(undefined)
  const [savedClosing, setSavedClosing] = useState<{
    record: CashClosingRecord
    rows: MethodTotalsRow[]
    periodFrom: string | null
  } | null>(null)
  const [printKey, setPrintKey] = useState<number | null>(null)
  const { submitting, runLocked } = useSubmitLock()

  const expectedCash = closingData?.preview.expectedCash ?? 0
  const cleanCounted = countedStr.replace(/[^\d]/g, '')
  const hasCounted = cleanCounted.length > 0
  const parsedCounted = hasCounted ? Number(cleanCounted) : 0
  const difference = parsedCounted - expectedCash
  const openCount = closingData?.openCount ?? 0

  const expectedColumns = useMemo<
    readonly DataTableColumn<MethodTotalsRow & { id: string }>[]
  >(
    () => [
      {
        key: 'method',
        header: t('cashier:columns.method'),
        render: (row) => paymentMethodLabel(t, row.method),
      },
      {
        key: 'paymentCount',
        header: t('cashier:closeDay.paymentsCount'),
        align: 'right',
        render: (row) => row.paymentCount ?? 0,
      },
      {
        key: 'received',
        header: t('cashier:columns.received'),
        align: 'right',
        render: (row) => (
          <Money amount={row.received} currency={currency} locale={lang} />
        ),
      },
      {
        key: 'refundCount',
        header: t('cashier:closeDay.refundsCount'),
        align: 'right',
        render: (row) => row.refundCount ?? 0,
      },
      {
        key: 'refunds',
        header: t('cashier:columns.refunds'),
        align: 'right',
        render: (row) => (
          <Money amount={row.refunds} currency={currency} locale={lang} />
        ),
      },
      {
        key: 'expected',
        header: t('cashier:columns.expected'),
        align: 'right',
        render: (row) => (
          <Money amount={row.expected} currency={currency} locale={lang} />
        ),
      },
    ],
    [t, currency, lang],
  )

  const handleConfirm = (event?: React.FormEvent) => {
    event?.preventDefault()
    if (!clinicId) return
    const doCash = isCashier && Boolean(closingData) && openCount > 0
    const doPharm = isPharmacist && Boolean(pharmShiftData?.hasActivity)
    if (!doCash && !doPharm) return
    if (
      doCash &&
      (!hasCounted || !Number.isFinite(parsedCounted) || parsedCounted < 0)
    ) {
      setError(t('cashier:closeDay.errorCounted'))
      return
    }
    const snapshotRows = doCash
      ? closingData!.preview.expectedRows.map((r) => ({ ...r }))
      : []
    const snapshotPharmRows = doPharm
      ? pharmShiftData!.rows.map((r) => ({ ...r }))
      : []
    setError(undefined)
    void runLocked(async () => {
      if (doCash) {
        const res = await closeCashDayOp({
          hospitalCode: normalizedCode,
          clinicId,
          staffId,
          deviceId,
          countedCash: parsedCounted,
          note: note.trim() || null,
          paymentIds: closingData!.preview.paymentIdsToClose,
        })
        setSavedClosing({
          record: res.closing,
          rows: snapshotRows,
          periodFrom: closingData!.preview.periodStart,
        })
        setCountedStr('')
        setNote('')
        setPrintKey(Date.now())
      }
      if (doPharm) {
        const pRes = await closePharmacyShiftOp({
          hospitalCode: normalizedCode,
          clinicId,
          staffId,
          deviceId,
          periodFrom: pharmShiftData?.periodFrom ?? null,
          note: pharmNote.trim() || null,
        })
        setSavedPharmShift({ record: pRes.shift, rows: snapshotPharmRows })
        setPharmNote('')
      }
    })
  }

  const pharmColumns = useMemo<
    readonly DataTableColumn<PharmacyShiftProductRow>[]
  >(
    () => [
      {
        key: 'name',
        header: t('pharmacy:shift.colProduct'),
        render: (r) => r.name,
      },
      {
        key: 'given',
        header: t('pharmacy:shift.colGiven'),
        align: 'right',
        render: (r) => `${r.givenOut} ${r.unitName}`,
      },
      {
        key: 'returned',
        header: t('pharmacy:shift.colReturned'),
        align: 'right',
        render: (r) => `${r.takenBack} ${r.unitName}`,
      },
      {
        key: 'removed',
        header: t('pharmacy:shift.colRemoved'),
        align: 'right',
        render: (r) => `${r.removed} ${r.unitName}`,
      },
      {
        key: 'reason',
        header: t('pharmacy:shift.colReason'),
        render: (r) => r.reasons.join(', ') || '—',
      },
    ],
    [t],
  )

  if ((isCashier && loading) || (isPharmacist && pharmLoading) || !clinic) {
    return <LoadingRows rows={5} />
  }

  const notices: React.ReactNode[] = []
  if (isCashier && waitingRequestsCount > 0) {
    notices.push(
      <Notice
        key="waiting-mobile-money"
        tone="info"
        title={t('cashier:bill.mobileMoney.stillWaitingCloseDay', {
          count: waitingRequestsCount,
        })}
      />,
    )
  }
  if (unfinishedDrafts.length > 0) {
    notices.push(
      <Notice
        key="drafts"
        tone="warn"
        title={t('cashier:closeDay.unfinishedSaleNotice', {
          count: unfinishedDrafts.length,
        })}
      />,
    )
  }
  if ((closingData?.otherDeviceLabels.length ?? 0) > 0) {
    notices.push(
      <Notice
        key="other-devices"
        tone="info"
        title={t('cashier:closeDay.otherComputerNotice', {
          devices: closingData!.otherDeviceLabels.join(', '),
        })}
      />,
    )
  }

  const pharmHasActivity = Boolean(isPharmacist && pharmShiftData?.hasActivity)
  const canConfirmClose = (isCashier && openCount > 0) || pharmHasActivity

  const facts: SidePanelFact[] = isCashier
    ? [
        {
          label: t('cashier:closeDay.expectedCashLabel'),
          value: (
            <Money
              amount={expectedCash}
              currency={currency}
              locale={lang}
              showCurrency
            />
          ),
        },
      ]
    : []

  const correctionEntries = Object.entries(
    closingData?.preview.correctionsByMethod ?? {},
  )

  return (
    <>
      <WorkPage
        title={
          isPharmacistOnly
            ? t('pharmacy:shift.title')
            : t('cashier:closeDay.title')
        }
        subtitle={
          isPharmacistOnly
            ? pharmShiftData?.periodFrom
              ? t('cashier:closeDay.periodLabel', {
                  from: formatDateTime(
                    pharmShiftData.periodFrom,
                    lang,
                    timeZone,
                  ),
                  to: formatDateTime(new Date().toISOString(), lang, timeZone),
                })
              : undefined
            : closingData?.preview.periodStart
              ? t('cashier:closeDay.periodLabel', {
                  from: formatDateTime(
                    closingData.preview.periodStart,
                    lang,
                    timeZone,
                  ),
                  to: formatDateTime(new Date().toISOString(), lang, timeZone),
                })
              : closingData?.lastClosing
                ? t('cashier:closeDay.lastClosedLabel', {
                    when: formatDateTime(
                      closingData.lastClosing.closed_at,
                      lang,
                      timeZone,
                    ),
                  })
                : t('cashier:closeDay.noPreviousClosing')
        }
        notice={
          notices.length > 0 ? (
            <div className="flex flex-col gap-2">{notices}</div>
          ) : undefined
        }
        panel={
          <SidePanel
            title={
              isPharmacistOnly
                ? t('pharmacy:shift.title')
                : t('cashier:closeDay.title')
            }
            facts={facts}
            amountLabel={
              isCashier && hasCounted
                ? t('cashier:closeDay.differenceLabel')
                : undefined
            }
            amountValue={
              isCashier && hasCounted ? (
                <Money
                  amount={difference}
                  currency={currency}
                  locale={lang}
                  showCurrency
                  size="balance"
                />
              ) : undefined
            }
            warnings={error ? <Notice tone="bad" title={error} /> : undefined}
            actions={
              <Button
                type="button"
                variant="main"
                size="lg"
                disabled={!canConfirmClose}
                loading={submitting}
                onClick={() => handleConfirm()}
              >
                {isPharmacistOnly
                  ? t('pharmacy:shift.confirm')
                  : t('cashier:closeDay.confirm')}
              </Button>
            }
          >
            <form onSubmit={handleConfirm} className="flex flex-col gap-3">
              {isCashier ? (
                <>
                  <Field
                    label={t('cashier:closeDay.cashCountedLabel')}
                    help={t('cashier:closeDay.cashCountedHelp')}
                    type="number-formatted"
                    autoFocus
                    disabled={openCount === 0}
                    value={countedStr}
                    onChange={(val) => {
                      setCountedStr(val)
                      if (error) setError(undefined)
                    }}
                  />
                  {hasCounted ? (
                    <HelpText>
                      {difference === 0
                        ? t('cashier:closeDay.differenceExact')
                        : difference > 0
                          ? t('cashier:closeDay.differenceOver')
                          : t('cashier:closeDay.differenceShort')}
                    </HelpText>
                  ) : null}
                  <Field
                    label={t('cashier:closeDay.noteLabel')}
                    placeholder={t('cashier:closeDay.notePlaceholder')}
                    maxLength={500}
                    disabled={openCount === 0}
                    value={note}
                    onChange={setNote}
                  />
                </>
              ) : null}
              {isPharmacist ? (
                <Field
                  label={t('pharmacy:shift.noteLabel')}
                  maxLength={500}
                  disabled={!pharmHasActivity}
                  value={pharmNote}
                  onChange={setPharmNote}
                />
              ) : null}
            </form>
          </SidePanel>
        }
      >
        {isPharmacistOnly ? (
          pharmHasActivity && pharmShiftData ? (
            <SectionCard title={t('pharmacy:shift.heading')}>
              <DataTable
                compact
                columns={pharmColumns}
                rows={pharmShiftData.rows}
              />
            </SectionCard>
          ) : (
            <EmptyState
              title={t('pharmacy:shift.nothingToClose')}
              body={t('pharmacy:shift.nothingToCloseBody')}
              action={
                <Button
                  type="button"
                  variant="other"
                  onClick={() =>
                    navigate(hospitalPath(normalizedCode, 'pharmacy'))
                  }
                >
                  {t('pharmacy:dispense.backToList')}
                </Button>
              }
            />
          )
        ) : (
          <div className="flex flex-col gap-4">
            {openCount === 0 && !pharmHasActivity ? (
              <EmptyState
                title={t('cashier:closeDay.nothingToCloseTitle')}
                body={t('cashier:closeDay.nothingToCloseBody')}
                action={
                  <Button
                    type="button"
                    variant="other"
                    onClick={() =>
                      navigate(hospitalPath(normalizedCode, 'cashier'))
                    }
                  >
                    {t('cashier:closeDay.backToCashier')}
                  </Button>
                }
              />
            ) : (
              <>
                <SectionCard title={t('cashier:closeDay.expectedHeading')}>
                  <DataTable
                    columns={expectedColumns}
                    rows={(closingData?.preview.expectedRows ?? []).map(
                      (r) => ({
                        ...r,
                        id: r.method,
                      }),
                    )}
                  />
                </SectionCard>

                {correctionEntries.length > 0 ? (
                  <SectionCard title={t('cashier:closeDay.correctionsHeading')}>
                    <div className="flex flex-col gap-2">
                      <HelpText>
                        {t('cashier:closeDay.correctionsHelp')}
                      </HelpText>
                      {correctionEntries.map(([method, amount]) => (
                        <div
                          key={method}
                          className="flex items-center justify-between"
                        >
                          <span>{paymentMethodLabel(t, method)}</span>
                          <Money
                            amount={amount}
                            currency={currency}
                            locale={lang}
                            showCurrency
                            size="total"
                          />
                        </div>
                      ))}
                    </div>
                  </SectionCard>
                ) : null}
              </>
            )}

            {recentClosings.some(
              (r) => cashHandoverEnabled || r.effectiveHandover !== null,
            ) ? (
              <SectionCard title={t('cashier:closeDay.lastClosingsHeading')}>
                <div className="flex flex-col gap-2">
                  {recentClosings.map((row) => {
                    const eff = row.effectiveHandover
                    const showRow = cashHandoverEnabled || eff !== null
                    if (!showRow) return null
                    return (
                      <div
                        key={row.id}
                        className="flex flex-wrap items-center justify-between gap-2"
                      >
                        <HelpText>
                          {formatDateTime(
                            row.closing.closed_at,
                            lang,
                            timeZone,
                          )}{' '}
                          ·{' '}
                          {formatMoney(
                            row.closing.counted_cash,
                            currency,
                            lang,
                            true,
                          )}
                        </HelpText>
                        <div className="flex flex-col items-end">
                          {eff ? (
                            <>
                              <HelpText>
                                {t('cashier:closeDay.receivedByLine', {
                                  name: row.receivedByName ?? '—',
                                  when: formatDateTime(
                                    eff.received_at,
                                    lang,
                                    timeZone,
                                  ),
                                  amount: formatMoney(
                                    eff.amount_received,
                                    currency,
                                    lang,
                                    true,
                                  ),
                                })}
                              </HelpText>
                              {eff.difference !== 0 ? (
                                <HelpText>
                                  {t('cashier:closeDay.receivedDiffLine', {
                                    diff: `${eff.difference > 0 ? '+' : ''}${formatMoney(eff.difference, currency, lang, true)}`,
                                    reason: eff.reason ?? '—',
                                  })}
                                </HelpText>
                              ) : null}
                              {eff.remark ? (
                                <HelpText>{eff.remark}</HelpText>
                              ) : null}
                            </>
                          ) : isNoCashClosing(row.closing) ? (
                            <HelpText>
                              {t('cashier:closeDay.noCashToBring')}
                            </HelpText>
                          ) : row.waitingHandover ? (
                            <HelpText>
                              {t('cashier:closeDay.waitingHandover')}
                            </HelpText>
                          ) : (
                            <HelpText>—</HelpText>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </SectionCard>
            ) : null}

            {isPharmacist &&
            pharmShiftData &&
            (openCount > 0 || pharmHasActivity) ? (
              <SectionCard title={t('pharmacy:shift.heading')}>
                {pharmHasActivity ? (
                  <DataTable
                    compact
                    columns={pharmColumns}
                    rows={pharmShiftData.rows}
                  />
                ) : (
                  <HelpText>{t('pharmacy:shift.nothingToClose')}</HelpText>
                )}
              </SectionCard>
            ) : null}
          </div>
        )}
      </WorkPage>

      <Dialog
        open={savedPharmShift !== null && savedClosing === null}
        onOpenChange={(open) => {
          if (!open) setSavedPharmShift(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('pharmacy:shift.doneTitle')}</DialogTitle>
            <DialogDescription>
              {t('pharmacy:shift.doneBody')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="other"
              onClick={() => setPharmPrintKey(Date.now())}
            >
              {t('pharmacy:shift.printSummary')}
            </Button>
            <Button
              type="button"
              variant="main"
              onClick={() => {
                setSavedPharmShift(null)
                navigate(hospitalPath(normalizedCode, 'pharmacy'))
              }}
            >
              {t('pharmacy:dispense.backToList')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={savedClosing !== null}
        onOpenChange={(open) => {
          if (!open) setSavedClosing(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('cashier:closeDay.doneTitle')}</DialogTitle>
            <DialogDescription>
              {!syncSnap.online
                ? t('cashier:closeDay.doneBodyOffline')
                : cashHandoverEnabled
                  ? t('cashier:closeDay.doneBodyHandover', {
                      receiver:
                        clinic.cash_handover_receiver === 'accountant'
                          ? t('cashier:closeDay.receiverAccountant')
                          : clinic.cash_handover_receiver === 'treasurer'
                            ? t('cashier:closeDay.receiverTreasurer')
                            : t('cashier:closeDay.receiverBoth'),
                    })
                  : t('cashier:closeDay.doneBody')}
            </DialogDescription>
          </DialogHeader>
          {cashHandoverEnabled ? (
            <ShiftSteps
              steps={[
                { label: t('cashier:closeDay.stepClosed'), state: 'done' },
                {
                  label: t('cashier:closeDay.stepBringCash'),
                  state: 'current',
                },
                { label: t('cashier:closeDay.stepReceived'), state: 'waiting' },
              ]}
            />
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="other"
              onClick={() => setPrintKey(Date.now())}
            >
              {t('cashier:closeDay.printAgain')}
            </Button>
            <Button
              type="button"
              variant="main"
              onClick={() => {
                setSavedClosing(null)
                navigate(hospitalPath(normalizedCode, 'cashier'))
              }}
            >
              {t('cashier:closeDay.backToCashier')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <PrintPortal
        triggerKey={pharmPrintKey}
        onAfterPrint={() => setPharmPrintKey(null)}
      >
        {savedPharmShift ? (
          <PharmacyShiftPaper
            hospitalName={clinic.name}
            isTestData={clinic.is_sample}
            testLabel={t('cashier:paper.testData')}
            title={t('pharmacy:shift.paperTitle')}
            pharmacistName={staffName}
            computerLabel={deviceLabel || undefined}
            periodLabel={
              savedPharmShift.record.period_from
                ? t('cashier:closeDay.periodLabel', {
                    from: formatDateTime(
                      savedPharmShift.record.period_from,
                      lang,
                      timeZone,
                    ),
                    to: formatDateTime(
                      savedPharmShift.record.closed_at,
                      lang,
                      timeZone,
                    ),
                  })
                : formatDateTime(
                    savedPharmShift.record.closed_at,
                    lang,
                    timeZone,
                  )
            }
            labels={{
              product: t('pharmacy:shift.colProduct'),
              given: t('pharmacy:shift.colGiven'),
              returned: t('pharmacy:shift.colReturned'),
              removed: t('pharmacy:shift.colRemoved'),
              reason: t('pharmacy:shift.colReason'),
              note: t('pharmacy:shift.noteLabel'),
            }}
            rows={savedPharmShift.rows}
            note={savedPharmShift.record.note}
          />
        ) : null}
      </PrintPortal>

      <PrintPortal triggerKey={printKey} onAfterPrint={() => setPrintKey(null)}>
        {savedClosing ? (
          <ReceiptPaper
            header={{
              hospitalName: clinic.name,
              address: clinic.address,
              phone: clinic.phone,
              footer: clinic.receipt_footer,
              isTestData: clinic.is_sample,
            }}
            title={t('cashier:paper.closingTitle')}
            isClosingSummary
            dateLabel={formatDateTime(
              savedClosing.record.closed_at,
              lang,
              timeZone,
            )}
            cashierName={staffName}
            computerLabel={deviceLabel}
            periodLabel={
              savedClosing.periodFrom
                ? t('cashier:closeDay.periodLabel', {
                    from: formatDateTime(
                      savedClosing.periodFrom,
                      lang,
                      timeZone,
                    ),
                    to: formatDateTime(
                      savedClosing.record.closed_at,
                      lang,
                      timeZone,
                    ),
                  })
                : undefined
            }
            currency={currency}
            closingRows={savedClosing.rows.map((row) => ({
              methodLabel: paymentMethodLabel(t, row.method),
              received: row.received,
              refunds: row.refunds,
              expected: row.expected,
              paymentCount: row.paymentCount,
              refundCount: row.refundCount,
            }))}
            correctionsRows={Object.entries(
              savedClosing.record.corrections_by_method ?? {},
            ).map(([method, amount]) => ({
              methodLabel: paymentMethodLabel(t, method),
              amount,
            }))}
            expectedCash={savedClosing.record.expected_by_method.cash ?? 0}
            countedCash={savedClosing.record.counted_cash}
            difference={savedClosing.record.difference}
            note={savedClosing.record.note}
            showHandoverLines={cashHandoverEnabled}
          />
        ) : null}
      </PrintPortal>
    </>
  )
}
