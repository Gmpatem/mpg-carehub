import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext, useParams } from 'react-router'
import { Choice } from '@/components/shared/Choice'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import { InlineTextInput } from '@/components/shared/InlineControls'
import { ListPage } from '@/components/shared/ListPage'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Notice } from '@/components/shared/Notice'
import { BlankPaperForm } from '@/components/shared/paper/BlankPaperForm'
import { PrintPortal } from '@/components/shared/paper/PrintHost'
import { SearchBox, type SearchBoxResult } from '@/components/shared/SearchBox'
import { SectionCard } from '@/components/shared/SectionCard'
import { Status } from '@/components/shared/Status'
import { BodyText, HelpText } from '@/components/shared/Text'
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
import { getHospitalDb } from '@/db/database'
import { useHospitalRecord } from '@/db/hospital'
import { searchPatients } from '@/db/patients'
import {
  useLastPharmacyShiftNote,
  usePendingTransfersForPharmacy,
  usePharmacyWaitingList,
  useStockRequests,
  type PendingPharmacyTransfer,
  type PharmacyWaitingRow,
} from '@/db/stock'
import type { PatientRecord } from '@/db/types'
import { backfillVisitTotalsIfPending } from '@/db/visitTotals'
import { formatTime } from '@/lib/format'
import { registerScannerClaim } from '@/lib/scanner'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { isUnpaidWalkIn } from '@/rules/cashier'
import {
  closeStockRequestOp,
  confirmStockTransferOp,
  openEmergencyVisitOp,
} from '@/sync/stockApply'

interface PharmacyOutletContext {
  activeStaffId?: string
  activeDeviceId?: string
}

function paymentStatusInfo(tot: {
  total: number
  paid: number
  balance: number
}): {
  tone: 'ok' | 'warn' | 'bad' | 'info'
  key: 'paid' | 'part_paid' | 'unpaid' | 'credit'
} {
  if (tot.balance < 0) return { tone: 'info', key: 'credit' }
  if (tot.balance === 0 && tot.total >= 0) return { tone: 'ok', key: 'paid' }
  if (tot.paid > 0) return { tone: 'warn', key: 'part_paid' }
  return { tone: 'bad', key: 'unpaid' }
}

export function PharmacyWaitingView() {
  const { code = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['pharmacy', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const outletCtx = useOutletContext<PharmacyOutletContext | undefined>()
  const clinic = useHospitalRecord(normalizedCode)
  const clinicId = clinic?.id ?? ''
  const timeZone = clinic?.time_zone ?? null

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

  useEffect(() => {
    if (!normalizedCode || !clinicId) return
    void backfillVisitTotalsIfPending(normalizedCode)
  }, [normalizedCode, clinicId])

  const lastShiftNote = useLastPharmacyShiftNote(normalizedCode, clinicId)
  const pendingTransfers = usePendingTransfersForPharmacy(
    normalizedCode,
    clinicId,
    staffId,
  )
  const [confirmTransfer, setConfirmTransfer] =
    useState<PendingPharmacyTransfer | null>(null)
  const [arrivedMap, setArrivedMap] = useState<Record<string, string>>({})
  const [transferNote, setTransferNote] = useState('')
  const [transferError, setTransferError] = useState('')
  const [confirmMoreOpen, setConfirmMoreOpen] = useState(false)
  const [dismissedNoteId, setDismissedNoteId] = useState<string>(() => {
    try {
      return (
        localStorage.getItem(`mpg_dismissed_pharm_note:${normalizedCode}`) ?? ''
      )
    } catch {
      return ''
    }
  })

  const [query, setQuery] = useState('')
  const [printBlankKey, setPrintBlankKey] = useState<number | null>(null)
  const [emergencyOpen, setEmergencyOpen] = useState(false)
  const [emergencyQuery, setEmergencyQuery] = useState('')
  const [emergencyPatients, setEmergencyPatients] = useState<PatientRecord[]>(
    [],
  )
  const [unknownSex, setUnknownSex] = useState<'unknown' | 'female' | 'male'>(
    'unknown',
  )
  const { submitting, runLocked } = useSubmitLock()

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2' && !emergencyOpen) {
        e.preventDefault()
        navigate(hospitalPath(normalizedCode, 'pharmacy/new'))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [navigate, normalizedCode, emergencyOpen])

  useEffect(() => {
    if (!clinicId) return
    return registerScannerClaim({
      onScan: (ev) => {
        if (!ev.ok) return
        navigate(hospitalPath(normalizedCode, 'pharmacy/new'), {
          state: { scannedBarcode: ev.code },
        })
      },
    })
  }, [clinicId, navigate, normalizedCode])

  const { rows, loading } = usePharmacyWaitingList(
    normalizedCode,
    clinicId,
    query,
  )
  const stockRequests = useStockRequests(normalizedCode, {
    includeRecentDay: true,
  })

  const takeBackRequest = (requestId: string) => {
    if (!clinicId || submitting) return
    void runLocked(async () => {
      await closeStockRequestOp({
        hospitalCode: normalizedCode,
        clinicId,
        staffId,
        deviceId: outletCtx?.activeDeviceId,
        payload: {
          request_id: requestId,
          reason: t('pharmacy:askStore.takenBackReason'),
        },
      })
      appFeedback.showToast({
        message: t('pharmacy:askStore.takenBackToast'),
      })
    })
  }

  useEffect(() => {
    if (!emergencyOpen || !clinicId || !emergencyQuery.trim()) {
      setEmergencyPatients([])
      return
    }
    let cancelled = false
    void searchPatients(normalizedCode, emergencyQuery, 8).then((res) => {
      if (!cancelled) setEmergencyPatients(res)
    })
    return () => {
      cancelled = true
    }
  }, [emergencyOpen, normalizedCode, clinicId, emergencyQuery])

  const openEmergency = (existingPatientId: string | null) => {
    if (!clinicId) return
    void runLocked(async () => {
      const opened = await openEmergencyVisitOp({
        hospitalCode: normalizedCode,
        clinicId,
        staffId,
        deviceId: outletCtx?.activeDeviceId,
        existingPatientId,
        unknownLabel: t('pharmacy:unknownPatient'),
        sex: unknownSex,
      })
      setEmergencyOpen(false)
      setEmergencyQuery('')
      navigate(
        hospitalPath(normalizedCode, `pharmacy/dispense/${opened.visitId}`),
      )
    })
  }

  const columns = useMemo<
    readonly DataTableColumn<PharmacyWaitingRow & { id: string }>[]
  >(
    () => [
      {
        key: 'patient',
        header: t('pharmacy:columns.patient'),
        render: (row) => (
          <div className="flex flex-wrap items-center gap-2">
            <BodyText weight="semibold">
              {row.visit.is_walk_in
                ? row.visit.buyer_name || t('pharmacy:walkIn')
                : row.patient?.is_unknown_patient
                  ? t('pharmacy:unknownPatient')
                  : row.patient?.full_name || row.visit.visit_number}
            </BodyText>
            {row.visit.is_walk_in ? (
              <Status tone="info" label={t('pharmacy:walkIn')} />
            ) : null}
            {row.visit.is_emergency ? (
              <Status tone="bad" label={t('pharmacy:status.emergency')} />
            ) : null}
            {row.visit.admitted_at && !row.visit.discharged_at ? (
              <Status tone="info" label={t('pharmacy:status.admitted')} />
            ) : null}
          </div>
        ),
      },
      {
        key: 'number',
        header: t('pharmacy:columns.number'),
        hideOnCompact: true,
        render: (row) => (
          <BodyText tone="quiet" numeric>
            {row.receipt_number ||
              row.patient?.patient_number ||
              row.visit.visit_number}
          </BodyText>
        ),
      },
      {
        key: 'drugs',
        header: t('pharmacy:columns.drugsToGive'),
        align: 'center',
        render: (row) =>
          row.drugs_to_give > 0 ? (
            <BodyText weight="semibold" numeric>
              {row.drugs_to_give}
            </BodyText>
          ) : (
            <HelpText>{t('pharmacy:allGiven')}</HelpText>
          ),
      },
      {
        key: 'lastChange',
        header: t('pharmacy:columns.lastChange'),
        align: 'right',
        hideOnCompact: true,
        render: (row) => (
          <BodyText tone="quiet" numeric>
            {formatTime(row.totals.last_activity_at, lang, timeZone)}
          </BodyText>
        ),
      },
      {
        key: 'payment',
        header: t('pharmacy:columns.payment'),
        align: 'right',
        render: (row) => {
          if (isUnpaidWalkIn(row.visit, row.totals.paid)) {
            return (
              <Status
                tone="warn"
                label={t('pharmacy:newList.waitingForPayment')}
              />
            )
          }
          const st = paymentStatusInfo(row.totals)
          return (
            <Status tone={st.tone} label={t(`pharmacy:status.${st.key}`)} />
          )
        },
      },
    ],
    [t, lang, timeZone],
  )

  const tableRows = useMemo(
    () => rows.map((r) => ({ ...r, id: r.visit_id })),
    [rows],
  )

  const searchResults = useMemo<SearchBoxResult[]>(() => {
    if (!query.trim()) return []
    return rows.slice(0, 8).map((r) => ({
      id: r.visit_id,
      name: r.visit.is_walk_in
        ? r.visit.buyer_name || t('pharmacy:walkIn')
        : r.patient?.is_unknown_patient
          ? t('pharmacy:unknownPatient')
          : r.patient?.full_name || r.visit.visit_number,
      meta: [r.receipt_number, r.patient?.patient_number, r.visit.visit_number]
        .filter(Boolean)
        .join(' · '),
      trailing:
        r.drugs_to_give > 0 ? String(r.drugs_to_give) : t('pharmacy:allGiven'),
    }))
  }, [query, rows, t])

  const emergencySearchResults = useMemo<SearchBoxResult[]>(
    () =>
      emergencyPatients.map((pt) => ({
        id: pt.id,
        name: pt.full_name,
        meta: [pt.patient_number, pt.phone].filter(Boolean).join(' · '),
      })),
    [emergencyPatients],
  )

  if (loading && !clinic) {
    return <LoadingRows rows={6} />
  }

  return (
    <>
      <ListPage
        title={t('pharmacy:title')}
        subtitle={t('pharmacy:countBills', { count: rows.length })}
        action={
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="other"
              onClick={() =>
                navigate(hospitalPath(normalizedCode, 'pharmacy/ask-store'))
              }
            >
              {t('pharmacy:askStore.button')}
            </Button>
            <Button
              type="button"
              variant="other"
              onClick={() => setEmergencyOpen(true)}
            >
              {t('pharmacy:emergency')}
            </Button>
            <Button
              type="button"
              variant="main"
              shortcut="F2"
              onClick={() =>
                navigate(hospitalPath(normalizedCode, 'pharmacy/new'))
              }
            >
              {t('pharmacy:newList.button')}
            </Button>
          </div>
        }
        notice={
          (lastShiftNote && lastShiftNote.id !== dismissedNoteId) ||
          stockRequests.length > 0 ? (
            <div className="flex flex-col gap-2">
              {lastShiftNote && lastShiftNote.id !== dismissedNoteId ? (
                <Notice
                  tone="info"
                  title={t('pharmacy:shift.lastNoteTitle', {
                    name: lastShiftNote.pharmacistName,
                    time: formatTime(lastShiftNote.closedAt, lang, timeZone),
                  })}
                  body={lastShiftNote.note}
                  action={
                    <Button
                      type="button"
                      variant="other"
                      size="sm"
                      onClick={() => {
                        setDismissedNoteId(lastShiftNote.id)
                        try {
                          localStorage.setItem(
                            `mpg_dismissed_pharm_note:${normalizedCode}`,
                            lastShiftNote.id,
                          )
                        } catch {
                          // ignore storage errors
                        }
                      }}
                    >
                      {t('pharmacy:shift.dismissNote')}
                    </Button>
                  }
                />
              ) : null}
              {pendingTransfers?.map((tr) => (
                <Notice
                  key={tr.documentId}
                  tone={tr.isSoloBothRoles ? 'info' : 'warn'}
                  title={
                    tr.isSoloBothRoles
                      ? `${t('pharmacy:confirmTransfer.notice', { count: tr.lines.length })} — ${t('pharmacy:confirmTransfer.samePerson')}`
                      : t('pharmacy:confirmTransfer.notice', {
                          count: tr.lines.length,
                        })
                  }
                  action={
                    tr.isSoloBothRoles || tr.senderSameAsViewer ? undefined : (
                      <Button
                        type="button"
                        variant="other"
                        size="sm"
                        onClick={() => {
                          setConfirmTransfer(tr)
                          const init: Record<string, string> = {}
                          for (const l of tr.lines) {
                            init[`${l.productId}:${l.batchId}`] = String(
                              l.sentQuantity,
                            )
                          }
                          setArrivedMap(init)
                          setTransferNote('')
                          setTransferError('')
                          setConfirmMoreOpen(false)
                        }}
                      >
                        {t('pharmacy:confirmTransfer.open')}
                      </Button>
                    )
                  }
                />
              ))}
              {stockRequests.map((req) => {
                const lineSummary = req.lines
                  .map((l) => `${l.name} (${l.quantity})`)
                  .join(', ')
                const sentSummary = req.sentLines
                  .map((l) => `${l.name} (${l.quantity})`)
                  .join(', ')
                const title =
                  req.request.status === 'open'
                    ? t('pharmacy:askStore.openNotice', { lines: lineSummary })
                    : req.request.status === 'sent'
                      ? t('pharmacy:askStore.sentNotice', {
                          lines: sentSummary || lineSummary,
                        })
                      : t('pharmacy:askStore.closedNotice', {
                          reason: req.request.reason ?? '—',
                        })
                return (
                  <Notice
                    key={req.id}
                    tone={
                      req.request.status === 'open'
                        ? 'info'
                        : req.request.status === 'sent'
                          ? 'ok'
                          : 'warn'
                    }
                    title={title}
                    action={
                      req.request.status === 'open' ? (
                        <Button
                          type="button"
                          variant="other"
                          size="sm"
                          disabled={submitting}
                          onClick={() => takeBackRequest(req.id)}
                        >
                          {t('pharmacy:askStore.takeBack')}
                        </Button>
                      ) : undefined
                    }
                  />
                )
              })}
            </div>
          ) : undefined
        }
        controls={
          <SearchBox
            label={t('pharmacy:searchLabel')}
            placeholder={t('pharmacy:searchPlaceholder')}
            value={query}
            onChange={setQuery}
            results={searchResults}
            onSelect={(res) => {
              navigate(
                hospitalPath(normalizedCode, `pharmacy/dispense/${res.id}`),
              )
            }}
            emptyText={
              query.trim()
                ? tableRows.length === 0
                  ? ''
                  : t('pharmacy:searchNoMatches')
                : t('pharmacy:emptyTitle')
            }
            clearOnSelect={false}
          />
        }
      >
        <div className="flex flex-col gap-4">
          <SectionCard>
            {loading ? (
              <LoadingRows rows={5} />
            ) : tableRows.length === 0 ? (
              <EmptyState
                title={
                  query.trim()
                    ? t('pharmacy:searchNoMatches')
                    : t('pharmacy:emptyTitle')
                }
                body={query.trim() ? '' : t('pharmacy:emptyBody')}
              />
            ) : (
              <DataTable
                columns={columns}
                rows={tableRows}
                onRowOpen={(row) =>
                  navigate(
                    hospitalPath(
                      normalizedCode,
                      `pharmacy/dispense/${row.visit_id}`,
                    ),
                  )
                }
              />
            )}
          </SectionCard>

          <div className="flex items-center gap-3">
            <Button
              type="button"
              variant="other"
              onClick={() => setPrintBlankKey(Date.now())}
            >
              {t('pharmacy:printBlankForms')}
            </Button>
            <HelpText>{t('pharmacy:printBlankFormsHelp')}</HelpText>
          </div>
        </div>
      </ListPage>

      <Dialog open={emergencyOpen} onOpenChange={setEmergencyOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('pharmacy:emergencyDialog.title')}</DialogTitle>
            <DialogDescription>
              {t('pharmacy:emergencyDialog.body')}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-4">
            <SearchBox
              label={t('pharmacy:emergencyDialog.searchLabel')}
              placeholder={t('pharmacy:emergencyDialog.searchPlaceholder')}
              value={emergencyQuery}
              onChange={setEmergencyQuery}
              results={emergencySearchResults}
              onSelect={(res) => openEmergency(res.id)}
              emptyText={t('pharmacy:searchNoMatches')}
              clearOnSelect={false}
              autoFocus
            />

            <div className="flex flex-col gap-1.5">
              <HelpText>{t('pharmacy:emergencyDialog.sexLabel')}</HelpText>
              <Choice
                ariaLabel={t('pharmacy:emergencyDialog.sexLabel')}
                value={unknownSex}
                onChange={(v) =>
                  setUnknownSex(v as 'unknown' | 'female' | 'male')
                }
                options={[
                  {
                    value: 'unknown',
                    label: t('pharmacy:emergencyDialog.sexUnknown'),
                  },
                  {
                    value: 'female',
                    label: t('pharmacy:emergencyDialog.sexFemale'),
                  },
                  {
                    value: 'male',
                    label: t('pharmacy:emergencyDialog.sexMale'),
                  },
                ]}
              />
            </div>

            {emergencyQuery.trim() && emergencyPatients.length === 0 ? (
              <BodyText tone="quiet">{t('pharmacy:searchNoMatches')}</BodyText>
            ) : null}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="other"
              onClick={() => setEmergencyOpen(false)}
            >
              {t('common:actions.cancel')}
            </Button>
            <Button
              type="button"
              variant="main"
              disabled={submitting}
              onClick={() => openEmergency(null)}
            >
              {t('pharmacy:emergencyDialog.unknownButton')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={confirmTransfer !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmTransfer(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('pharmacy:confirmTransfer.title')}</DialogTitle>
            {confirmTransfer ? (
              <DialogDescription>
                {t('pharmacy:confirmTransfer.sentBy', {
                  name: confirmTransfer.senderName,
                })}
              </DialogDescription>
            ) : null}
          </DialogHeader>
          {confirmTransfer ? (
            <div className="flex flex-col gap-3">
              {transferError ? (
                <Notice tone="bad" title={transferError} />
              ) : null}
              <DataTable
                mobileCards
                rows={confirmTransfer.lines.map((l) => ({
                  ...l,
                  id: `${l.productId}:${l.batchId}`,
                }))}
                columns={[
                  {
                    key: 'product',
                    header: t('pharmacy:confirmTransfer.colProduct'),
                    render: (l) => (
                      <div className="flex flex-col gap-0.5">
                        <BodyText weight="semibold">{l.name}</BodyText>
                        <HelpText>{l.batchNumber}</HelpText>
                      </div>
                    ),
                  },
                  {
                    key: 'sent',
                    header: t('pharmacy:confirmTransfer.colSent'),
                    align: 'right',
                    render: (l) => (
                      <BodyText numeric>{l.sentQuantity}</BodyText>
                    ),
                  },
                  {
                    key: 'arrived',
                    header: t('pharmacy:confirmTransfer.colArrived'),
                    align: 'right',
                    render: (l) => (
                      <InlineTextInput
                        width="sm"
                        inputMode="numeric"
                        align="right"
                        ariaLabel={`${l.name} ${t('pharmacy:confirmTransfer.colArrived')}`}
                        value={arrivedMap[l.id] ?? String(l.sentQuantity)}
                        onChange={(val) =>
                          setArrivedMap((prev) => ({
                            ...prev,
                            [l.id]: val.replace(/\D+/g, ''),
                          }))
                        }
                      />
                    ),
                  },
                ]}
              />
              <Field
                label={t('pharmacy:confirmTransfer.noteOptional')}
                maxLength={500}
                value={transferNote}
                onChange={setTransferNote}
              />
              {confirmMoreOpen ? (
                <Notice
                  tone="warn"
                  title={t('pharmacy:confirmTransfer.moreThanSentWarning')}
                />
              ) : null}
            </div>
          ) : null}
          {(() => {
            const hasChangedArrived = Boolean(
              confirmTransfer?.lines.some((l) => {
                const raw = arrivedMap[`${l.productId}:${l.batchId}`]
                const val =
                  raw === undefined || raw === ''
                    ? l.sentQuantity
                    : Math.trunc(Number(raw))
                return val !== l.sentQuantity
              }),
            )
            const hasMoreThanSent = Boolean(
              confirmTransfer?.lines.some((l) => {
                const raw = arrivedMap[`${l.productId}:${l.batchId}`]
                const val =
                  raw === undefined || raw === ''
                    ? l.sentQuantity
                    : Math.trunc(Number(raw))
                return val > l.sentQuantity
              }),
            )
            const saveLines = (useAllArrived: boolean) => {
              if (!confirmTransfer || !clinicId) return
              if (!useAllArrived && hasMoreThanSent && !confirmMoreOpen) {
                setConfirmMoreOpen(true)
                return
              }
              void runLocked(async () => {
                try {
                  await confirmStockTransferOp({
                    hospitalCode: normalizedCode,
                    clinicId,
                    staffId,
                    deviceId: outletCtx?.activeDeviceId,
                    documentId: confirmTransfer.documentId,
                    note: transferNote.trim() || null,
                    lines: confirmTransfer.lines.map((l) => ({
                      productId: l.productId,
                      batchId: l.batchId,
                      sentQuantity: l.sentQuantity,
                      arrivedQuantity: useAllArrived
                        ? l.sentQuantity
                        : Math.trunc(
                            Number(
                              arrivedMap[`${l.productId}:${l.batchId}`] ??
                                String(l.sentQuantity),
                            ),
                          ),
                    })),
                  })
                  setConfirmTransfer(null)
                  setConfirmMoreOpen(false)
                  appFeedback.showToast({
                    message: t('pharmacy:confirmTransfer.savedToast'),
                  })
                } catch {
                  setTransferError(
                    t('pharmacy:confirmTransfer.ownTransferError'),
                  )
                }
              })
            }
            return (
              <DialogFooter>
                <Button
                  type="button"
                  variant={hasChangedArrived ? 'main' : 'other'}
                  disabled={submitting || !confirmTransfer}
                  onClick={() => saveLines(false)}
                >
                  {confirmMoreOpen
                    ? t('pharmacy:confirmTransfer.confirmMoreYes')
                    : t('pharmacy:confirmTransfer.saveQty')}
                </Button>
                {!hasChangedArrived ? (
                  <Button
                    type="button"
                    variant="main"
                    disabled={submitting || !confirmTransfer}
                    onClick={() => saveLines(true)}
                  >
                    {t('pharmacy:confirmTransfer.allArrived')}
                  </Button>
                ) : null}
              </DialogFooter>
            )
          })()}
        </DialogContent>
      </Dialog>

      {printBlankKey && clinic ? (
        <PrintPortal
          triggerKey={printBlankKey}
          onAfterPrint={() => setPrintBlankKey(null)}
        >
          <BlankPaperForm
            hospitalName={clinic.name}
            address={clinic.address}
            phone={clinic.phone}
            isTestData={clinic.is_sample}
          />
        </PrintPortal>
      ) : null}
    </>
  )
}
