import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext, useParams } from 'react-router'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { PharmacyShiftPaper } from '@/components/shared/paper/PharmacyShiftPaper'
import { PrintPortal } from '@/components/shared/paper/PrintHost'
import { Status } from '@/components/shared/Status'
import { Workspace, WorkspacePanel } from '@/components/shared/Workspace'
import { PanelTitle, WsText } from '@/components/shared/WorkspaceParts'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { useUnfinishedBillDrafts } from '@/db/billDrafts'
import {
  useCashClosingData,
  useCashierRecentClosings,
  useClosingPayments,
  useWaitingPaymentRequestsCount,
  type CashierRecentClosingRow,
  type ClosingPaymentLine,
} from '@/db/cashier'
import { getHospitalDb } from '@/db/database'
import { useHospitalRecord } from '@/db/hospital'
import { usePharmacyShiftData, type PharmacyShiftProductRow } from '@/db/stock'
import type { ComputerConfig, PharmacyShiftRecord } from '@/db/types'
import {
  receiverInSentence,
  type ShiftPrintJob,
} from '@/features/cashier/closeShift'
import { CloseShiftCount } from '@/features/cashier/CloseShiftCount'
import { CloseShiftHandover } from '@/features/cashier/CloseShiftHandover'
import { PharmacyCloseShiftCard } from '@/features/cashier/PharmacyCloseShiftCard'
import { RecentClosingsTable } from '@/features/cashier/RecentClosingsTable'
import { ShiftClosedPopup } from '@/features/cashier/ShiftClosedPopup'
import { ShiftRecordPopup } from '@/features/cashier/ShiftRecordPopup'
import { ShiftReportPaper } from '@/features/cashier/ShiftReportPaper'
import { useI18nNamespaces } from '@/i18n'
import { useAppHeader } from '@/lib/appHeaderContext'
import { formatDateTime, formatDayMonthYear, formatTime } from '@/lib/format'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { closedShiftRows } from '@/rules/cashier'
import { dateKeyFromIso, isNoCashClosing } from '@/rules/reports'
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

  const [pharmNote, setPharmNote] = useState('')
  const [justClosed, setJustClosed] = useState<ShiftPrintJob | null>(null)
  const [openedRecordId, setOpenedRecordId] = useState<string | null>(null)
  const [printJob, setPrintJob] = useState<ShiftPrintJob | null>(null)
  const [savedPharmShift, setSavedPharmShift] = useState<{
    record: PharmacyShiftRecord
    rows: PharmacyShiftProductRow[]
  } | null>(null)
  const [printKey, setPrintKey] = useState<number | null>(null)
  const [pharmPrintKey, setPharmPrintKey] = useState<number | null>(null)
  const { submitting, runLocked } = useSubmitLock()

  const newest = recentClosings[0]
  const newestPayments = useClosingPayments(
    normalizedCode,
    clinicId,
    newest?.id,
  )

  if ((isCashier && loading) || (isPharmacist && pharmLoading) || !clinic) {
    return <LoadingRows rows={5} />
  }

  const preview = closingData?.preview
  const hasPayments = (closingData?.openCount ?? 0) > 0
  const receiver = clinic.cash_handover_receiver
  const now = new Date().toISOString()
  // After closing, the page follows the cash of that shift until it has arrived
  // or the day is over.
  const closedRow =
    !hasPayments &&
    newest &&
    (newest.waitingHandover ||
      dateKeyFromIso(newest.closing.closed_at, timeZone) ===
        dateKeyFromIso(now, timeZone))
      ? newest
      : null

  const openCashier = () =>
    void navigate(hospitalPath(normalizedCode, 'cashier'))
  const print = (job: ShiftPrintJob) => {
    setPrintJob(job)
    setPrintKey(Date.now())
  }
  const jobOf = (
    row: CashierRecentClosingRow,
    payments: readonly ClosingPaymentLine[],
  ): ShiftPrintJob => ({
    closing: row.closing,
    rows: closedShiftRows(
      row.closing.expected_by_method ?? {},
      payments,
      clinicMethods,
    ),
    periodFrom: firstPaymentAt(payments),
    deviceLabel: row.deviceLabel,
  })

  const closeCashShift = (countedCash: number, note: string | null) => {
    if (!clinicId || !preview || !hasPayments) return
    const rows = preview.expectedRows
    const periodFrom = preview.periodStart
    void runLocked(async () => {
      const { closing } = await closeCashDayOp({
        hospitalCode: normalizedCode,
        clinicId,
        staffId,
        deviceId,
        countedCash,
        note,
        paymentIds: preview.paymentIdsToClose,
      })
      const job = { closing, rows, periodFrom, deviceLabel }
      setJustClosed(job)
      print(job)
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

  const periodText = (from: string, to: string) =>
    `${formatDayMonthYear(from, lang, timeZone)} · ${formatTime(from, lang, timeZone)} – ${
      dateKeyFromIso(from, timeZone) === dateKeyFromIso(to, timeZone)
        ? ''
        : `${formatDayMonthYear(to, lang, timeZone)} · `
    }${formatTime(to, lang, timeZone)}`
  const shownPeriod = closedRow
    ? newestPayments
      ? periodText(
          firstPaymentAt(newestPayments) ?? closedRow.closing.closed_at,
          closedRow.closing.closed_at,
        )
      : ''
    : preview?.periodStart
      ? periodText(preview.periodStart, now)
      : ''

  const pharmacyCard = (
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
  )
  const openedRecord = recentClosings.find((r) => r.id === openedRecordId)

  return (
    <>
      <Workspace ariaLabel={t('cashier:closeDay.title')}>
        <WorkspacePanel
          ariaLabel={t('cashier:closeWs.currentShift')}
          className="min-w-0 flex-1"
          headClassName="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5"
          footClassName="px-5 py-2.5"
          head={
            <>
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-6">
                  <PanelTitle>{t('cashier:closeWs.currentShift')}</PanelTitle>
                  <Status
                    tone="ok"
                    label={t(
                      closedRow
                        ? 'cashier:closeWs.closed'
                        : 'cashier:closeWs.open',
                    )}
                  />
                </div>
                <WsText tone="quiet" numeric>
                  {shownPeriod || formatDayMonthYear(now, lang, timeZone)}
                </WsText>
              </div>
              <WsText tone="quiet">
                {[deviceLabel, staffName].filter(Boolean).join(' · ')}
              </WsText>
            </>
          }
          foot={
            isPharmacistOnly ? undefined : (
              <WsText size="label" tone="quiet">
                {hasPayments
                  ? t('cashier:closeWs.amountsIn', { currency })
                  : t('cashier:closeWs.noNewPaymentsFoot')}
              </WsText>
            )
          }
        >
          {isPharmacistOnly ? (
            <div className="p-5">{pharmacyCard}</div>
          ) : (
            <>
              {closedRow ? (
                <CloseShiftHandover
                  row={closedRow}
                  receiver={receiver}
                  handoverEnabled={cashHandoverEnabled}
                  currency={currency}
                  timeZone={timeZone}
                  canPrint={newestPayments !== undefined}
                  onPrint={() => print(jobOf(closedRow, newestPayments ?? []))}
                  onBackToCashier={openCashier}
                />
              ) : (
                <CloseShiftCount
                  rows={preview?.expectedRows ?? []}
                  corrections={Object.entries(
                    preview?.correctionsByMethod ?? {},
                  )}
                  expectedCash={preview?.expectedCash ?? 0}
                  hasPayments={hasPayments}
                  handover={
                    cashHandoverEnabled ? receiverInSentence(t, receiver) : null
                  }
                  draftCount={unfinishedDrafts.length}
                  waitingRequests={waitingRequestsCount}
                  otherDevices={closingData?.otherDeviceLabels ?? []}
                  currency={currency}
                  submitting={submitting}
                  onClose={closeCashShift}
                  onBackToCashier={openCashier}
                />
              )}
              <div className="flex flex-col gap-5 p-5">
                <RecentClosingsTable
                  rows={recentClosings}
                  currency={currency}
                  timeZone={timeZone}
                  onOpen={setOpenedRecordId}
                />
                {isPharmacist && pharmShiftData ? pharmacyCard : null}
              </div>
            </>
          )}
        </WorkspacePanel>
      </Workspace>

      {justClosed ? (
        <ShiftClosedPopup
          subtitle={[
            staffName,
            justClosed.deviceLabel,
            `${formatDayMonthYear(justClosed.closing.closed_at, lang, timeZone)}, ${formatTime(justClosed.closing.closed_at, lang, timeZone)}`,
          ]
            .filter(Boolean)
            .join(' · ')}
          countedCash={justClosed.closing.counted_cash}
          currency={currency}
          hasHandover={
            cashHandoverEnabled && !isNoCashClosing(justClosed.closing)
          }
          receiver={receiver}
          online={syncSnap.online}
          onPrintAgain={() => print(justClosed)}
          onClose={() => setJustClosed(null)}
          onBackToCashier={openCashier}
        />
      ) : null}

      {openedRecord ? (
        <ShiftRecordPopup
          key={openedRecord.id}
          row={openedRecord}
          hospitalCode={normalizedCode}
          clinicId={clinicId}
          hospitalName={clinic.name}
          cashierName={staffName}
          handoverEnabled={cashHandoverEnabled}
          currency={currency}
          timeZone={timeZone}
          onClose={() => setOpenedRecordId(null)}
          onPrint={(payments) => print(jobOf(openedRecord, payments))}
        />
      ) : null}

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
        {printJob ? (
          <ShiftReportPaper
            job={printJob}
            clinic={clinic}
            cashierName={staffName}
            currency={currency}
            showHandoverLines={cashHandoverEnabled}
          />
        ) : null}
      </PrintPortal>
    </>
  )
}

function firstPaymentAt(
  payments: readonly { created_at: string }[],
): string | null {
  return payments.reduce<string | null>(
    (first, p) =>
      first === null || p.created_at < first ? p.created_at : first,
    null,
  )
}
