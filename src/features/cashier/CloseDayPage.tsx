import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext, useParams } from 'react-router'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { PharmacyShiftPaper } from '@/components/shared/paper/PharmacyShiftPaper'
import { PrintPortal } from '@/components/shared/paper/PrintHost'
import { ReceiptPaper } from '@/components/shared/paper/ReceiptPaper'
import { Popup } from '@/components/shared/Popup'
import { Status } from '@/components/shared/Status'
import { Steps } from '@/components/shared/Steps'
import { ToneArea } from '@/components/shared/ToneArea'
import { Workspace, WorkspacePanel } from '@/components/shared/Workspace'
import {
  PanelTitle,
  SharedIcon,
  SubHeading,
  WsEmptyBox,
  WsFieldLabel,
  WsMoneyInput,
  WsTable,
  WsTableCell,
  WsTableRow,
  WsText,
  WsTextInput,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { useUnfinishedBillDrafts } from '@/db/billDrafts'
import {
  useCashClosingData,
  useCashierRecentClosings,
  useWaitingPaymentRequestsCount,
  type CashierRecentClosingRow,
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
import { PharmacyCloseShiftCard } from '@/features/cashier/PharmacyCloseShiftCard'
import { ShiftRecordPopup } from '@/features/cashier/ShiftRecordPopup'
import { useI18nNamespaces } from '@/i18n'
import { useAppHeader } from '@/lib/appHeaderContext'
import { formatDate, formatDateTime, formatTime } from '@/lib/format'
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
  const lang: 'en' | 'fr' = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const { setHeader } = useAppHeader()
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

  useEffect(() => {
    setHeader({
      title: isPharmacistOnly
        ? t('pharmacy:shift.title')
        : t('cashier:closeDay.title'),
      flush: true,
    })
  }, [setHeader, t, isPharmacistOnly])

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
  const [pharmNote, setPharmNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [savedClosing, setSavedClosing] = useState<{
    record: CashClosingRecord
    rows: MethodTotalsRow[]
    periodFrom: string | null
  } | null>(null)
  const [closedPopupOpen, setClosedPopupOpen] = useState(false)
  const [selectedRecord, setSelectedRecord] =
    useState<CashierRecentClosingRow | null>(null)
  const [savedPharmShift, setSavedPharmShift] = useState<{
    record: PharmacyShiftRecord
    rows: PharmacyShiftProductRow[]
  } | null>(null)
  const [printKey, setPrintKey] = useState<number | null>(null)
  const [pharmPrintKey, setPharmPrintKey] = useState<number | null>(null)
  const { submitting, runLocked } = useSubmitLock()

  if ((isCashier && loading) || (isPharmacist && pharmLoading) || !clinic) {
    return <LoadingRows rows={5} />
  }

  const fmt = (v: number) => formatMoney(v, currency, lang, true)
  const fmtPlain = (v: number) => formatMoney(v, currency, lang, false)

  const expectedCash = closingData?.preview.expectedCash ?? 0
  const cleanCounted = countedStr.replace(/[^\d]/g, '')
  const hasCounted = cleanCounted.length > 0
  const parsedCounted = hasCounted ? Number(cleanCounted) : 0
  const difference = parsedCounted - expectedCash
  const openCount = closingData?.openCount ?? 0

  const receiverLabel =
    clinic.cash_handover_receiver === 'accountant'
      ? t('cashier:closeDay.receiverAccountant')
      : clinic.cash_handover_receiver === 'treasurer'
        ? t('cashier:closeDay.receiverTreasurer')
        : t('cashier:closeDay.receiverBoth')

  const expectedRows = closingData?.preview.expectedRows ?? []
  const totalPaymentsCount = expectedRows.reduce(
    (s, r) => s + (r.paymentCount ?? 0),
    0,
  )
  const totalReceived = expectedRows.reduce((s, r) => s + r.received, 0)
  const totalRefundCount = expectedRows.reduce(
    (s, r) => s + (r.refundCount ?? 0),
    0,
  )
  const totalRefunds = expectedRows.reduce((s, r) => s + r.refunds, 0)
  const totalNet = expectedRows.reduce((s, r) => s + r.expected, 0)
  const correctionEntries = Object.entries(
    closingData?.preview.correctionsByMethod ?? {},
  )

  const handleCloseCashShift = () => {
    if (!clinicId || !closingData || openCount === 0) return
    if (!hasCounted || !Number.isFinite(parsedCounted) || parsedCounted < 0) {
      setError(t('cashier:closeDay.errorCounted'))
      return
    }
    const snapshotRows = expectedRows.map((r) => ({ ...r }))
    setError(null)
    void runLocked(async () => {
      const res = await closeCashDayOp({
        hospitalCode: normalizedCode,
        clinicId,
        staffId,
        deviceId,
        countedCash: parsedCounted,
        note: note.trim() || null,
        paymentIds: closingData.preview.paymentIdsToClose,
      })
      setSavedClosing({
        record: res.closing,
        rows: snapshotRows,
        periodFrom: closingData.preview.periodStart,
      })
      setClosedPopupOpen(true)
      setCountedStr('')
      setNote('')
      setPrintKey(Date.now())
    })
  }

  const handleClosePharmShift = () => {
    if (!clinicId || !pharmShiftData?.hasActivity) return
    const snapshotPharmRows = pharmShiftData.rows.map((r) => ({ ...r }))
    void runLocked(async () => {
      const pRes = await closePharmacyShiftOp({
        hospitalCode: normalizedCode,
        clinicId,
        staffId,
        deviceId,
        periodFrom: pharmShiftData.periodFrom ?? null,
        note: pharmNote.trim() || null,
      })
      setSavedPharmShift({ record: pRes.shift, rows: snapshotPharmRows })
      setPharmNote('')
    })
  }

  const latestClosingRow = savedClosing
    ? (recentClosings.find((r) => r.closing.id === savedClosing.record.id) ??
      null)
    : null
  const showAwaitingView = Boolean(openCount === 0 && savedClosing)

  return (
    <>
      <Workspace ariaLabel={t('cashier:closeDay.title')}>
        <WorkspacePanel
          ariaLabel={t('cashier:closeWs.currentShift')}
          className="min-w-0 flex-1"
          bodyClassName="flex flex-col gap-5 p-5"
          footClassName="flex items-center justify-between px-5 py-2.5"
          head={
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-col gap-0.5">
                <div className="flex items-center gap-2">
                  <PanelTitle>{t('cashier:closeWs.currentShift')}</PanelTitle>
                  <Status
                    tone={showAwaitingView ? 'info' : 'ok'}
                    label={
                      showAwaitingView
                        ? t('cashier:closeWs.closed')
                        : t('cashier:closeWs.open')
                    }
                  />
                </div>
                {closingData?.preview.periodStart ? (
                  <WsText size="label" tone="quiet" numeric>
                    {t('cashier:closeDay.periodLabel', {
                      from: formatDateTime(
                        closingData.preview.periodStart,
                        lang,
                        timeZone,
                      ),
                      to: formatTime(new Date().toISOString(), lang, timeZone),
                    })}
                  </WsText>
                ) : null}
              </div>
              <WsText size="label" tone="quiet">
                {[deviceLabel, staffName].filter(Boolean).join(' · ')}
              </WsText>
            </div>
          }
          foot={
            <WsText size="label" tone="quiet">
              {t('cashier:closeWs.amountsIn', { currency })}
            </WsText>
          }
        >
          {isPharmacistOnly ? (
            <PharmacyCloseShiftCard
              rows={pharmShiftData?.rows ?? []}
              hasActivity={Boolean(pharmShiftData?.hasActivity)}
              note={pharmNote}
              onNoteChange={setPharmNote}
              onCloseShift={handleClosePharmShift}
              submitting={submitting}
              onBackToPharmacy={() =>
                void navigate(hospitalPath(normalizedCode, 'pharmacy'))
              }
            />
          ) : (
            <>
              {waitingRequestsCount > 0 ? (
                <ToneArea tone="info" compact>
                  <WsText size="label">
                    {t('cashier:bill.mobileMoney.stillWaitingCloseDay', {
                      count: waitingRequestsCount,
                    })}
                  </WsText>
                </ToneArea>
              ) : null}

              {unfinishedDrafts.length > 0 ? (
                <ToneArea tone="warn" compact>
                  <WsText size="label" tone="warn">
                    {t('cashier:closeDay.unfinishedSaleNotice', {
                      count: unfinishedDrafts.length,
                    })}
                  </WsText>
                </ToneArea>
              ) : null}

              {(closingData?.otherDeviceLabels.length ?? 0) > 0 ? (
                <ToneArea tone="info" compact>
                  <WsText size="label">
                    {t('cashier:closeDay.otherComputerNotice', {
                      devices: closingData!.otherDeviceLabels.join(', '),
                    })}
                  </WsText>
                </ToneArea>
              ) : null}

              {showAwaitingView && savedClosing ? (
                <div className="grid gap-6 lg:grid-cols-3">
                  <div className="flex flex-col gap-4 lg:col-span-2">
                    <div className="flex items-center gap-2">
                      <SubHeading>
                        {t('cashier:closeWs.cashHandover')}
                      </SubHeading>
                      {latestClosingRow?.effectiveHandover ? (
                        <Status
                          tone="ok"
                          label={t('cashier:closeDay.receivedState')}
                        />
                      ) : (
                        <Status
                          tone="warn"
                          label={t('cashier:closeWs.awaitingHandover')}
                        />
                      )}
                    </div>

                    <Steps
                      steps={[
                        {
                          label: t('cashier:closeWs.stepShiftClosed'),
                          state: 'done',
                        },
                        {
                          label: t('cashier:closeWs.stepCashHandover'),
                          state: latestClosingRow?.effectiveHandover
                            ? 'done'
                            : 'current',
                        },
                        {
                          label: t('cashier:closeWs.stepCashReceived'),
                          state: latestClosingRow?.effectiveHandover
                            ? 'done'
                            : 'waiting',
                        },
                      ]}
                    />

                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center justify-between">
                        <WsText tone="quiet">
                          {t('cashier:closeDay.expectedCashLabel')}
                        </WsText>
                        <WsText weight="semibold" numeric>
                          {fmt(
                            savedClosing.record.expected_by_method.cash ?? 0,
                          )}
                        </WsText>
                      </div>
                      <div className="flex items-center justify-between">
                        <WsText tone="quiet">
                          {t('cashier:closeWs.colCashCounted')}
                        </WsText>
                        <WsText weight="semibold" numeric>
                          {fmt(savedClosing.record.counted_cash)}
                        </WsText>
                      </div>
                      <div className="flex items-center justify-between">
                        <WsText tone="quiet">
                          {t('cashier:closeWs.colCashDiff')}
                        </WsText>
                        <WsText
                          weight="semibold"
                          tone={
                            savedClosing.record.difference === 0 ? 'ok' : 'warn'
                          }
                          numeric
                        >
                          {fmt(savedClosing.record.difference)}
                        </WsText>
                      </div>
                    </div>

                    <ToneArea
                      tone={latestClosingRow?.effectiveHandover ? 'ok' : 'main'}
                    >
                      <div className="flex flex-col gap-0.5">
                        <WsText
                          weight="semibold"
                          tone={
                            latestClosingRow?.effectiveHandover ? 'ok' : 'main'
                          }
                        >
                          {latestClosingRow?.effectiveHandover
                            ? t('cashier:closeDay.receivedByLine', {
                                name: latestClosingRow.receivedByName ?? '—',
                                when: formatDateTime(
                                  latestClosingRow.effectiveHandover
                                    .received_at,
                                  lang,
                                  timeZone,
                                ),
                                amount: fmt(
                                  latestClosingRow.effectiveHandover
                                    .amount_received,
                                ),
                              })
                            : t('cashier:closeWs.giveCashTo', {
                                receiver: receiverLabel,
                              })}
                        </WsText>
                        {!latestClosingRow?.effectiveHandover ? (
                          <WsText size="label" tone="quiet">
                            {t('cashier:closeWs.receiverConfirmsIn')}
                          </WsText>
                        ) : null}
                      </div>
                    </ToneArea>
                  </div>

                  <div className="flex flex-col gap-3">
                    <SubHeading>
                      {t('cashier:closeWs.handoverSummary')}
                    </SubHeading>
                    <ToneArea
                      tone="main"
                      label={t('cashier:closeWs.cashToHandOver')}
                    >
                      <WsText size="cash" weight="bold" tone="main" numeric>
                        {fmt(savedClosing.record.counted_cash)}
                      </WsText>
                    </ToneArea>
                    <div className="flex items-center justify-between">
                      <WsText tone="quiet">
                        {t('cashier:closeWs.receiver')}
                      </WsText>
                      <WsText weight="semibold">{receiverLabel}</WsText>
                    </div>
                    <div className="flex items-center justify-between">
                      <WsText tone="quiet">
                        {t('cashier:closeWs.handoverDifference')}
                      </WsText>
                      <WsText weight="semibold">
                        {latestClosingRow?.effectiveHandover
                          ? fmt(latestClosingRow.effectiveHandover.difference)
                          : t('cashier:closeWs.notConfirmed')}
                      </WsText>
                    </div>
                    <Button
                      type="button"
                      variant="other"
                      onClick={() => setPrintKey(Date.now())}
                    >
                      <SharedIcon name="printer" />
                      <span>{t('cashier:closeWs.printShiftSummary')}</span>
                    </Button>
                    <Button
                      type="button"
                      variant="main"
                      onClick={() =>
                        void navigate(hospitalPath(normalizedCode, 'cashier'))
                      }
                    >
                      {t('cashier:closeDay.backToCashier')}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="grid gap-6 lg:grid-cols-3">
                  <div className="flex flex-col gap-3 lg:col-span-2">
                    <div className="flex flex-col gap-0.5">
                      <SubHeading>
                        {t('cashier:closeWs.collectionsByMethod')}
                      </SubHeading>
                      <WsText size="label" tone="quiet">
                        {t('cashier:closeWs.collectionsSub')}
                      </WsText>
                    </div>

                    {openCount === 0 ? (
                      <WsEmptyBox>
                        <div className="flex flex-col items-center gap-1">
                          <WsText weight="semibold">
                            {t('cashier:closeDay.nothingToCloseTitle')}
                          </WsText>
                          <WsText size="label" tone="quiet">
                            {t('cashier:closeDay.nothingToCloseBody')}
                          </WsText>
                        </div>
                      </WsEmptyBox>
                    ) : (
                      <>
                        <WsTable
                          columns={[
                            {
                              key: 'method',
                              label: t('cashier:columns.method'),
                            },
                            {
                              key: 'payments',
                              label: t('cashier:closeDay.paymentsCount'),
                              align: 'right',
                            },
                            {
                              key: 'received',
                              label: t('cashier:columns.received'),
                              align: 'right',
                            },
                            {
                              key: 'refunds',
                              label: t('cashier:closeWs.refundsCountCol'),
                              align: 'right',
                            },
                            {
                              key: 'net',
                              label: t('cashier:closeWs.netCol', { currency }),
                              align: 'right',
                            },
                          ]}
                        >
                          {expectedRows.map((row) => (
                            <WsTableRow key={row.method}>
                              <WsTableCell first>
                                <div className="flex items-center gap-2">
                                  <SharedIcon
                                    name={
                                      row.method === 'cash'
                                        ? 'banknote'
                                        : 'smartphone'
                                    }
                                  />
                                  <WsText weight="semibold">
                                    {paymentMethodLabel(t, row.method)}
                                  </WsText>
                                </div>
                              </WsTableCell>
                              <WsTableCell align="right">
                                <WsText numeric>{row.paymentCount ?? 0}</WsText>
                              </WsTableCell>
                              <WsTableCell align="right">
                                <WsText numeric>
                                  {fmtPlain(row.received)}
                                </WsText>
                              </WsTableCell>
                              <WsTableCell align="right">
                                <WsText numeric>
                                  {fmtPlain(row.refunds)} (
                                  {row.refundCount ?? 0})
                                </WsText>
                              </WsTableCell>
                              <WsTableCell align="right" last>
                                <WsText weight="bold" numeric>
                                  {fmtPlain(row.expected)}
                                </WsText>
                              </WsTableCell>
                            </WsTableRow>
                          ))}
                          <WsTableRow>
                            <WsTableCell first>
                              <WsText weight="bold" tone="main">
                                {t('cashier:closeWs.totalNetCollections')}
                              </WsText>
                            </WsTableCell>
                            <WsTableCell align="right">
                              <WsText weight="bold" tone="main" numeric>
                                {totalPaymentsCount}
                              </WsText>
                            </WsTableCell>
                            <WsTableCell align="right">
                              <WsText weight="bold" tone="main" numeric>
                                {fmtPlain(totalReceived)}
                              </WsText>
                            </WsTableCell>
                            <WsTableCell align="right">
                              <WsText weight="bold" tone="main" numeric>
                                {fmtPlain(totalRefunds)} ({totalRefundCount})
                              </WsText>
                            </WsTableCell>
                            <WsTableCell align="right" last>
                              <WsText weight="bold" tone="main" numeric>
                                {fmtPlain(totalNet)}
                              </WsText>
                            </WsTableCell>
                          </WsTableRow>
                        </WsTable>

                        {correctionEntries.length > 0 ? (
                          <div className="flex flex-col gap-1">
                            <WsText size="label" tone="quiet">
                              {t('cashier:closeDay.correctionsHeading')} ·{' '}
                              {t('cashier:closeDay.correctionsHelp')}
                            </WsText>
                            {correctionEntries.map(([m, amt]) => (
                              <div
                                key={m}
                                className="flex items-center justify-between"
                              >
                                <WsText size="label">
                                  {paymentMethodLabel(t, m)}
                                </WsText>
                                <WsText size="label" weight="semibold" numeric>
                                  {fmt(amt)}
                                </WsText>
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </>
                    )}
                  </div>

                  <div className="flex flex-col gap-3">
                    <SubHeading>{t('cashier:closeWs.countCash')}</SubHeading>
                    <div className="flex items-center justify-between">
                      <WsText tone="quiet">
                        {t('cashier:closeDay.expectedCashLabel')}
                      </WsText>
                      <WsText size="item" weight="bold" numeric>
                        {fmt(expectedCash)}
                      </WsText>
                    </div>
                    <div className="flex flex-col gap-1">
                      <WsFieldLabel>
                        {t('cashier:closeWs.actualCashCounted')}
                      </WsFieldLabel>
                      <WsMoneyInput
                        ariaLabel={t('cashier:closeWs.actualCashCounted')}
                        value={countedStr}
                        suffix={currency}
                        size="item"
                        onChange={(digits) => {
                          setCountedStr(digits)
                          if (error) setError(null)
                        }}
                      />
                      <WsText size="label" tone="quiet">
                        {t('cashier:closeWs.excludeFloat')}
                      </WsText>
                    </div>

                    {hasCounted ? (
                      <ToneArea tone={difference === 0 ? 'ok' : 'warn'} compact>
                        <div className="flex flex-col">
                          <WsText
                            size="label"
                            weight="semibold"
                            tone={difference === 0 ? 'ok' : 'warn'}
                          >
                            {difference === 0
                              ? t('cashier:closeWs.cashMatches')
                              : difference < 0
                                ? t('cashier:closeWs.cashShortage')
                                : t('cashier:closeWs.cashSurplus')}
                          </WsText>
                          <WsText
                            size="item"
                            weight="bold"
                            tone={difference === 0 ? 'ok' : 'warn'}
                            numeric
                          >
                            {t('cashier:closeWs.diffValue', {
                              amount: fmt(Math.abs(difference)),
                            })}
                          </WsText>
                        </div>
                      </ToneArea>
                    ) : null}

                    {error ? (
                      <ToneArea tone="bad" compact>
                        <WsText size="label" tone="bad">
                          {error}
                        </WsText>
                      </ToneArea>
                    ) : null}

                    <div className="flex flex-col gap-1">
                      <WsFieldLabel>
                        {t('cashier:closeDay.noteLabel')}
                      </WsFieldLabel>
                      <WsTextInput
                        ariaLabel={t('cashier:closeDay.noteLabel')}
                        placeholder={t('cashier:closeDay.notePlaceholder')}
                        maxLength={500}
                        value={note}
                        onChange={setNote}
                      />
                    </div>

                    {cashHandoverEnabled ? (
                      <WsText size="label" tone="quiet">
                        {t('cashier:closeWs.handoverTo', {
                          receiver: receiverLabel,
                        })}
                      </WsText>
                    ) : null}

                    <Button
                      type="button"
                      variant="main"
                      size="lg"
                      disabled={openCount === 0 || !hasCounted}
                      loading={submitting}
                      onClick={handleCloseCashShift}
                      className="w-full"
                    >
                      {cashHandoverEnabled
                        ? t('cashier:closeWs.closeAndInitiate')
                        : t('cashier:closeWs.closeAndPrint')}
                    </Button>
                  </div>
                </div>
              )}

              {/* Recent closings table */}
              <div className="flex flex-col gap-2">
                <div className="flex items-baseline justify-between gap-2">
                  <SubHeading>{t('cashier:closeWs.recentClosings')}</SubHeading>
                  <WsText size="label" tone="quiet">
                    {t('cashier:closeWs.yourShifts')}
                  </WsText>
                </div>
                {recentClosings.length === 0 ? (
                  <WsEmptyBox>
                    {t('cashier:closeDay.noPreviousClosing')}
                  </WsEmptyBox>
                ) : (
                  <WsTable
                    columns={[
                      { key: 'closed', label: t('cashier:closeWs.colClosed') },
                      {
                        key: 'computer',
                        label: t('cashier:closeWs.colComputer'),
                      },
                      {
                        key: 'counted',
                        label: t('cashier:closeWs.colCashCounted'),
                        align: 'right',
                      },
                      {
                        key: 'diff',
                        label: t('cashier:closeWs.colCashDiff'),
                        align: 'right',
                      },
                      {
                        key: 'status',
                        label: t('cashier:closeWs.colHandoverStatus'),
                      },
                      {
                        key: 'receivedBy',
                        label: t('cashier:closeWs.colReceivedBy'),
                      },
                    ]}
                  >
                    {recentClosings.map((row) => {
                      const eff = row.effectiveHandover
                      const expected = row.closing.expected_by_method?.cash ?? 0
                      const diffVal = row.closing.counted_cash - expected
                      const statusBadge = eff
                        ? {
                            tone: 'ok' as const,
                            label: t('cashier:closeDay.receivedState'),
                          }
                        : isNoCashClosing(row.closing)
                          ? {
                              tone: 'disabled' as const,
                              label: t('cashier:closeWs.noCashToHandOver'),
                            }
                          : {
                              tone: 'warn' as const,
                              label: t('cashier:closeWs.awaitingHandover'),
                            }
                      return (
                        <WsTableRow key={row.id}>
                          <WsTableCell first>
                            <Button
                              type="button"
                              variant="link"
                              size="sm"
                              onClick={() => setSelectedRecord(row)}
                            >
                              {formatDate(
                                row.closing.closed_at,
                                lang,
                                timeZone,
                              )}{' '}
                              ·{' '}
                              {formatTime(
                                row.closing.closed_at,
                                lang,
                                timeZone,
                              )}
                            </Button>
                          </WsTableCell>
                          <WsTableCell>
                            <WsText tone="quiet">{deviceLabel || '—'}</WsText>
                          </WsTableCell>
                          <WsTableCell align="right">
                            <WsText weight="semibold" numeric>
                              {fmt(row.closing.counted_cash)}
                            </WsText>
                          </WsTableCell>
                          <WsTableCell align="right">
                            <WsText
                              tone={diffVal === 0 ? 'quiet' : 'warn'}
                              weight={diffVal === 0 ? 'normal' : 'semibold'}
                              numeric
                            >
                              {fmt(diffVal)}
                            </WsText>
                          </WsTableCell>
                          <WsTableCell>
                            <Status
                              tone={statusBadge.tone}
                              label={statusBadge.label}
                            />
                          </WsTableCell>
                          <WsTableCell last>
                            <WsText tone="quiet">
                              {row.receivedByName ?? '—'}
                            </WsText>
                          </WsTableCell>
                        </WsTableRow>
                      )
                    })}
                  </WsTable>
                )}
              </div>

              {isPharmacist && pharmShiftData ? (
                <PharmacyCloseShiftCard
                  rows={pharmShiftData.rows}
                  hasActivity={pharmShiftData.hasActivity}
                  note={pharmNote}
                  onNoteChange={setPharmNote}
                  onCloseShift={handleClosePharmShift}
                  submitting={submitting}
                  onBackToPharmacy={() =>
                    void navigate(hospitalPath(normalizedCode, 'pharmacy'))
                  }
                />
              ) : null}
            </>
          )}
        </WorkspacePanel>
      </Workspace>

      <Popup
        open={closedPopupOpen && savedClosing !== null}
        size="md"
        title={t('cashier:closeDay.doneTitle')}
        subtitle={
          !syncSnap.online
            ? t('cashier:closeDay.doneBodyOffline')
            : cashHandoverEnabled
              ? t('cashier:closeDay.doneBodyHandover', {
                  receiver: receiverLabel,
                })
              : t('cashier:closeDay.doneBody')
        }
        closeLabel={t('common:actions.close')}
        onClose={() => setClosedPopupOpen(false)}
        footer={
          <>
            <Button
              type="button"
              variant="other"
              onClick={() => setPrintKey(Date.now())}
            >
              <SharedIcon name="printer" />
              <span>{t('cashier:closeDay.printAgain')}</span>
            </Button>
            <Button
              type="button"
              variant="main"
              onClick={() => setClosedPopupOpen(false)}
            >
              {t('cashier:closeWs.done')}
            </Button>
          </>
        }
      >
        {cashHandoverEnabled ? (
          <Steps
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
      </Popup>

      <ShiftRecordPopup
        row={selectedRecord}
        hospitalCode={normalizedCode}
        clinicId={clinicId}
        hospitalName={clinic.name}
        cashierName={staffName}
        deviceLabel={deviceLabel}
        currency={currency}
        timeZone={timeZone}
        onClose={() => setSelectedRecord(null)}
        onPrint={() => {
          if (selectedRecord) {
            setSavedClosing({
              record: selectedRecord.closing,
              rows: Object.entries(
                selectedRecord.closing.expected_by_method ?? {},
              ).map(([method, expected]) => ({
                method,
                received: expected,
                refunds: 0,
                expected,
                paymentCount: 0,
                refundCount: 0,
              })),
              periodFrom: null,
            })
            setPrintKey(Date.now())
          }
        }}
      />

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
