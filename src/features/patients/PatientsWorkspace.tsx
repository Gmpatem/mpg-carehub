import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useLocation,
  useNavigate,
  useOutletContext,
  useParams,
} from 'react-router'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Workspace } from '@/components/shared/Workspace'
import { SharedIcon } from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { findLatestOpenVisitForPatient } from '@/db/cashier'
import { getHospitalDb } from '@/db/database'
import { clearPersonDraft, readPersonDraft } from '@/db/drafts'
import { useHospitalRecord } from '@/db/hospital'
import {
  PATIENTS_PAGE_SIZE,
  usePatientDetail,
  usePatientsPageList,
} from '@/db/patients'
import type { PatientRecord } from '@/db/types'
import { EditPatientDialog } from '@/features/patients/EditPatientDialog'
import { NewPatientPopup } from '@/features/patients/NewPatientPopup'
import { PatientRecordPanel } from '@/features/patients/PatientRecordPanel'
import { PatientsListPanel } from '@/features/patients/PatientsListPanel'
import { useAppHeader } from '@/lib/appHeaderContext'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { isVisitOpenForBilling } from '@/rules/cashier'
import { roleAllowsAction } from '@/rules/permissions'

interface PatientsOutletContext {
  activeStaffId?: string
  activeStaffName?: string
  activeStaffUsername?: string
  activeStaffRoles?: readonly string[]
  activeDeviceId?: string
}

interface PatientsLocationState {
  /** The person just saved, shown before the database answers. */
  initialPatient?: PatientRecord
  /** Name typed in the search that found nobody. */
  initialName?: string
  /** Record that stays open behind the New patient pop-up. */
  behindPatientId?: string
}

export interface PatientsWorkspaceProps {
  /** The address patients/new: the pop-up stands over the list. */
  newPatient?: boolean
}

export function PatientsWorkspace({
  newPatient = false,
}: PatientsWorkspaceProps) {
  const { code = '', patientId: routePatientId = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t } = useTranslation(['patients', 'common'])
  const navigate = useNavigate()
  const location = useLocation()
  const navState = location.state as PatientsLocationState | null
  const recordId = newPatient
    ? (navState?.behindPatientId ?? '')
    : routePatientId
  const { setHeader } = useAppHeader()
  const outletCtx = useOutletContext<PatientsOutletContext | undefined>()
  const { submitting: billingBusy, runLocked: runBillingLocked } =
    useSubmitLock()

  const clinic = useHospitalRecord(normalizedCode)
  const currency = clinic?.currency ?? 'XAF'
  const timeZone = clinic?.time_zone ?? null
  const roles = outletCtx?.activeStaffRoles
  const canUpdate = roles ? roleAllowsAction(roles, 'patient.update') : true
  const canBill = roles ? roleAllowsAction(roles, 'visit.open') : true

  const [fallbackStaffId, setFallbackStaffId] = useState('')
  useEffect(() => {
    if (outletCtx?.activeStaffId || !normalizedCode) return
    let cancelled = false
    void getHospitalDb(normalizedCode)
      .local_staff_auth.toCollection()
      .first()
      .then((staff) => {
        if (!cancelled && staff) setFallbackStaffId(staff.staff_id)
      })
    return () => {
      cancelled = true
    }
  }, [outletCtx?.activeStaffId, normalizedCode])
  const staffId = outletCtx?.activeStaffId || fallbackStaffId

  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(PATIENTS_PAGE_SIZE)
  const [editingId, setEditingId] = useState('')
  const [isPhoneWidth, setIsPhoneWidth] = useState(
    () => window.innerWidth < 900,
  )
  useEffect(() => {
    const onResize = () => setIsPhoneWidth(window.innerWidth < 900)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const snapshot = usePatientsPageList(normalizedCode, query, limit)
  const liveDetail = usePatientDetail(normalizedCode, recordId)
  const savedNow =
    navState?.initialPatient?.id === recordId ? navState?.initialPatient : null
  const detail =
    savedNow && !liveDetail?.patient
      ? {
          patient: savedNow,
          visits: [],
          payments: [],
          totalOwed: 0,
          unpaidVisitCount: 0,
          admittedRoomName: null,
          admittedBedLabel: null,
          isPending: true,
          isRejected: false,
        }
      : liveDetail
  const patient = detail?.patient ?? null
  const editOpen = Boolean(patient && editingId === patient.id)

  // Someone who was called away while editing finds the pop-up open again.
  const draftCheckedForRef = useRef('')
  useEffect(() => {
    if (!normalizedCode || !staffId || !recordId) return
    const key = `${staffId}:${recordId}`
    if (draftCheckedForRef.current === key) return
    draftCheckedForRef.current = key
    let cancelled = false
    void readPersonDraft(
      normalizedCode,
      staffId,
      `patients_detail:${recordId}`,
    ).then((draft) => {
      if (!cancelled && draft?.data?.open === true) setEditingId(recordId)
    })
    return () => {
      cancelled = true
    }
  }, [normalizedCode, staffId, recordId])

  const goTo = useCallback(
    (path: string, options?: { replace?: boolean; state?: unknown }) => {
      void navigate(hospitalPath(normalizedCode, path), options)
    },
    [navigate, normalizedCode],
  )

  const openNewPatient = useCallback(
    (initialName?: string) => {
      goTo('patients/new', {
        state: {
          initialName,
          behindPatientId: recordId || undefined,
        } satisfies PatientsLocationState,
      })
    },
    [goTo, recordId],
  )

  const changeQuery = useCallback((next: string) => {
    setQuery(next)
    if (!next.trim()) setLimit(PATIENTS_PAGE_SIZE)
  }, [])
  const showMore = useCallback(
    () => setLimit((prev) => prev + PATIENTS_PAGE_SIZE),
    [],
  )
  const openPatient = useCallback(
    (id: string) => goTo(`patients/${id}`),
    [goTo],
  )

  const popupOpen = newPatient || editOpen
  useEffect(() => {
    if (!canUpdate || popupOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === 'F2' &&
        !e.repeat &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        e.preventDefault()
        openNewPatient()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canUpdate, popupOpen, openNewPatient])

  useEffect(() => {
    setHeader({
      title: t('patients:title'),
      flush: true,
      actions: canUpdate ? (
        <Button
          type="button"
          variant="main"
          shortcut="F2"
          onClick={() => openNewPatient()}
        >
          <SharedIcon name="plus" />
          <span>{t('patients:newPatient')}</span>
        </Button>
      ) : undefined,
    })
  }, [setHeader, t, canUpdate, openNewPatient])

  const openVisit =
    detail?.visits.find((v) =>
      isVisitOpenForBilling(v.visit, new Date(), timeZone),
    ) ?? null

  const openBill = () => {
    if (!clinic || !patient || !canBill) return
    if (openVisit) {
      goTo(`cashier/bill/${openVisit.id}`)
      return
    }
    void runBillingLocked(async () => {
      const existing = await findLatestOpenVisitForPatient(
        normalizedCode,
        patient.id,
        timeZone,
      )
      if (existing) {
        goTo(`cashier/bill/${existing.id}`)
        return
      }
      goTo('cashier/new', { state: { newBillPatientId: patient.id } })
    })
  }

  const closeNewPatient = () =>
    goTo(recordId ? `patients/${recordId}` : 'patients', { replace: true })

  return (
    <>
      <Workspace ariaLabel={t('patients:title')}>
        {isPhoneWidth && recordId ? null : (
          <PatientsListPanel
            snapshot={snapshot}
            query={query}
            currency={currency}
            timeZone={timeZone}
            narrow={Boolean(recordId)}
            selectedId={recordId}
            canCreate={canUpdate}
            onQueryChange={changeQuery}
            onShowMore={showMore}
            onOpen={openPatient}
            onRegister={openNewPatient}
          />
        )}
        {recordId ? (
          <PatientRecordPanel
            key={recordId}
            detail={detail}
            currency={currency}
            timeZone={timeZone}
            canUpdate={canUpdate}
            canBill={canBill}
            billingBusy={billingBusy}
            openVisit={openVisit}
            onEdit={() => setEditingId(recordId)}
            onClose={() => goTo('patients')}
            onOpenBill={openBill}
            onOpenVisit={(visitId) => goTo(`cashier/bill/${visitId}`)}
          />
        ) : null}
      </Workspace>

      {newPatient && canUpdate && clinic ? (
        <NewPatientPopup
          hospitalCode={normalizedCode}
          clinicId={clinic.id}
          currency={currency}
          timeZone={timeZone}
          staffId={staffId}
          maker={
            outletCtx?.activeStaffId &&
            outletCtx.activeStaffName &&
            outletCtx.activeStaffUsername
              ? {
                  staffId: outletCtx.activeStaffId,
                  fullName: outletCtx.activeStaffName,
                  username: outletCtx.activeStaffUsername,
                }
              : undefined
          }
          deviceId={outletCtx?.activeDeviceId}
          initialName={navState?.initialName}
          onClose={closeNewPatient}
          onSaved={(saved) => {
            setQuery('')
            goTo(`patients/${saved.id}`, {
              replace: true,
              state: { initialPatient: saved } satisfies PatientsLocationState,
            })
            appFeedback.showToast({
              message: t('patients:savedNewToast', {
                name: saved.full_name,
                number: saved.patient_number,
              }),
            })
          }}
          onUseExisting={(id) => goTo(`patients/${id}`, { replace: true })}
        />
      ) : null}

      {patient && clinic && editOpen ? (
        <EditPatientDialog
          key={patient.id}
          hospitalCode={normalizedCode}
          clinicId={clinic.id}
          clinicTimeZone={timeZone}
          staffId={staffId || undefined}
          patient={patient}
          onClose={() => setEditingId('')}
          onCancel={() => {
            setEditingId('')
            if (staffId) {
              void clearPersonDraft(
                normalizedCode,
                staffId,
                `patients_detail:${patient.id}`,
              )
            }
          }}
          onSaved={() => {
            setEditingId('')
            appFeedback.showToast({ message: t('patients:savedToast') })
          }}
        />
      ) : null}
    </>
  )
}
