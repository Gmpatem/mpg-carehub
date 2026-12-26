import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useLocation,
  useNavigate,
  useOutletContext,
  useParams,
} from 'react-router'
import { RowList, RowListItem } from '@/components/shared/RowList'
import { Status } from '@/components/shared/Status'
import { ToneArea } from '@/components/shared/ToneArea'
import { Workspace, WorkspacePanel } from '@/components/shared/Workspace'
import {
  ActionLink,
  RecordTitle,
  SharedIcon,
  UnderlineTabs,
  WsEmptyBox,
  WsIconButton,
  WsSearchInput,
  WsTable,
  WsTableCell,
  WsTableRow,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { findLatestOpenVisitForPatient } from '@/db/cashier'
import { getHospitalDb } from '@/db/database'
import { useHospitalRecord } from '@/db/hospital'
import {
  PATIENTS_PAGE_SIZE,
  usePatientDetail,
  usePatientsPageList,
} from '@/db/patients'
import type { ClinicRecord, PatientRecord } from '@/db/types'
import { EditPatientDialog } from '@/features/patients/EditPatientDialog'
import { useAppHeader } from '@/lib/appHeaderContext'
import { formatDate, formatInteger, formatTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { isVisitOpenForBilling } from '@/rules/cashier'
import { ageFromBirthDate } from '@/rules/patients'
import { roleAllowsAction } from '@/rules/permissions'

interface PatientsOutletContext {
  activeStaffId?: string
  activeStaffRoles?: readonly string[]
}

export function PatientsWorkspace() {
  const { code = '', patientId: routePatientId = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['patients', 'cashier', 'common'])
  const lang: 'en' | 'fr' = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const location = useLocation()
  const navState = location.state as {
    initialPatient?: PatientRecord
    initialClinic?: ClinicRecord
  } | null
  const { setHeader } = useAppHeader()
  const outletCtx = useOutletContext<PatientsOutletContext | undefined>()
  const { submitting: billingBusy, runLocked: runBillingLocked } =
    useSubmitLock()

  const clinic = useHospitalRecord(normalizedCode)
  const currency = clinic?.currency ?? 'XAF'
  const timeZone = clinic?.time_zone ?? null
  const canCreate = outletCtx?.activeStaffRoles
    ? roleAllowsAction(outletCtx.activeStaffRoles, 'patient.update')
    : true
  const canBill = outletCtx?.activeStaffRoles
    ? roleAllowsAction(outletCtx.activeStaffRoles, 'visit.open')
    : true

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
  const [pinnedAnchorId, setPinnedAnchorId] = useState<string | null>(null)
  const [highlightedIds, setHighlightedIds] = useState<Set<string>>(
    () => new Set(),
  )
  const [detailTab, setDetailTab] = useState<'visits' | 'payments'>('visits')
  const [editOpen, setEditOpen] = useState(false)
  const [isPhoneWidth, setIsPhoneWidth] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 900 : false,
  )
  useEffect(() => {
    const onResize = () => setIsPhoneWidth(window.innerWidth < 900)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const snapshot = usePatientsPageList(normalizedCode, query, limit)
  const liveDetail = usePatientDetail(normalizedCode, routePatientId)
  const optimisticPatient =
    navState?.initialPatient && navState.initialPatient.id === routePatientId
      ? navState.initialPatient
      : undefined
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
  const listBodyRef = useRef<HTMLDivElement>(null)

  const openNewPatient = useCallback(
    (initialName?: string) => {
      void navigate(hospitalPath(normalizedCode, 'patients/new'), {
        state: initialName ? { initialName } : undefined,
      })
    },
    [navigate, normalizedCode],
  )

  useEffect(() => {
    if (!canCreate) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F2' && !e.repeat) {
        e.preventDefault()
        openNewPatient()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canCreate, openNewPatient])

  useEffect(() => {
    setHeader({
      title: t('patients:title'),
      flush: true,
      actions: canCreate ? (
        <Button
          type="button"
          variant="main"
          size="sm"
          shortcut="F2"
          onClick={() => openNewPatient()}
        >
          <SharedIcon name="plus" />
          <span>{t('patients:newPatient')}</span>
        </Button>
      ) : undefined,
    })
  }, [setHeader, t, canCreate, openNewPatient])

  const cleanQuery = query.trim()
  const anchorIndex = useMemo(() => {
    if (cleanQuery || !pinnedAnchorId || !snapshot) return -1
    return snapshot.rows.findIndex((r) => r.id === pinnedAnchorId)
  }, [cleanQuery, pinnedAnchorId, snapshot])

  const heldNewCount = anchorIndex > 0 ? anchorIndex : 0
  const displayedRows = useMemo(() => {
    if (!snapshot) return []
    return heldNewCount > 0 ? snapshot.rows.slice(heldNewCount) : snapshot.rows
  }, [snapshot, heldNewCount])

  useEffect(() => {
    if (highlightedIds.size === 0) return
    const timer = window.setTimeout(() => setHighlightedIds(new Set()), 2000)
    return () => window.clearTimeout(timer)
  }, [highlightedIds])

  const formatAge = (birthDate: string | null) => {
    const age = ageFromBirthDate(birthDate, new Date(), timeZone)
    if (!age) return ''
    return age.unit === 'months'
      ? t('patients:ageMonths', { count: age.value })
      : t('patients:ageYears', { count: age.value })
  }

  const sexAgeLine = (row: PatientRecord) => {
    if (row.is_unknown_patient) return '—'
    const sex =
      row.sex === 'female'
        ? t('patients:sexFemale')
        : row.sex === 'male'
          ? t('patients:sexMale')
          : ''
    const age = formatAge(row.birth_date)
    return [sex, age].filter(Boolean).join(' · ') || '—'
  }

  const fmt = (v: number) => formatMoney(v, currency, lang, true)
  const fmtPlain = (v: number) => formatMoney(v, currency, lang, false)

  const openBillForPatient = (patientId: string) => {
    if (!clinic || !canBill) return
    const existingOpen = detail?.visits.find((v) =>
      isVisitOpenForBilling(v.visit, new Date(), timeZone),
    )
    if (existingOpen && detail?.patient?.id === patientId) {
      void navigate(
        hospitalPath(normalizedCode, `cashier/bill/${existingOpen.id}`),
      )
      return
    }
    void runBillingLocked(async () => {
      const existing = await findLatestOpenVisitForPatient(
        normalizedCode,
        patientId,
        timeZone,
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
              patient_id: patientId,
              is_walk_in: false,
              buyer_name: null,
              is_emergency: false,
            },
          },
        },
      )
    })
  }

  const hasOpenRecord = Boolean(routePatientId)
  const showList = !isPhoneWidth || !hasOpenRecord
  const showRecord = hasOpenRecord

  const loadedCount = displayedRows.length
  const totalCount = snapshot?.totalCount ?? 0
  const footerRight = cleanQuery
    ? t('patients:ws.loadedCount', { loaded: loadedCount })
    : totalCount > loadedCount
      ? t('patients:ws.loadedOfTotal', {
          loaded: formatInteger(loadedCount, lang),
          total: formatInteger(totalCount, lang),
        })
      : t('patients:ws.loadedCount', {
          loaded: formatInteger(loadedCount, lang),
        })

  const openVisitRow = detail?.visits.find((v) =>
    isVisitOpenForBilling(v.visit, new Date(), timeZone),
  )

  return (
    <>
      <Workspace ariaLabel={t('patients:title')}>
        {showList ? (
          <WorkspacePanel
            dividerRight={hasOpenRecord}
            ariaLabel={t('patients:title')}
            className={
              hasOpenRecord
                ? 'w-full shrink-0 lg:w-ws-patients-narrow'
                : 'min-w-0 flex-1'
            }
            headClassName="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
            footClassName="flex items-center justify-between gap-2 px-4 py-2.5"
            bodyRef={listBodyRef}
            onBodyScroll={(e) => {
              if (
                e.currentTarget.scrollTop > 0 &&
                !cleanQuery &&
                !pinnedAnchorId &&
                snapshot?.rows[0]
              ) {
                setPinnedAnchorId(snapshot.rows[0].id)
              } else if (e.currentTarget.scrollTop === 0) {
                setPinnedAnchorId(null)
              }
            }}
            head={
              <>
                <WsSearchInput
                  value={query}
                  ariaLabel={t('patients:findPatientLabel')}
                  placeholder={t('patients:findPatientPlaceholder')}
                  clearLabel={t('common:actions.close')}
                  onChange={(val) => {
                    setQuery(val)
                    setPinnedAnchorId(null)
                    if (!val.trim()) setLimit(PATIENTS_PAGE_SIZE)
                  }}
                  onClear={() => setQuery('')}
                  onEscape={() => setQuery('')}
                  onEnter={() => {
                    if (snapshot && snapshot.rows.length === 1) {
                      void navigate(
                        hospitalPath(
                          normalizedCode,
                          `patients/${snapshot.rows[0]!.id}`,
                        ),
                      )
                    }
                  }}
                  className="w-full sm:w-80"
                />
                {!hasOpenRecord && snapshot ? (
                  <WsText size="table" tone="quiet" numeric>
                    {t('patients:patientCount', {
                      count: snapshot.totalCount,
                      formatParams: { count: {} },
                    }).replace(
                      String(snapshot.totalCount),
                      formatInteger(snapshot.totalCount, lang),
                    )}
                  </WsText>
                ) : null}
              </>
            }
            foot={
              <>
                <WsText size="label" tone="quiet">
                  {t('patients:ws.newestRegisteredFirst')}
                </WsText>
                <WsText size="label" tone="quiet" numeric>
                  {footerRight}
                </WsText>
              </>
            }
          >
            {heldNewCount > 0 ? (
              <div className="px-4 py-2">
                <ToneArea tone="main" compact>
                  <div className="flex items-center justify-between gap-2">
                    <WsText weight="semibold" tone="main">
                      {t('patients:ws.newPatientsArrived', {
                        count: heldNewCount,
                      })}
                    </WsText>
                    <ActionLink
                      onClick={() => {
                        if (snapshot) {
                          setHighlightedIds(
                            new Set(
                              snapshot.rows
                                .slice(0, heldNewCount)
                                .map((r) => r.id),
                            ),
                          )
                        }
                        setPinnedAnchorId(null)
                        if (listBodyRef.current) {
                          listBodyRef.current.scrollTop = 0
                        }
                      }}
                    >
                      {t('patients:ws.show')}
                    </ActionLink>
                  </div>
                </ToneArea>
              </div>
            ) : null}

            {!snapshot ? (
              <div className="px-4 py-8">
                <WsText tone="quiet">{'...'}</WsText>
              </div>
            ) : displayedRows.length === 0 ? (
              <div className="p-6">
                <WsEmptyBox>
                  <div className="flex flex-col items-center gap-3">
                    <WsText weight="semibold">
                      {cleanQuery
                        ? t('patients:nobodyMatches', { query: cleanQuery })
                        : t('patients:emptyTitle')}
                    </WsText>
                    <WsText size="label" tone="quiet">
                      {cleanQuery
                        ? t('patients:nobodyMatchesHint')
                        : t('patients:emptyBody')}
                    </WsText>
                    {cleanQuery && canCreate ? (
                      <Button
                        type="button"
                        variant="main"
                        onClick={() => openNewPatient(cleanQuery)}
                      >
                        {t('patients:registerNamed', { query: cleanQuery })}
                      </Button>
                    ) : null}
                  </div>
                </WsEmptyBox>
              </div>
            ) : hasOpenRecord ? (
              <RowList ariaLabel={t('patients:title')}>
                {displayedRows.map((row) => {
                  const bal = row.balance
                  const hasBalance = bal !== null
                  return (
                    <RowListItem
                      key={row.id}
                      tall
                      selected={routePatientId === row.id}
                      highlighted={highlightedIds.has(row.id)}
                      onClick={() =>
                        void navigate(
                          hospitalPath(normalizedCode, `patients/${row.id}`),
                        )
                      }
                    >
                      <div className="min-w-0 flex-1 flex flex-col">
                        <WsText
                          size="item"
                          weight={
                            row.patient.is_unknown_patient
                              ? 'normal'
                              : 'semibold'
                          }
                          truncate
                        >
                          {row.patient.is_unknown_patient
                            ? t('patients:unknownPatient')
                            : row.patient.full_name}
                        </WsText>
                        <WsText size="label" tone="quiet" truncate>
                          {row.patient.patient_number}
                          {!row.patient.is_unknown_patient
                            ? ` · ${sexAgeLine(row.patient)}`
                            : ''}
                        </WsText>
                      </div>
                      <WsText size="label" tone="quiet" numeric>
                        {row.lastVisitAt
                          ? formatDate(row.lastVisitAt, lang, timeZone)
                          : ''}
                      </WsText>
                      <WsText
                        size="item"
                        weight="semibold"
                        tone={hasBalance && bal > 0 ? 'debt' : 'quiet'}
                        numeric
                      >
                        {hasBalance ? fmtPlain(bal) : '—'}
                      </WsText>
                      <SharedIcon name="chevron-right" />
                    </RowListItem>
                  )
                })}
              </RowList>
            ) : (
              <WsTable
                columns={[
                  { key: 'patient', label: t('patients:colPatient') },
                  { key: 'number', label: t('patients:colNumber') },
                  {
                    key: 'sexAge',
                    label: `${t('patients:colSex')} / ${t('patients:colAge')}`,
                  },
                  { key: 'phone', label: t('patients:colPhone') },
                  { key: 'lastVisit', label: t('patients:colLastVisit') },
                  {
                    key: 'balance',
                    label: `${t('patients:colBalance')} (${currency})`,
                    align: 'right',
                  },
                ]}
              >
                {displayedRows.map((row) => {
                  const bal = row.balance
                  const hasBalance = bal !== null
                  return (
                    <WsTableRow key={row.id}>
                      <WsTableCell first>
                        <ActionLink
                          onClick={() =>
                            void navigate(
                              hospitalPath(
                                normalizedCode,
                                `patients/${row.id}`,
                              ),
                            )
                          }
                          tone="quiet"
                        >
                          <WsText
                            size="item"
                            weight={
                              row.patient.is_unknown_patient
                                ? 'normal'
                                : 'semibold'
                            }
                          >
                            {row.patient.is_unknown_patient
                              ? t('patients:unknownPatient')
                              : row.patient.full_name}
                          </WsText>
                        </ActionLink>
                      </WsTableCell>
                      <WsTableCell>
                        <WsText tone="quiet" numeric>
                          {row.patient.patient_number}
                        </WsText>
                      </WsTableCell>
                      <WsTableCell>
                        <WsText tone="quiet">{sexAgeLine(row.patient)}</WsText>
                      </WsTableCell>
                      <WsTableCell>
                        <WsText tone="quiet">{row.patient.phone || '—'}</WsText>
                      </WsTableCell>
                      <WsTableCell>
                        <WsText tone="quiet" numeric>
                          {row.lastVisitAt
                            ? formatDate(row.lastVisitAt, lang, timeZone)
                            : '—'}
                        </WsText>
                      </WsTableCell>
                      <WsTableCell align="right" last>
                        <div className="flex items-center justify-end gap-2">
                          <WsText
                            weight="semibold"
                            tone={hasBalance && bal > 0 ? 'debt' : 'quiet'}
                            numeric
                          >
                            {hasBalance ? fmtPlain(bal) : '—'}
                          </WsText>
                          <SharedIcon name="chevron-right" />
                        </div>
                      </WsTableCell>
                    </WsTableRow>
                  )
                })}
              </WsTable>
            )}

            {snapshot &&
            snapshot.totalCount > displayedRows.length &&
            !cleanQuery ? (
              <div className="flex justify-center p-4">
                <Button
                  type="button"
                  variant="other"
                  onClick={() => setLimit((l) => l + PATIENTS_PAGE_SIZE)}
                >
                  {t('common:actions.showMore')}
                </Button>
              </div>
            ) : null}
          </WorkspacePanel>
        ) : null}

        {showRecord ? (
          <WorkspacePanel
            ariaLabel={
              detail?.patient?.full_name ?? t('patients:detailsHeading')
            }
            className="min-w-0 flex-1"
            headClassName="flex items-start justify-between gap-3 px-5 py-4"
            bodyClassName="flex flex-col gap-4 px-5 py-4"
            footClassName="flex items-center justify-between gap-3 px-5 py-3"
            head={
              detail?.patient ? (
                <>
                  <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                    <RecordTitle>
                      {detail.patient.is_unknown_patient
                        ? t('patients:unknownPatient')
                        : detail.patient.full_name}
                    </RecordTitle>
                    <div className="flex flex-wrap items-center gap-2">
                      <WsText size="item" weight="bold" tone="main" numeric>
                        {detail.patient.patient_number}
                      </WsText>
                      {!detail.patient.is_unknown_patient ? (
                        <WsText tone="quiet">
                          · {sexAgeLine(detail.patient)}
                        </WsText>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {canCreate ? (
                      <Button
                        type="button"
                        variant="other"
                        size="sm"
                        onClick={() => setEditOpen(true)}
                      >
                        {t('patients:ws.editDetails')}
                      </Button>
                    ) : null}
                    <WsIconButton
                      icon="x"
                      bordered={false}
                      ariaLabel={t('common:actions.close')}
                      onClick={() =>
                        void navigate(hospitalPath(normalizedCode, 'patients'))
                      }
                    />
                  </div>
                </>
              ) : (
                <WsText tone="quiet">{'...'}</WsText>
              )
            }
            foot={
              detail?.patient ? (
                <>
                  <div className="flex flex-col">
                    {openVisitRow ? (
                      <>
                        <WsText size="label" tone="quiet">
                          {t('patients:ws.currentBill')}
                        </WsText>
                        <WsText weight="semibold" numeric>
                          {openVisitRow.visit.visit_number}
                        </WsText>
                      </>
                    ) : null}
                  </div>
                  {canBill ? (
                    <Button
                      type="button"
                      variant="main"
                      loading={billingBusy}
                      onClick={() => openBillForPatient(detail.patient!.id)}
                    >
                      {openVisitRow
                        ? t('patients:ws.openBill')
                        : t('patients:ws.newBill')}
                    </Button>
                  ) : null}
                </>
              ) : undefined
            }
          >
            {detail?.patient ? (
              <>
                {detail.admittedRoomName ? (
                  <div>
                    <Status
                      tone="ok"
                      label={t('patients:ws.admittedBadgeRoom', {
                        place: [
                          detail.admittedRoomName,
                          detail.admittedBedLabel,
                        ]
                          .filter(Boolean)
                          .join(', '),
                      })}
                    />
                  </div>
                ) : null}

                {detail.patient.is_unknown_patient ? (
                  <ToneArea tone="warn">
                    <div className="flex flex-col gap-0.5">
                      <WsText weight="semibold" tone="warn">
                        {t('patients:ws.identityNotConfirmed')}
                      </WsText>
                      <WsText size="label" tone="warn">
                        {t('patients:ws.identityNotConfirmedBody')}
                      </WsText>
                    </div>
                  </ToneArea>
                ) : (
                  <div className="grid grid-cols-3 gap-3">
                    <div className="flex flex-col">
                      <WsText size="label" tone="quiet">
                        {t('patients:colPhone')}
                      </WsText>
                      <WsText weight="semibold">
                        {detail.patient.phone || t('patients:ws.notProvided')}
                      </WsText>
                    </div>
                    <div className="flex flex-col">
                      <WsText size="label" tone="quiet">
                        {t('patients:ws.address')}
                      </WsText>
                      <WsText weight="semibold">
                        {detail.patient.address || t('patients:ws.notProvided')}
                      </WsText>
                    </div>
                    <div className="flex flex-col">
                      <WsText size="label" tone="quiet">
                        {t('patients:ws.nextOfKin')}
                      </WsText>
                      <WsText weight="semibold">
                        {detail.patient.next_of_kin ||
                          t('patients:ws.notProvided')}
                      </WsText>
                    </div>
                  </div>
                )}

                <ToneArea
                  tone={detail.totalOwed > 0 ? 'debt' : 'ok'}
                  label={t('patients:ws.totalOutstanding')}
                >
                  <div className="flex items-end justify-between gap-2">
                    <WsText
                      size="cash"
                      weight="bold"
                      tone={detail.totalOwed > 0 ? 'debt' : 'ok'}
                      numeric
                    >
                      {fmt(detail.totalOwed)}
                    </WsText>
                    {detail.totalOwed > 0 ? (
                      <div className="flex flex-col items-end">
                        <WsText size="label" tone="debt">
                          {t('patients:ws.unpaidVisitsCount', {
                            count: detail.unpaidVisitCount,
                          })}
                        </WsText>
                        <WsText size="label" tone="quiet">
                          {t('patients:ws.allVisits')}
                        </WsText>
                      </div>
                    ) : null}
                  </div>
                </ToneArea>

                {detail.patient.is_unknown_patient ? (
                  <WsText size="label" tone="quiet">
                    {t('patients:ws.linkExistingHint')}
                  </WsText>
                ) : null}

                <UnderlineTabs<'visits' | 'payments'>
                  ariaLabel={t('patients:detailsHeading')}
                  value={detailTab}
                  onChange={setDetailTab}
                  options={[
                    {
                      value: 'visits',
                      label: t('patients:ws.tabVisits'),
                      badge: detail.visits.length,
                    },
                    {
                      value: 'payments',
                      label: t('patients:ws.tabPayments'),
                      badge: detail.payments.length,
                    },
                  ]}
                />

                {detailTab === 'visits' ? (
                  detail.visits.length === 0 ? (
                    <WsEmptyBox>
                      <div className="flex flex-col items-center gap-1">
                        <WsText weight="semibold">
                          {t('patients:ws.noVisitsYet')}
                        </WsText>
                        <WsText size="label" tone="quiet">
                          {t('patients:ws.createBillToBegin')}
                        </WsText>
                      </div>
                    </WsEmptyBox>
                  ) : (
                    <WsTable
                      columns={[
                        { key: 'visit', label: t('patients:colBill') },
                        {
                          key: 'total',
                          label: t('patients:colTotal'),
                          align: 'right',
                        },
                        {
                          key: 'paid',
                          label: t('patients:colPaid'),
                          align: 'right',
                        },
                        {
                          key: 'balance',
                          label: t('patients:colBalance'),
                          align: 'right',
                        },
                        { key: 'status', label: t('patients:columnStatus') },
                      ]}
                    >
                      {detail.visits.map((v) => {
                        const s = v.summary.status
                        const tone =
                          s === 'paid'
                            ? 'ok'
                            : s === 'part_paid'
                              ? 'warn'
                              : s === 'credit'
                                ? 'info'
                                : 'unpaid'
                        const label =
                          s === 'paid'
                            ? t('patients:visitStatusPaid')
                            : s === 'part_paid'
                              ? t('patients:visitStatusPartPaid')
                              : s === 'credit'
                                ? t('patients:visitStatusCredit')
                                : t('patients:visitStatusUnpaid')
                        return (
                          <WsTableRow key={v.id}>
                            <WsTableCell first>
                              <div className="flex flex-col">
                                <ActionLink
                                  onClick={() =>
                                    void navigate(
                                      hospitalPath(
                                        normalizedCode,
                                        `cashier/bill/${v.id}`,
                                      ),
                                    )
                                  }
                                >
                                  {v.visit.visit_number}
                                </ActionLink>
                                <WsText size="label" tone="quiet" numeric>
                                  {formatDate(
                                    v.visit.opened_at,
                                    lang,
                                    timeZone,
                                  )}
                                </WsText>
                              </div>
                            </WsTableCell>
                            <WsTableCell align="right">
                              <WsText numeric>
                                {fmtPlain(v.summary.total)}
                              </WsText>
                            </WsTableCell>
                            <WsTableCell align="right">
                              <WsText numeric>
                                {fmtPlain(v.summary.paid)}
                              </WsText>
                            </WsTableCell>
                            <WsTableCell align="right">
                              <WsText
                                weight="semibold"
                                tone={v.summary.balance > 0 ? 'debt' : 'quiet'}
                                numeric
                              >
                                {fmtPlain(v.summary.balance)}
                              </WsText>
                            </WsTableCell>
                            <WsTableCell last>
                              <Status tone={tone} label={label} />
                            </WsTableCell>
                          </WsTableRow>
                        )
                      })}
                    </WsTable>
                  )
                ) : detail.payments.length === 0 ? (
                  <WsEmptyBox>{t('cashier:bill.noPayments')}</WsEmptyBox>
                ) : (
                  <WsTable
                    columns={[
                      { key: 'receipt', label: t('patients:colReceipt') },
                      { key: 'date', label: t('patients:colDate') },
                      { key: 'method', label: t('patients:colPaidWith') },
                      {
                        key: 'amount',
                        label: t('patients:colAmount'),
                        align: 'right',
                      },
                    ]}
                  >
                    {detail.payments.map((row) => {
                      const ts = row.payment.taken_at ?? row.payment.created_at
                      return (
                        <WsTableRow key={row.id}>
                          <WsTableCell first>
                            <WsText weight="semibold" numeric>
                              {row.payment.receipt_number}
                            </WsText>
                          </WsTableCell>
                          <WsTableCell>
                            <WsText size="label" tone="quiet" numeric>
                              {formatDate(ts, lang, timeZone)}{' '}
                              {formatTime(ts, lang, timeZone)}
                            </WsText>
                          </WsTableCell>
                          <WsTableCell>
                            <WsText>
                              {t(
                                `patients:paymentMethods.${row.payment.method}`,
                                { defaultValue: row.payment.method },
                              )}
                            </WsText>
                          </WsTableCell>
                          <WsTableCell align="right" last>
                            <WsText weight="semibold" numeric>
                              {fmtPlain(row.payment.amount)}
                            </WsText>
                          </WsTableCell>
                        </WsTableRow>
                      )
                    })}
                  </WsTable>
                )}

                <WsText size="label" tone="quiet">
                  {t('patients:ws.amountsIn', { currency })}
                </WsText>
              </>
            ) : null}
          </WorkspacePanel>
        ) : null}
      </Workspace>

      {detail?.patient && clinic ? (
        <EditPatientDialog
          open={editOpen}
          onOpenChange={setEditOpen}
          hospitalCode={normalizedCode}
          clinicId={clinic.id}
          clinicTimeZone={clinic.time_zone}
          staffId={staffId}
          patient={detail.patient}
          onSaved={() => setEditOpen(false)}
        />
      ) : null}
    </>
  )
}
