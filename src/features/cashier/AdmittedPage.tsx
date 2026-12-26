import { Suspense, lazy, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Route,
  Routes,
  useNavigate,
  useOutletContext,
  useParams,
} from 'react-router'
import { PrintPortal } from '@/components/shared/paper/PrintHost'
import { ReceiptPaper } from '@/components/shared/paper/ReceiptPaper'
import { RowList, RowListItem } from '@/components/shared/RowList'
import { Status } from '@/components/shared/Status'
import { ToneArea } from '@/components/shared/ToneArea'
import { Workspace, WorkspacePanel } from '@/components/shared/Workspace'
import {
  ActionLink,
  RecordTitle,
  SharedIcon,
  SubHeading,
  UnderlineTabs,
  WsEmptyBox,
  WsIconButton,
  WsMoreMenu,
  WsQuickChip,
  WsSearchInput,
  WsTable,
  WsTableCell,
  WsTableRow,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import {
  useAdmittedList,
  useRoomServices,
  useVisitBedStays,
  type AdmittedListRow,
} from '@/db/admission'
import {
  readBillSnapshotForPrint,
  useBillDetail,
  type PrintBillSnapshot,
} from '@/db/cashier'
import { getHospitalDb } from '@/db/database'
import { useHospitalRecord } from '@/db/hospital'
import { ChangeBedDialog } from '@/features/cashier/ChangeBedDialog'
import { UndoDischargePopup } from '@/features/cashier/UndoDischargePopup'
import { useI18nNamespaces } from '@/i18n'
import { useAppHeader } from '@/lib/appHeaderContext'
import { formatDate, formatTime, todayIsoDateInTimeZone } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { useSubmitLock } from '@/lib/useSubmitLock'
import type { RoomChargeRule } from '@/rules/admission'
import { changeBedOp, undoDischargeOp } from '@/sync/admissionApply'

const LazyAdmitSelectPatientPopup = lazy(() =>
  import('@/features/cashier/AdmitSelectPatientPopup').then((m) => ({
    default: m.AdmitSelectPatientPopup,
  })),
)

const MAX_INLINE_ROOM_TABS = 4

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
  const { code = '', visitId: routeVisitId = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['patients', 'cashier', 'common'])
  const lang: 'en' | 'fr' = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const { setHeader } = useAppHeader()
  const outletCtx = useOutletContext<
    | {
        activeStaffId?: string
        activeStaffName?: string
        activeStaffRoles?: readonly string[]
        activeDeviceId?: string
      }
    | undefined
  >()

  const clinic = useHospitalRecord(normalizedCode)
  const clinicId = clinic?.id ?? ''
  const currency = clinic?.currency ?? 'XAF'
  const timeZone = clinic?.time_zone ?? null
  const rule = (clinic?.room_charge_rule ?? 'per_night') as RoomChargeRule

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
  const staffName = outletCtx?.activeStaffName ?? ''

  const roles = outletCtx?.activeStaffRoles ?? []
  const isCashier =
    roles.length === 0 || roles.includes('cashier') || roles.includes('admin')
  const isPharmacist = roles.includes('pharmacist')
  const pharmOnly = isPharmacist && !isCashier

  const rooms = useRoomServices(normalizedCode, clinicId)
  const { rows, dischargedTodayCount, loading } = useAdmittedList(
    normalizedCode,
    clinicId,
    rule,
    timeZone,
  )

  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<string>('all')
  const [recordTab, setRecordTab] = useState<'items' | 'day'>('items')
  const [admitSelectOpen, setAdmitSelectOpen] = useState(false)
  const [changeBedOpen, setChangeBedOpen] = useState(false)
  const [undoDischargeOpen, setUndoDischargeOpen] = useState(false)
  const [printSnap, setPrintSnap] = useState<{
    snap: PrintBillSnapshot
    key: number
  } | null>(null)
  const { submitting, runLocked } = useSubmitLock()

  useEffect(() => {
    setHeader({
      title: t('patients:admittedTitle'),
      flush: true,
      actions: !pharmOnly ? (
        <Button
          type="button"
          variant="main"
          size="sm"
          onClick={() => setAdmitSelectOpen(true)}
        >
          <SharedIcon name="plus" />
          <span>{t('patients:admittedWs.admitPatient')}</span>
        </Button>
      ) : undefined,
    })
  }, [setHeader, t, pharmOnly])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rows.filter((r) => {
      if (filter === 'discharged') {
        if (!r.isDischargedToday) return false
      } else if (filter === 'all') {
        if (r.isDischargedToday) return false
      } else {
        if (r.isDischargedToday || r.roomServiceId !== filter) return false
      }
      if (q) {
        const hay = [
          r.patient?.full_name ?? '',
          r.patient?.patient_number ?? '',
          r.visit.visit_number,
          r.bedLabel,
          r.roomName,
        ]
          .join(' ')
          .toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [rows, filter, query])

  const activeCount = rows.filter((r) => !r.isDischargedToday).length
  const visibleRooms = rooms.slice(0, MAX_INLINE_ROOM_TABS)
  const overflowRooms = rooms.slice(MAX_INLINE_ROOM_TABS)

  const selectedRow: AdmittedListRow | null = routeVisitId
    ? (rows.find((r) => r.id === routeVisitId) ?? null)
    : null
  const { data: selectedDetail } = useBillDetail(
    normalizedCode,
    clinicId,
    !pharmOnly && routeVisitId ? routeVisitId : null,
  )
  const selectedBedData = useVisitBedStays(
    normalizedCode,
    !pharmOnly && routeVisitId ? routeVisitId : '',
  )
  const activeBedStay = (selectedBedData?.stays ?? [])
    .filter((b) => b.ended_at === null)
    .sort((a, b) => b.started_at.localeCompare(a.started_at))[0]

  const fmt = (v: number) => formatMoney(v, currency, lang, true)
  const fmtPlain = (v: number) => formatMoney(v, currency, lang, false)

  const openRow = (visitId: string) => {
    if (pharmOnly) {
      void navigate(
        hospitalPath(normalizedCode, `pharmacy/dispense/${visitId}`),
      )
      return
    }
    void navigate(hospitalPath(normalizedCode, `admitted/${visitId}`))
  }

  const handlePrintFinalBill = (visitId: string) => {
    void readBillSnapshotForPrint(normalizedCode, visitId).then((snap) => {
      if (snap) setPrintSnap({ snap, key: Date.now() })
    })
  }

  const hasRecord = !pharmOnly && Boolean(routeVisitId)

  const filterBar = (
    <div className="flex flex-wrap items-center gap-2">
      <WsSearchInput
        value={query}
        ariaLabel={t('patients:admission.searchLabel')}
        placeholder={t('patients:admittedWs.searchPlaceholder')}
        clearLabel={t('common:actions.close')}
        onChange={setQuery}
        onClear={() => setQuery('')}
        onEscape={() => setQuery('')}
        className="w-full sm:w-72"
      />
      <div className="flex flex-wrap items-center gap-1.5">
        <WsQuickChip
          label={`${t('patients:admittedWs.allAdmitted')} ${activeCount}`}
          onClick={() => setFilter('all')}
        />
        {visibleRooms.map((rm) => {
          const cnt = rows.filter(
            (r) => !r.isDischargedToday && r.roomServiceId === rm.id,
          ).length
          return (
            <WsQuickChip
              key={rm.id}
              label={`${rm.name} ${cnt}`}
              onClick={() => setFilter(rm.id)}
            />
          )
        })}
        {overflowRooms.length > 0 ? (
          <WsMoreMenu
            ariaLabel={t('patients:admittedWs.moreRooms')}
            items={overflowRooms.map((rm) => ({
              label: rm.name,
              onSelect: () => setFilter(rm.id),
            }))}
          />
        ) : null}
        {!pharmOnly ? (
          <WsQuickChip
            label={`${t('patients:admittedWs.dischargedToday')} ${dischargedTodayCount}`}
            onClick={() => setFilter('discharged')}
          />
        ) : null}
      </div>
    </div>
  )

  return (
    <>
      <Workspace ariaLabel={t('patients:admittedTitle')}>
        <WorkspacePanel
          dividerRight={hasRecord}
          ariaLabel={t('patients:admittedTitle')}
          className={
            hasRecord
              ? 'hidden w-full shrink-0 lg:flex lg:w-ws-patients-narrow'
              : 'min-w-0 flex-1'
          }
          headClassName="px-4 py-3"
          footClassName="flex items-center justify-between gap-2 px-4 py-2.5"
          head={filterBar}
          foot={
            <>
              <WsText size="label" tone="quiet">
                {filter === 'discharged'
                  ? t('patients:admittedWs.dischargedCount', {
                      count: dischargedTodayCount,
                    })
                  : t('patients:admittedWs.admittedCount', {
                      count: activeCount,
                    })}
              </WsText>
              {!pharmOnly ? (
                <WsText size="label" tone="quiet">
                  {filter === 'discharged'
                    ? t('patients:admittedWs.finalBalances', { currency })
                    : t('patients:admittedWs.roomChargesToDate')}
                </WsText>
              ) : null}
            </>
          }
        >
          {loading ? (
            <div className="p-4">
              <WsText tone="quiet">{'...'}</WsText>
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-6">
              <WsEmptyBox>
                <div className="flex flex-col items-center gap-1">
                  <WsText weight="semibold">
                    {t('patients:admittedEmptyTitle')}
                  </WsText>
                  <WsText size="label" tone="quiet">
                    {t('patients:admittedEmptyBody')}
                  </WsText>
                </div>
              </WsEmptyBox>
            </div>
          ) : hasRecord ? (
            <RowList ariaLabel={t('patients:admittedTitle')}>
              {filtered.map((row) => (
                <RowListItem
                  key={row.id}
                  tall
                  selected={routeVisitId === row.id}
                  onClick={() => openRow(row.id)}
                >
                  <div className="min-w-0 flex-1 flex flex-col">
                    <WsText size="item" weight="semibold" truncate>
                      {row.patient?.full_name || row.visit.visit_number}
                    </WsText>
                    <WsText size="label" tone="quiet" truncate>
                      {[row.patient?.patient_number, row.visit.visit_number]
                        .filter(Boolean)
                        .join(' · ')}
                    </WsText>
                  </div>
                  <div className="flex shrink-0 flex-col items-end">
                    <WsText size="label">{row.roomName}</WsText>
                    <WsText size="label" tone="quiet">
                      {row.bedLabel}
                    </WsText>
                  </div>
                  <WsText
                    size="item"
                    weight="semibold"
                    tone={
                      row.liveBalance < 0
                        ? 'ok'
                        : row.liveBalance > 0
                          ? 'debt'
                          : 'quiet'
                    }
                    numeric
                  >
                    {row.liveBalance < 0
                      ? t('patients:admittedWs.creditAmount', {
                          amount: fmtPlain(Math.abs(row.liveBalance)),
                        })
                      : fmtPlain(row.liveBalance)}
                  </WsText>
                  <SharedIcon name="chevron-right" />
                </RowListItem>
              ))}
            </RowList>
          ) : (
            <WsTable
              columns={
                pharmOnly
                  ? [
                      {
                        key: 'patient',
                        label: t('patients:admission.columns.patient'),
                      },
                      {
                        key: 'room',
                        label: t('patients:admission.columns.roomAndBed'),
                      },
                      {
                        key: 'since',
                        label: t('patients:admission.columns.since'),
                      },
                      {
                        key: 'drugs',
                        label: t('patients:admission.columns.drugsToGive'),
                        align: 'right',
                      },
                    ]
                  : [
                      {
                        key: 'patient',
                        label: t('patients:admission.columns.patient'),
                      },
                      {
                        key: 'room',
                        label: t('patients:admission.columns.roomAndBed'),
                      },
                      {
                        key: 'since',
                        label: t('patients:admission.columns.since'),
                      },
                      {
                        key: 'units',
                        label:
                          rule === 'per_day'
                            ? t('patients:admission.columns.days')
                            : t('patients:admission.columns.nights'),
                        align: 'right',
                      },
                      {
                        key: 'total',
                        label: `${t('patients:admission.columns.total')} (${currency})`,
                        align: 'right',
                      },
                      {
                        key: 'paid',
                        label: t('patients:admission.columns.paid'),
                        align: 'right',
                      },
                      {
                        key: 'balance',
                        label: t('patients:admission.columns.balance'),
                        align: 'right',
                      },
                    ]
              }
            >
              {filtered.map((row) => (
                <WsTableRow key={row.id}>
                  <WsTableCell first>
                    <div className="flex flex-col">
                      <ActionLink onClick={() => openRow(row.id)}>
                        {row.patient?.full_name || row.visit.visit_number}
                      </ActionLink>
                      <WsText size="label" tone="quiet" numeric>
                        {[row.patient?.patient_number, row.visit.visit_number]
                          .filter(Boolean)
                          .join(' · ')}
                      </WsText>
                    </div>
                  </WsTableCell>
                  <WsTableCell>
                    <div className="flex flex-col">
                      <WsText>{row.roomName}</WsText>
                      <WsText size="label" tone="quiet">
                        {row.bedLabel}
                      </WsText>
                    </div>
                  </WsTableCell>
                  <WsTableCell>
                    <WsText tone="quiet" numeric>
                      {formatDate(row.visit.admitted_at, lang, timeZone)}
                    </WsText>
                  </WsTableCell>
                  {pharmOnly ? (
                    <WsTableCell align="right" last>
                      <WsText weight="semibold" numeric>
                        {row.drugsToGive}
                      </WsText>
                    </WsTableCell>
                  ) : (
                    <>
                      <WsTableCell align="right">
                        <WsText numeric>
                          {row.roomSoFar?.totalUnits ?? '—'}
                        </WsText>
                      </WsTableCell>
                      <WsTableCell align="right">
                        <WsText numeric>{fmtPlain(row.liveTotal)}</WsText>
                      </WsTableCell>
                      <WsTableCell align="right">
                        <WsText tone="quiet" numeric>
                          {fmtPlain(row.paid)}
                        </WsText>
                      </WsTableCell>
                      <WsTableCell align="right" last>
                        <div className="flex items-center justify-end gap-2">
                          <WsText
                            weight="semibold"
                            tone={
                              row.liveBalance < 0
                                ? 'ok'
                                : row.liveBalance > 0
                                  ? 'debt'
                                  : 'quiet'
                            }
                            numeric
                          >
                            {row.liveBalance < 0
                              ? t('patients:admittedWs.creditAmount', {
                                  amount: fmtPlain(Math.abs(row.liveBalance)),
                                })
                              : fmtPlain(row.liveBalance)}
                          </WsText>
                          <SharedIcon name="chevron-right" />
                        </div>
                      </WsTableCell>
                    </>
                  )}
                </WsTableRow>
              ))}
            </WsTable>
          )}
        </WorkspacePanel>

        {hasRecord && selectedRow ? (
          <WorkspacePanel
            ariaLabel={
              selectedRow.patient?.full_name ?? selectedRow.visit.visit_number
            }
            className="min-w-0 flex-1"
            headClassName="flex items-start justify-between gap-3 px-5 py-4"
            bodyClassName="flex flex-col gap-4 px-5 py-4"
            footClassName="flex flex-wrap items-center justify-between gap-2 px-5 py-3"
            head={
              <>
                <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <RecordTitle>
                      {selectedRow.patient?.full_name ||
                        selectedRow.visit.visit_number}
                    </RecordTitle>
                    <Status
                      tone={selectedRow.isDischargedToday ? 'info' : 'ok'}
                      label={
                        selectedRow.isDischargedToday
                          ? t('patients:admission.dischargedBadge', {
                              date: formatDate(
                                selectedRow.visit.discharged_at,
                                lang,
                                timeZone,
                              ),
                            })
                          : t('cashier:admission.admitted')
                      }
                    />
                  </div>
                  <WsText tone="quiet">
                    {[
                      selectedRow.patient?.patient_number,
                      selectedRow.visit.visit_number,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </WsText>
                </div>
                <WsIconButton
                  icon="x"
                  bordered={false}
                  ariaLabel={t('common:actions.close')}
                  onClick={() =>
                    void navigate(hospitalPath(normalizedCode, 'admitted'))
                  }
                />
              </>
            }
            foot={
              selectedRow.isDischargedToday ? (
                <>
                  <div />
                  <Button
                    type="button"
                    variant="main"
                    onClick={() =>
                      void navigate(
                        hospitalPath(
                          normalizedCode,
                          `cashier/bill/${selectedRow.id}`,
                        ),
                      )
                    }
                  >
                    {t('patients:admittedWs.openBill')}
                  </Button>
                </>
              ) : (
                <>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="other"
                      onClick={() =>
                        void navigate(
                          hospitalPath(
                            normalizedCode,
                            `cashier/bill/${selectedRow.id}`,
                          ),
                        )
                      }
                    >
                      {t('patients:admittedWs.openBill')}
                    </Button>
                    <Button
                      type="button"
                      variant="other"
                      onClick={() =>
                        void navigate(
                          hospitalPath(
                            normalizedCode,
                            `cashier/bill/${selectedRow.id}/discharge`,
                          ),
                        )
                      }
                    >
                      {t('patients:admittedWs.discharge')}
                    </Button>
                  </div>
                  <Button
                    type="button"
                    variant="main"
                    onClick={() =>
                      void navigate(
                        hospitalPath(
                          normalizedCode,
                          `cashier/bill/${selectedRow.id}`,
                        ),
                        {
                          state: {
                            depositMode: true,
                            returnToAdmitted: selectedRow.id,
                          },
                        },
                      )
                    }
                  >
                    {t('patients:admittedWs.receiveDeposit')}
                  </Button>
                </>
              )
            }
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex flex-col">
                <SubHeading>
                  {[selectedRow.roomName, selectedRow.bedLabel]
                    .filter(Boolean)
                    .join(' · ')}
                </SubHeading>
                <WsText size="label" tone="quiet" numeric>
                  {selectedRow.isDischargedToday &&
                  selectedRow.visit.discharged_at
                    ? `${t('patients:admission.dischargedBadge', {
                        date: formatDate(
                          selectedRow.visit.discharged_at,
                          lang,
                          timeZone,
                        ),
                      })} · ${formatTime(selectedRow.visit.discharged_at, lang, timeZone)}`
                    : `${formatDate(selectedRow.visit.admitted_at, lang, timeZone)} · ${formatTime(selectedRow.visit.admitted_at, lang, timeZone)}`}
                </WsText>
              </div>
              {!selectedRow.isDischargedToday && activeBedStay ? (
                <Button
                  type="button"
                  variant="other"
                  size="sm"
                  onClick={() => setChangeBedOpen(true)}
                >
                  {t('patients:admission.changeBedButton')}
                </Button>
              ) : null}
            </div>

            {selectedRow.isDischargedToday ? (
              <>
                <ToneArea
                  tone={selectedRow.liveBalance > 0 ? 'debt' : 'ok'}
                  label={t('patients:admittedWs.finalBalance')}
                >
                  <WsText
                    size="cash"
                    weight="bold"
                    tone={selectedRow.liveBalance > 0 ? 'debt' : 'ok'}
                    numeric
                  >
                    {fmt(Math.max(0, selectedRow.liveBalance))}
                  </WsText>
                </ToneArea>
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between">
                    <WsText tone="quiet">
                      {t('patients:admittedWs.billTotal')}
                    </WsText>
                    <WsText weight="bold" numeric>
                      {fmt(selectedRow.liveTotal)}
                    </WsText>
                  </div>
                  <div className="flex items-center justify-between">
                    <WsText tone="quiet">
                      {t('patients:admittedWs.paid')}
                    </WsText>
                    <WsText weight="semibold" tone="ok" numeric>
                      {fmt(selectedRow.paid)}
                    </WsText>
                  </div>
                </div>
                <SubHeading>{t('patients:admittedWs.finalBill')}</SubHeading>
                <WsTable
                  columns={[
                    { key: 'item', label: t('cashier:columns.item') },
                    {
                      key: 'qty',
                      label: t('cashier:columns.qty'),
                      align: 'right',
                    },
                    {
                      key: 'price',
                      label: t('cashier:columns.unitPrice'),
                      align: 'right',
                    },
                    {
                      key: 'amount',
                      label: t('cashier:columns.amount'),
                      align: 'right',
                    },
                  ]}
                >
                  {(selectedDetail?.billItems ?? [])
                    .filter((i) => !i.cancelled_at)
                    .map((it) => (
                      <WsTableRow key={it.id}>
                        <WsTableCell first>
                          <WsText weight="medium">{it.name}</WsText>
                        </WsTableCell>
                        <WsTableCell align="right">
                          <WsText numeric>{it.quantity}</WsText>
                        </WsTableCell>
                        <WsTableCell align="right">
                          <WsText tone="quiet" numeric>
                            {it.unit_price !== null
                              ? fmtPlain(it.unit_price)
                              : '—'}
                          </WsText>
                        </WsTableCell>
                        <WsTableCell align="right" last>
                          <WsText weight="semibold" numeric>
                            {it.amount !== null ? fmtPlain(it.amount) : '—'}
                          </WsText>
                        </WsTableCell>
                      </WsTableRow>
                    ))}
                </WsTable>
                <div className="flex items-center justify-between gap-2 pt-2">
                  <Button
                    type="button"
                    variant="other"
                    size="sm"
                    onClick={() => handlePrintFinalBill(selectedRow.id)}
                  >
                    <SharedIcon name="printer" />
                    <span>{t('patients:admittedWs.printFinalBill')}</span>
                  </Button>
                  <ActionLink
                    tone="danger"
                    onClick={() => setUndoDischargeOpen(true)}
                  >
                    {t('patients:admittedWs.undoDischarge')}
                  </ActionLink>
                </div>
              </>
            ) : (
              <>
                <ToneArea tone="main">
                  <div className="grid grid-cols-3 gap-3">
                    <div className="flex flex-col">
                      <WsText size="label" tone="quiet">
                        {t('patients:admittedWs.currentBalance')}
                      </WsText>
                      <WsText
                        size="section"
                        weight="bold"
                        tone={selectedRow.liveBalance < 0 ? 'ok' : 'main'}
                        numeric
                      >
                        {selectedRow.liveBalance < 0
                          ? t('patients:admittedWs.creditAmount', {
                              amount: fmtPlain(
                                Math.abs(selectedRow.liveBalance),
                              ),
                            })
                          : fmt(selectedRow.liveBalance)}
                      </WsText>
                    </div>
                    <div className="flex flex-col">
                      <WsText size="label" tone="quiet">
                        {t('patients:admittedWs.chargesToDate')}
                      </WsText>
                      <WsText size="item" weight="bold" numeric>
                        {fmt(selectedRow.liveTotal)}
                      </WsText>
                    </div>
                    <div className="flex flex-col">
                      <WsText size="label" tone="quiet">
                        {t('patients:admittedWs.depositsPaid')}
                      </WsText>
                      <WsText size="item" weight="bold" numeric>
                        {fmt(selectedRow.paid)}
                      </WsText>
                    </div>
                  </div>
                </ToneArea>

                <UnderlineTabs<'items' | 'day'>
                  ariaLabel={t('patients:admittedWs.billItems')}
                  value={recordTab}
                  onChange={setRecordTab}
                  options={[
                    {
                      value: 'items',
                      label: t('patients:admittedWs.billItems'),
                    },
                    { value: 'day', label: t('patients:admittedWs.dayByDay') },
                  ]}
                />

                {recordTab === 'items' ? (
                  <WsTable
                    columns={[
                      { key: 'item', label: t('cashier:columns.item') },
                      {
                        key: 'qty',
                        label: t('cashier:columns.qty'),
                        align: 'right',
                      },
                      {
                        key: 'price',
                        label: t('cashier:columns.unitPrice'),
                        align: 'right',
                      },
                      {
                        key: 'amount',
                        label: t('cashier:columns.amount'),
                        align: 'right',
                      },
                    ]}
                  >
                    {(selectedDetail?.billItems ?? [])
                      .filter((i) => !i.cancelled_at)
                      .map((it) => (
                        <WsTableRow key={it.id}>
                          <WsTableCell first>
                            <WsText weight="medium">{it.name}</WsText>
                          </WsTableCell>
                          <WsTableCell align="right">
                            <WsText numeric>{it.quantity}</WsText>
                          </WsTableCell>
                          <WsTableCell align="right">
                            <WsText tone="quiet" numeric>
                              {it.unit_price !== null
                                ? fmtPlain(it.unit_price)
                                : '—'}
                            </WsText>
                          </WsTableCell>
                          <WsTableCell align="right" last>
                            <WsText weight="semibold" numeric>
                              {it.amount !== null ? fmtPlain(it.amount) : '—'}
                            </WsText>
                          </WsTableCell>
                        </WsTableRow>
                      ))}
                    {(selectedRow.roomSoFar?.lines ?? []).map((line) => (
                      <WsTableRow key={line.bed_stay_id}>
                        <WsTableCell first>
                          <WsText weight="semibold">
                            {[line.room_name, line.bed_label]
                              .filter(Boolean)
                              .join(' · ')}
                          </WsText>
                        </WsTableCell>
                        <WsTableCell align="right">
                          <WsText numeric>
                            {line.unit_name === 'night'
                              ? t('cashier:bill.nights', {
                                  count: line.quantity,
                                })
                              : t('cashier:bill.days', {
                                  count: line.quantity,
                                })}
                          </WsText>
                        </WsTableCell>
                        <WsTableCell align="right">
                          <WsText tone="quiet" numeric>
                            {fmtPlain(line.unit_price)}
                          </WsText>
                        </WsTableCell>
                        <WsTableCell align="right" last>
                          <WsText weight="semibold" numeric>
                            {fmtPlain(line.amount)}
                          </WsText>
                        </WsTableCell>
                      </WsTableRow>
                    ))}
                  </WsTable>
                ) : (
                  <div className="flex flex-col gap-3">
                    {Array.from(
                      (selectedDetail?.billItems ?? [])
                        .filter((i) => !i.cancelled_at)
                        .reduce((map, it) => {
                          const day = todayIsoDateInTimeZone(
                            new Date(it.given_at ?? it.created_at),
                            timeZone,
                          )
                          const list = map.get(day) ?? []
                          list.push(it)
                          map.set(day, list)
                          return map
                        }, new Map<string, NonNullable<typeof selectedDetail>['billItems']>())
                        .entries(),
                    )
                      .sort((a, b) => b[0].localeCompare(a[0]))
                      .map(([day, items]) => (
                        <div key={day} className="flex flex-col gap-1">
                          <WsText size="label" weight="semibold" tone="quiet">
                            {formatDate(`${day}T12:00:00Z`, lang, timeZone)}
                          </WsText>
                          {items.map((it) => (
                            <div
                              key={it.id}
                              className="flex items-center justify-between gap-2 py-1"
                            >
                              <WsText>{it.name}</WsText>
                              <WsText weight="semibold" numeric>
                                {it.amount !== null ? fmt(it.amount) : '—'}
                              </WsText>
                            </div>
                          ))}
                        </div>
                      ))}
                  </div>
                )}

                <WsText size="label" tone="quiet">
                  {t('patients:admittedWs.roomChargesUpdateNote', { currency })}
                </WsText>
              </>
            )}
          </WorkspacePanel>
        ) : null}
      </Workspace>

      <Suspense fallback={null}>
        {admitSelectOpen ? (
          <LazyAdmitSelectPatientPopup
            open
            hospitalCode={normalizedCode}
            timeZone={timeZone}
            onClose={() => setAdmitSelectOpen(false)}
            onSelectVisit={(visitId) => {
              setAdmitSelectOpen(false)
              void navigate(
                hospitalPath(normalizedCode, `cashier/bill/${visitId}/admit`),
              )
            }}
            onOpenPatients={() => {
              setAdmitSelectOpen(false)
              void navigate(hospitalPath(normalizedCode, 'patients'))
            }}
          />
        ) : null}
      </Suspense>

      {changeBedOpen && selectedRow && activeBedStay && selectedBedData ? (
        <ChangeBedDialog
          open
          onOpenChange={setChangeBedOpen}
          hospitalCode={normalizedCode}
          clinicId={clinicId}
          visitId={selectedRow.id}
          admittedAt={selectedRow.visit.admitted_at ?? new Date().toISOString()}
          rule={rule}
          timeZone={timeZone}
          currency={currency}
          allStays={selectedBedData.stays}
          roomNames={selectedBedData.roomNames}
          currentStay={activeBedStay}
          submitting={submitting}
          onConfirm={({ roomServiceId, bedLabel, changedAt }) => {
            void runLocked(async () => {
              await changeBedOp({
                hospitalCode: normalizedCode,
                clinicId,
                staffId,
                deviceId: outletCtx?.activeDeviceId,
                visitId: selectedRow.id,
                roomServiceId,
                bedLabel,
                changedAt,
              })
              setChangeBedOpen(false)
            })
          }}
        />
      ) : null}

      <UndoDischargePopup
        open={undoDischargeOpen}
        submitting={submitting}
        onClose={() => setUndoDischargeOpen(false)}
        onConfirm={(reason) => {
          if (!selectedRow) return
          void runLocked(async () => {
            await undoDischargeOp({
              hospitalCode: normalizedCode,
              clinicId,
              staffId,
              deviceId: outletCtx?.activeDeviceId,
              visitId: selectedRow.id,
              reason,
            })
            setUndoDischargeOpen(false)
          })
        }}
      />

      <PrintPortal
        triggerKey={printSnap?.key ?? null}
        onAfterPrint={() => setPrintSnap(null)}
      >
        {printSnap && clinic ? (
          <ReceiptPaper
            header={{
              hospitalName: clinic.name,
              address: clinic.address,
              phone: clinic.phone,
              footer: clinic.receipt_footer,
              isTestData: clinic.is_sample,
            }}
            title={t('cashier:paper.billTitle')}
            visitNumber={printSnap.snap.visit.visit_number}
            patientLabel={
              printSnap.snap.patient?.full_name ??
              printSnap.snap.visit.visit_number
            }
            patientNumber={printSnap.snap.patient?.patient_number ?? null}
            dateLabel={formatDate(
              printSnap.snap.visit.opened_at,
              lang,
              timeZone,
            )}
            cashierName={staffName}
            currency={currency}
            items={printSnap.snap.billItems.map((it) => ({
              id: it.id,
              name: it.name,
              unitLabel: it.unit_name,
              unitSize: it.unit_size,
              quantity: it.quantity,
              unitPrice: it.unit_price,
              amount: it.amount,
              cancelled: Boolean(it.cancelled_at),
              isRoom: it.kind === 'room',
              isProduct: it.kind === 'product',
            }))}
            total={printSnap.snap.totals.total}
            paid={printSnap.snap.totals.paid}
            balance={printSnap.snap.totals.balance}
          />
        ) : null}
      </PrintPortal>
    </>
  )
}
