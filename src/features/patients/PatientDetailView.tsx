import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useLocation,
  useNavigate,
  useOutletContext,
  useParams,
} from 'react-router'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Money } from '@/components/shared/Money'
import { Notice } from '@/components/shared/Notice'
import { SectionCard } from '@/components/shared/SectionCard'
import { SidePanel, type SidePanelFact } from '@/components/shared/SidePanel'
import { Status } from '@/components/shared/Status'
import { HelpText } from '@/components/shared/Text'
import { WorkPage } from '@/components/shared/WorkPage'
import { Button } from '@/components/ui/button'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb } from '@/db/database'
import { clearPersonDraft, readPersonDraft } from '@/db/drafts'
import { useHospitalRecord } from '@/db/hospital'
import {
  usePatientDetail,
  type PatientDetailPaymentRow,
  type PatientDetailVisitRow,
} from '@/db/patients'
import { findLatestOpenVisitForPatient } from '@/db/cashier'
import type { ClinicRecord, PatientRecord } from '@/db/types'
import { EditPatientDialog } from '@/features/patients/EditPatientDialog'
import { formatDate, formatTime } from '@/lib/format'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { isVisitOpenForBilling } from '@/rules/cashier'
import { ageFromBirthDate } from '@/rules/patients'
import { roleAllowsAction } from '@/rules/permissions'

export function PatientDetailView() {
  const { code = '', patientId = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['patients', 'cashier', 'common'])
  const navigate = useNavigate()
  const { submitting: billingBusy, runLocked: runBillingLocked } =
    useSubmitLock()
  const outletCtx = useOutletContext<
    { activeStaffId?: string; activeStaffRoles?: readonly string[] } | undefined
  >()

  const location = useLocation()
  const navState = location.state as {
    initialPatient?: PatientRecord
    initialClinic?: ClinicRecord
  } | null
  const optimisticPatient =
    navState?.initialPatient && navState.initialPatient.id === patientId
      ? navState.initialPatient
      : undefined
  const [liveQueryEnabled, setLiveQueryEnabled] = useState(
    () => !optimisticPatient,
  )

  useEffect(() => {
    if (liveQueryEnabled) return
    const id = window.requestAnimationFrame(() => {
      setLiveQueryEnabled(true)
    })
    return () => window.cancelAnimationFrame(id)
  }, [liveQueryEnabled])

  const liveClinic = useHospitalRecord(normalizedCode)
  const clinic = liveClinic ?? navState?.initialClinic
  const currency = clinic?.currency ?? 'XAF'
  const liveDetail = usePatientDetail(
    normalizedCode,
    liveQueryEnabled ? patientId : '',
  )
  const detail =
    liveDetail && liveDetail.patient
      ? liveDetail
      : optimisticPatient
        ? {
            patient: optimisticPatient,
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
  const [editOpen, setEditOpen] = useState(false)
  const [fallbackStaffId, setFallbackStaffId] = useState('')
  const draftCheckedForRef = useRef('')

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
  const effectiveStaffId = outletCtx?.activeStaffId || fallbackStaffId

  useEffect(() => {
    if (!normalizedCode || !effectiveStaffId || !patientId) return
    const key = `${effectiveStaffId}:${patientId}`
    if (draftCheckedForRef.current === key) return
    draftCheckedForRef.current = key
    let cancelled = false
    void readPersonDraft(
      normalizedCode,
      effectiveStaffId,
      `patients_detail:${patientId}`,
    ).then((draft) => {
      if (!cancelled && draft?.data?.open === true) {
        setEditOpen(true)
      }
    })
    return () => {
      cancelled = true
    }
  }, [normalizedCode, effectiveStaffId, patientId])

  const canUpdate = outletCtx?.activeStaffRoles
    ? roleAllowsAction(outletCtx.activeStaffRoles, 'patient.update')
    : true
  const canBill = outletCtx?.activeStaffRoles
    ? roleAllowsAction(outletCtx.activeStaffRoles, 'visit.open')
    : true

  const openVisitRow =
    detail?.visits.find((v) =>
      isVisitOpenForBilling(v.visit, new Date(), clinic?.time_zone),
    ) ?? null

  const handleOpenOrNewBill = () => {
    if (!clinic || !detail?.patient || !canBill) return
    if (openVisitRow) {
      void navigate(
        hospitalPath(normalizedCode, `cashier/bill/${openVisitRow.id}`),
      )
      return
    }
    const targetPatientId = detail.patient.id
    void runBillingLocked(async () => {
      const existing = await findLatestOpenVisitForPatient(
        normalizedCode,
        targetPatientId,
        clinic.time_zone,
      )
      if (existing) {
        void navigate(
          hospitalPath(normalizedCode, `cashier/bill/${existing.id}`),
        )
        return
      }
      const newVisitId = crypto.randomUUID()
      void navigate(
        hospitalPath(normalizedCode, `cashier/bill/${newVisitId}`),
        {
          state: {
            pendingVisit: {
              patient_id: targetPatientId,
              is_walk_in: false,
              buyer_name: null,
              is_emergency: false,
            },
          },
        },
      )
    })
  }

  useEffect(() => {
    if (!canBill) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault()
        handleOpenOrNewBill()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  const visitColumns: DataTableColumn<PatientDetailVisitRow>[] = useMemo(
    () => [
      {
        key: 'date',
        header: t('patients:colDate'),
        render: (row) =>
          formatDate(row.visit.opened_at, i18n.language, clinic?.time_zone),
      },
      {
        key: 'bill',
        header: t('patients:colBill'),
        render: (row) => row.visit.visit_number,
      },
      {
        key: 'total',
        header: t('patients:colTotal'),
        align: 'right',
        render: (row) => (
          <Money
            amount={row.summary.total}
            currency={currency}
            locale={i18n.language}
          />
        ),
      },
      {
        key: 'paid',
        header: t('patients:colPaid'),
        align: 'right',
        render: (row) => (
          <Money
            amount={row.summary.paid}
            currency={currency}
            locale={i18n.language}
          />
        ),
      },
      {
        key: 'balance',
        header: t('patients:colBalance'),
        align: 'right',
        render: (row) => (
          <Money
            amount={row.summary.balance}
            currency={currency}
            locale={i18n.language}
          />
        ),
      },
      {
        key: 'status',
        header: t('patients:columnStatus'),
        render: (row) => {
          const s = row.summary.status
          const tone = s === 'paid' ? 'ok' : s === 'credit' ? 'info' : 'warn'
          const label =
            s === 'paid'
              ? t('patients:visitStatusPaid')
              : s === 'part_paid'
                ? t('patients:visitStatusPartPaid')
                : s === 'credit'
                  ? t('patients:visitStatusCredit')
                  : t('patients:visitStatusUnpaid')
          return <Status tone={tone} label={label} />
        },
      },
    ],
    [t, i18n.language, currency],
  )

  const paymentColumns: DataTableColumn<PatientDetailPaymentRow>[] = useMemo(
    () => [
      {
        key: 'date',
        header: t('patients:colDate'),
        render: (row) => {
          const ts = row.payment.taken_at ?? row.payment.created_at
          return `${formatDate(ts, i18n.language, clinic?.time_zone)}, ${formatTime(ts, i18n.language, clinic?.time_zone)}`
        },
      },
      {
        key: 'receipt',
        header: t('patients:colReceipt'),
        render: (row) => row.payment.receipt_number,
      },
      {
        key: 'method',
        header: t('patients:colPaidWith'),
        render: (row) =>
          t(`patients:paymentMethods.${row.payment.method}`, {
            defaultValue: row.payment.method,
          }),
      },
      {
        key: 'amount',
        header: t('patients:colAmount'),
        align: 'right',
        render: (row) => (
          <Money
            amount={row.payment.amount}
            currency={currency}
            locale={i18n.language}
          />
        ),
      },
      {
        key: 'cashier',
        header: t('patients:colCashier'),
        render: (row) => row.cashierName,
      },
    ],
    [t, i18n.language, clinic?.time_zone, currency],
  )

  if (!detail) {
    return <LoadingRows rows={6} />
  }

  if (!detail.patient) {
    return (
      <WorkPage
        title={t('patients:patientNotFoundTitle')}
        panel={
          <SidePanel
            title={t('patients:detailsHeading')}
            actions={
              <Button
                type="button"
                variant="main"
                size="lg"
                onClick={() =>
                  void navigate(hospitalPath(normalizedCode, 'patients'))
                }
              >
                {t('patients:backToPatients')}
              </Button>
            }
          />
        }
      >
        <EmptyState
          title={t('patients:patientNotFoundTitle')}
          body={t('patients:patientNotFoundBody')}
        />
      </WorkPage>
    )
  }

  const p = detail.patient
  const age = ageFromBirthDate(p.birth_date, new Date(), clinic?.time_zone)
  const ageText = age
    ? age.unit === 'months'
      ? t('patients:ageMonths', { count: age.value })
      : t('patients:ageYears', { count: age.value })
    : t('patients:notGiven')

  const sexText =
    p.is_unknown_patient || p.sex === 'unknown'
      ? t('patients:notGiven')
      : p.sex === 'female'
        ? t('patients:sexFemale')
        : t('patients:sexMale')

  const facts: SidePanelFact[] = [
    { label: t('patients:colSex'), value: sexText },
    { label: t('patients:colAge'), value: ageText },
    { label: t('patients:colPhone'), value: p.phone || t('patients:notGiven') },
    {
      label: t('patients:addressLabel'),
      value: p.address || t('patients:notGiven'),
    },
    {
      label: t('patients:nextOfKinLabel'),
      value: p.next_of_kin || t('patients:notGiven'),
    },
  ]

  const admittedDetail = [detail.admittedRoomName, detail.admittedBedLabel]
    .filter(Boolean)
    .join(', ')

  const titleSubtitle = (
    <div className="flex flex-wrap items-center gap-2">
      <span>{p.patient_number}</span>
      {admittedDetail ? (
        <Status
          tone="ok"
          label={t('patients:admittedBadgeDetail', { detail: admittedDetail })}
        />
      ) : null}
      {detail.isPending ? (
        <Status tone="warn" label={t('patients:statusWaiting')} />
      ) : detail.isRejected ? (
        <Status tone="bad" label={t('patients:statusNotSaved')} />
      ) : null}
    </div>
  )

  return (
    <>
      <WorkPage
        title={
          p.is_unknown_patient ? t('patients:unknownPatient') : p.full_name
        }
        subtitle={titleSubtitle}
        notice={
          p.is_unknown_patient ? (
            <Notice tone="info" title={t('patients:unknownPatientNotice')} />
          ) : undefined
        }
        panel={
          <SidePanel
            title={t('patients:detailsHeading')}
            facts={facts}
            amountLabel={t('patients:totalOwed')}
            amountValue={
              <Money
                amount={detail.totalOwed}
                currency={currency}
                locale={i18n.language}
                showCurrency
                size="balance"
              />
            }
            actions={
              <div className="flex flex-col gap-2">
                {canBill ? (
                  <Button
                    type="button"
                    variant="main"
                    size="lg"
                    shortcut="F2"
                    loading={billingBusy}
                    onClick={handleOpenOrNewBill}
                  >
                    {openVisitRow
                      ? t('cashier:openBill')
                      : t('cashier:newBill')}
                  </Button>
                ) : null}
                {canUpdate ? (
                  <Button
                    type="button"
                    variant="other"
                    size="lg"
                    onClick={() => setEditOpen(true)}
                  >
                    {t('patients:editDetails')}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="other"
                  onClick={() =>
                    void navigate(hospitalPath(normalizedCode, 'patients'))
                  }
                >
                  {t('patients:backToPatients')}
                </Button>
              </div>
            }
          >
            <HelpText>
              {detail.unpaidVisitCount > 0
                ? t('patients:fromVisits', { count: detail.unpaidVisitCount })
                : t('patients:nothingOwed')}
            </HelpText>
          </SidePanel>
        }
      >
        <div className="flex flex-col gap-4">
          <SectionCard title={t('patients:visitsHeading')}>
            <DataTable
              columns={visitColumns}
              rows={detail.visits}
              onRowOpen={(row) =>
                void navigate(
                  hospitalPath(normalizedCode, `cashier/bill/${row.id}`),
                )
              }
              empty={<HelpText>{t('patients:noVisitsBody')}</HelpText>}
            />
          </SectionCard>
          <SectionCard title={t('patients:paymentsHeading')}>
            <DataTable
              columns={paymentColumns}
              rows={detail.payments}
              empty={<HelpText>{t('patients:noPaymentsBody')}</HelpText>}
            />
          </SectionCard>
        </div>
      </WorkPage>

      {clinic && editOpen ? (
        <EditPatientDialog
          key={p.id}
          open={editOpen}
          onOpenChange={(nextOpen) => {
            setEditOpen(nextOpen)
            if (!nextOpen && effectiveStaffId) {
              void clearPersonDraft(
                normalizedCode,
                effectiveStaffId,
                `patients_detail:${p.id}`,
              )
            }
          }}
          hospitalCode={normalizedCode}
          clinicId={clinic.id}
          clinicTimeZone={clinic.time_zone}
          staffId={effectiveStaffId || undefined}
          patient={p}
          onSaved={() => {
            appFeedback.showToast({ message: t('patients:savedToast') })
          }}
        />
      ) : null}
    </>
  )
}
