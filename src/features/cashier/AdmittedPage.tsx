import { Suspense, lazy, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Route, Routes, useNavigate, useParams } from 'react-router'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { PrintPortal } from '@/components/shared/paper/PrintHost'
import { Workspace } from '@/components/shared/Workspace'
import {
  SharedIcon,
  WsFilterChip,
  WsMoreMenu,
  WsSearchInput,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import {
  useAdmittedList,
  useRoomServices,
  useVisitBedStays,
} from '@/db/admission'
import {
  readBillSnapshotForPrint,
  useBillDetail,
  type PrintBillSnapshot,
} from '@/db/cashier'
import { useHospitalRecord } from '@/db/hospital'
import { AdmittedListPanel } from '@/features/cashier/AdmittedListPanel'
import { AdmittedRecordPanel } from '@/features/cashier/AdmittedRecordPanel'
import { FinalBillPaper } from '@/features/cashier/FinalBillPaper'
import { useActiveStaff } from '@/features/cashier/useActiveStaff'
import { useI18nNamespaces } from '@/i18n'
import { useAppHeader } from '@/lib/appHeaderContext'
import { usePatientLines } from '@/i18n/usePatientLines'
import { useSubmitLock } from '@/lib/useSubmitLock'
import type { RoomChargeRule } from '@/rules/admission'
import { roleAllowsAction, type ActionCode } from '@/rules/permissions'
import { changeBedOp, undoDischargeOp } from '@/sync/admissionApply'

const LazyAdmitSelectPatientPopup = lazy(() =>
  import('@/features/cashier/AdmitSelectPatientPopup').then((m) => ({
    default: m.AdmitSelectPatientPopup,
  })),
)
const LazyAdmitPatientPopup = lazy(() =>
  import('@/features/cashier/AdmitPatientPopup').then((m) => ({
    default: m.AdmitPatientPopup,
  })),
)
const LazyDischargePatientPopup = lazy(() =>
  import('@/features/cashier/DischargePatientPopup').then((m) => ({
    default: m.DischargePatientPopup,
  })),
)
const LazyChangeBedDialog = lazy(() =>
  import('@/features/cashier/ChangeBedDialog').then((m) => ({
    default: m.ChangeBedDialog,
  })),
)
const LazyUndoDischargePopup = lazy(() =>
  import('@/features/cashier/UndoDischargePopup').then((m) => ({
    default: m.UndoDischargePopup,
  })),
)

const MAX_ROOM_CHIPS = 4

type OpenPopup =
  | { kind: 'select' }
  | { kind: 'admit'; visitId: string }
  | { kind: 'discharge'; visitId: string }
  | { kind: 'change_bed' }
  | { kind: 'undo' }

export function AdmittedPage() {
  const i18nReady = useI18nNamespaces(['patients', 'cashier'])
  if (!i18nReady) return null
  return (
    <Routes>
      <Route index element={<AdmittedWorkspace />} />
      <Route path=":visitId" element={<AdmittedWorkspace />} />
    </Routes>
  )
}

function AdmittedWorkspace() {
  const { code = '', visitId: openId = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t } = useTranslation(['patients', 'cashier', 'common'])
  const navigate = useNavigate()
  const { setHeader } = useAppHeader()
  const { staffId, staffName, roles, deviceId } = useActiveStaff(normalizedCode)

  const clinic = useHospitalRecord(normalizedCode)
  const clinicId = clinic?.id ?? ''
  const currency = clinic?.currency ?? 'XAF'
  const timeZone = clinic?.time_zone ?? null
  const rule = (clinic?.room_charge_rule ?? 'per_night') as RoomChargeRule
  const { nameOf } = usePatientLines(timeZone)

  const may = (action: ActionCode) =>
    roles.length === 0 || roleAllowsAction(roles, action)
  const pharmacy =
    roles.includes('pharmacist') &&
    !roles.includes('cashier') &&
    !roles.includes('admin')
  const canAdmit = !pharmacy && may('visit.admit')

  const rooms = useRoomServices(normalizedCode, clinicId)
  const { rows, dischargedTodayCount, loading } = useAdmittedList(
    normalizedCode,
    clinicId,
    rule,
    timeZone,
  )

  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [popup, setPopup] = useState<OpenPopup | null>(null)
  const [printJob, setPrintJob] = useState<{
    snapshot: PrintBillSnapshot
    key: number
  } | null>(null)
  const { submitting, runLocked } = useSubmitLock()
  const [isPhoneWidth, setIsPhoneWidth] = useState(
    () => window.innerWidth < 900,
  )
  useEffect(() => {
    const onResize = () => setIsPhoneWidth(window.innerWidth < 900)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => {
    setHeader({
      title: t('patients:admittedTitle'),
      flush: true,
      actions: canAdmit ? (
        <Button
          type="button"
          variant="main"
          size="sm"
          onClick={() => setPopup({ kind: 'select' })}
        >
          <SharedIcon name="plus" />
          <span>{t('patients:admittedWs.admitPatient')}</span>
        </Button>
      ) : undefined,
    })
  }, [setHeader, t, canAdmit])

  const goTo = (path: string, state?: unknown) => {
    void navigate(
      hospitalPath(normalizedCode, path),
      state ? { state } : undefined,
    )
  }

  const shownRows = useMemo(() => {
    const words = query.trim().toLowerCase()
    return rows.filter((r) => {
      if ((filter === 'discharged') !== r.isDischargedToday) return false
      if (
        filter !== 'all' &&
        filter !== 'discharged' &&
        r.roomServiceId !== filter
      ) {
        return false
      }
      return (
        !words ||
        [
          r.patient?.full_name,
          r.patient?.patient_number,
          r.visit.visit_number,
          r.bedLabel,
          r.roomName,
        ]
          .join(' ')
          .toLowerCase()
          .includes(words)
      )
    })
  }, [rows, filter, query])

  const activeRows = rows.filter((r) => !r.isDischargedToday)
  const inRoom = (roomId: string) =>
    activeRows.filter((r) => r.roomServiceId === roomId).length

  const recordId = pharmacy ? '' : openId
  const record = rows.find((r) => r.id === recordId) ?? null
  const { data: recordBill } = useBillDetail(
    normalizedCode,
    clinicId,
    recordId || null,
  )
  const bedData = useVisitBedStays(normalizedCode, recordId)
  const currentStay = (bedData?.stays ?? [])
    .filter((b) => b.ended_at === null)
    .sort((a, b) => b.started_at.localeCompare(a.started_at))[0]
  const recordLine = record
    ? [record.patient ? nameOf(record.patient) : '', record.visit.visit_number]
        .filter(Boolean)
        .join(' · ')
    : ''

  const closePopup = () => setPopup(null)
  const actor = { hospitalCode: normalizedCode, clinicId, staffId, deviceId }

  return (
    <>
      <Workspace
        ariaLabel={t('patients:admittedTitle')}
        head={
          isPhoneWidth && recordId ? undefined : (
            <div className="flex flex-wrap items-center gap-3 lg:gap-7">
              <WsSearchInput
                value={query}
                ariaLabel={t('patients:admission.searchLabel')}
                placeholder={t('patients:admittedWs.searchPlaceholder')}
                clearLabel={t('common:actions.close')}
                onChange={setQuery}
                onClear={() => setQuery('')}
                onEscape={() => setQuery('')}
                onEnter={() => {
                  if (shownRows.length === 1 && !pharmacy) {
                    goTo(`admitted/${shownRows[0]!.id}`)
                  }
                }}
                className="w-full sm:w-96"
              />
              <div className="flex flex-wrap items-center gap-2">
                <WsFilterChip
                  label={t('patients:admittedWs.allAdmitted')}
                  count={activeRows.length}
                  selected={filter === 'all'}
                  onClick={() => setFilter('all')}
                />
                {rooms
                  .filter((rm, i) => i < MAX_ROOM_CHIPS || rm.id === filter)
                  .map((rm) => (
                    <WsFilterChip
                      key={rm.id}
                      label={rm.name}
                      count={inRoom(rm.id)}
                      selected={filter === rm.id}
                      onClick={() => setFilter(rm.id)}
                    />
                  ))}
                {rooms.length > MAX_ROOM_CHIPS ? (
                  <WsMoreMenu
                    ariaLabel={t('patients:admittedWs.moreRooms')}
                    items={rooms.slice(MAX_ROOM_CHIPS).map((rm) => ({
                      label: `${rm.name} (${inRoom(rm.id)})`,
                      onSelect: () => setFilter(rm.id),
                    }))}
                  />
                ) : null}
                {pharmacy ? null : (
                  <WsFilterChip
                    label={t('patients:admittedWs.dischargedToday')}
                    count={dischargedTodayCount}
                    selected={filter === 'discharged'}
                    onClick={() => setFilter('discharged')}
                  />
                )}
              </div>
            </div>
          )
        }
      >
        {isPhoneWidth && recordId ? null : (
          <AdmittedListPanel
            rows={shownRows}
            loading={loading}
            searching={Boolean(query.trim())}
            showsDischarged={filter === 'discharged'}
            activeCount={activeRows.length}
            dischargedCount={dischargedTodayCount}
            currency={currency}
            timeZone={timeZone}
            perDay={rule === 'per_day'}
            pharmacy={pharmacy}
            narrow={Boolean(recordId)}
            selectedId={recordId}
            onOpen={(id) =>
              goTo(pharmacy ? `pharmacy/dispense/${id}` : `admitted/${id}`)
            }
          />
        )}
        {recordId && !loading ? (
          <AdmittedRecordPanel
            key={recordId}
            row={record}
            items={recordBill?.billItems ?? []}
            currency={currency}
            timeZone={timeZone}
            perDay={(record?.visit.room_charge_rule ?? rule) === 'per_day'}
            canChangeBed={may('visit.change_bed')}
            canDischarge={may('visit.discharge')}
            canUndoDischarge={may('visit.undo_discharge')}
            canTakePayment={may('payment.record')}
            onClose={() => goTo('admitted')}
            onChangeBed={() => setPopup({ kind: 'change_bed' })}
            onDischarge={() =>
              setPopup({ kind: 'discharge', visitId: recordId })
            }
            onOpenBill={() => goTo(`cashier/bill/${recordId}`)}
            onReceiveDeposit={() =>
              goTo(`cashier/bill/${recordId}`, {
                depositMode: true,
                returnToAdmitted: recordId,
              })
            }
            onPrintFinalBill={() => {
              void readBillSnapshotForPrint(normalizedCode, recordId).then(
                (snapshot) => {
                  if (snapshot) setPrintJob({ snapshot, key: Date.now() })
                },
              )
            }}
            onUndoDischarge={() => setPopup({ kind: 'undo' })}
          />
        ) : null}
      </Workspace>

      <Suspense fallback={null}>
        {popup?.kind === 'select' ? (
          <LazyAdmitSelectPatientPopup
            hospitalCode={normalizedCode}
            currency={currency}
            timeZone={timeZone}
            onClose={closePopup}
            onSelectVisit={(visitId) => setPopup({ kind: 'admit', visitId })}
            onOpenPatients={() => goTo('patients')}
          />
        ) : null}

        {popup?.kind === 'admit' ? (
          <LazyAdmitPatientPopup
            hospitalCode={normalizedCode}
            visitId={popup.visitId}
            onClose={closePopup}
            onAdmitted={(takeDeposit) => {
              const { visitId } = popup
              closePopup()
              setFilter('all')
              if (takeDeposit) {
                goTo(`cashier/bill/${visitId}`, {
                  depositMode: true,
                  returnToAdmitted: visitId,
                })
              } else {
                goTo(`admitted/${visitId}`)
              }
            }}
          />
        ) : null}

        {popup?.kind === 'discharge' ? (
          <LazyDischargePatientPopup
            hospitalCode={normalizedCode}
            visitId={popup.visitId}
            onClose={closePopup}
            onDischarged={() => {
              closePopup()
              setFilter('discharged')
            }}
          />
        ) : null}

        {popup?.kind === 'change_bed' && record && bedData && currentStay ? (
          <LazyChangeBedDialog
            subtitle={recordLine}
            hospitalCode={normalizedCode}
            clinicId={clinicId}
            visitId={record.id}
            admittedAt={record.visit.admitted_at ?? currentStay.started_at}
            rule={(record.visit.room_charge_rule ?? rule) as RoomChargeRule}
            timeZone={timeZone}
            currency={currency}
            allStays={bedData.stays}
            roomNames={bedData.roomNames}
            currentStay={currentStay}
            submitting={submitting}
            onClose={closePopup}
            onConfirm={(move) => {
              void runLocked(async () => {
                await changeBedOp({ ...actor, visitId: record.id, ...move })
                closePopup()
                appFeedback.showToast({
                  message: t('patients:admission.bedChangedToast'),
                })
              })
            }}
          />
        ) : null}

        {popup?.kind === 'undo' && record ? (
          <LazyUndoDischargePopup
            subtitle={recordLine}
            previousRoom={[record.roomName, record.bedLabel]
              .filter(Boolean)
              .join(' · ')}
            submitting={submitting}
            onClose={closePopup}
            onConfirm={(reason) => {
              void runLocked(async () => {
                await undoDischargeOp({ ...actor, visitId: record.id, reason })
                closePopup()
                setFilter('all')
              })
            }}
          />
        ) : null}
      </Suspense>

      <PrintPortal
        triggerKey={printJob?.key ?? null}
        onAfterPrint={() => setPrintJob(null)}
      >
        {printJob && clinic ? (
          <FinalBillPaper
            clinic={clinic}
            snapshot={printJob.snapshot}
            staffName={staffName}
          />
        ) : null}
      </PrintPortal>
    </>
  )
}
