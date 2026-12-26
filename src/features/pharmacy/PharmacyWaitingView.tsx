import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext, useParams } from 'react-router'
import { useAppHeader } from '@/lib/appHeaderContext'
import { ActionBar } from '@/components/shared/ActionBar'
import { Choice } from '@/components/shared/Choice'
import { DataTable } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import { InlineTextInput } from '@/components/shared/InlineControls'
import { Notice } from '@/components/shared/Notice'
import { BlankPaperForm } from '@/components/shared/paper/BlankPaperForm'
import { PrintPortal } from '@/components/shared/paper/PrintHost'
import { QueueList, type QueueListGroup } from '@/components/shared/QueueList'
import { QueuePage } from '@/components/shared/QueuePage'
import { SearchBox } from '@/components/shared/SearchBox'
import { SectionCard } from '@/components/shared/SectionCard'
import { Tabs } from '@/components/shared/Tabs'
import { BodyText, HelpText, SectionHeading } from '@/components/shared/Text'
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
  usePendingTransfersForPharmacy,
  usePharmacyWaitingList,
  useStockRequests,
  type PendingPharmacyTransfer,
  type PharmacyWaitingRow,
} from '@/db/stock'
import type { PatientRecord } from '@/db/types'
import { backfillVisitTotalsIfPending } from '@/db/visitTotals'
import { DispenseView } from '@/features/pharmacy/DispenseView'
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

function isRowReadyToGive(row: PharmacyWaitingRow): boolean {
  if (row.visit.is_emergency) return true
  if (row.visit.admitted_at && !row.visit.discharged_at) return true
  if (isUnpaidWalkIn(row.visit, row.totals.paid)) return false
  if (row.totals.balance <= 0 || row.totals.paid > 0) return true
  return false
}

function rowStatusMeta(
  row: PharmacyWaitingRow,
  t: (key: string) => string,
): { tone: 'ok' | 'warn' | 'bad' | 'info'; label: string } {
  if (row.visit.is_emergency) {
    return { tone: 'bad', label: t('pharmacy:status.emergency') }
  }
  if (row.visit.admitted_at && !row.visit.discharged_at) {
    return { tone: 'info', label: t('pharmacy:status.admitted') }
  }
  if (isUnpaidWalkIn(row.visit, row.totals.paid)) {
    return { tone: 'warn', label: t('pharmacy:newList.waitingForPayment') }
  }
  if (row.totals.balance < 0) {
    return { tone: 'info', label: t('pharmacy:status.credit') }
  }
  if (row.totals.balance === 0 && row.totals.total >= 0) {
    return { tone: 'ok', label: t('pharmacy:status.paid') }
  }
  if (row.totals.paid > 0) {
    return { tone: 'warn', label: t('pharmacy:status.part_paid') }
  }
  return { tone: 'warn', label: t('pharmacy:status.unpaid') }
}

export function PharmacyWaitingView() {
  const { code = '', visitId: routeVisitId = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['pharmacy', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const { setHeader } = useAppHeader()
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

  const [activeTab, setActiveTab] = useState<'patients' | 'store'>('patients')
  const [selectedStoreId, setSelectedStoreId] = useState<string | null>(null)
  const [arrivedMap, setArrivedMap] = useState<Record<string, string>>({})
  const [transferNote, setTransferNote] = useState('')
  const [transferError, setTransferError] = useState('')
  const [confirmMoreOpen, setConfirmMoreOpen] = useState(false)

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

  const pendingTransfers = usePendingTransfersForPharmacy(
    normalizedCode,
    clinicId,
    staffId,
  )
  const { rows } = usePharmacyWaitingList(normalizedCode, clinicId, query)
  const stockRequests = useStockRequests(normalizedCode, {
    includeRecentDay: true,
  })

  // Sort emergencies first within Ready to give, keeping stable order otherwise
  const { readyRows, unpaidRows, firstWaitingId } = useMemo(() => {
    const ready: PharmacyWaitingRow[] = []
    const unpaid: PharmacyWaitingRow[] = []
    for (const r of rows) {
      if (isRowReadyToGive(r)) ready.push(r)
      else unpaid.push(r)
    }
    ready.sort(
      (a, b) => Number(b.visit.is_emergency) - Number(a.visit.is_emergency),
    )
    return {
      readyRows: ready,
      unpaidRows: unpaid,
      firstWaitingId: ready[0]?.visit_id ?? unpaid[0]?.visit_id ?? '',
    }
  }, [rows])

  const [isPhoneWidth, setIsPhoneWidth] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false,
  )
  useEffect(() => {
    const onResize = () => setIsPhoneWidth(window.innerWidth < 768)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  const openVisitId =
    activeTab === 'patients'
      ? routeVisitId || (isPhoneWidth ? '' : firstWaitingId)
      : ''

  useEffect(() => {
    setHeader({
      title: t('pharmacy:title'),
      flush: true,
      actions: (
        <>
          <Button
            type="button"
            variant="other"
            size="sm"
            onClick={() =>
              navigate(hospitalPath(normalizedCode, 'pharmacy/ask-store'))
            }
          >
            {t('pharmacy:askStore.button')}
          </Button>
          <Button
            type="button"
            variant="other"
            size="sm"
            onClick={() => setEmergencyOpen(true)}
          >
            {t('pharmacy:emergency')}
          </Button>
          <Button
            type="button"
            variant="main"
            size="sm"
            shortcut="F2"
            onClick={() =>
              navigate(hospitalPath(normalizedCode, 'pharmacy/new'))
            }
          >
            {t('pharmacy:newList.button')}
          </Button>
        </>
      ),
    })
  }, [setHeader, t, navigate, normalizedCode])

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

  // Claim scan only when no DispenseView is mounted (DispenseView claims scans when open)
  useEffect(() => {
    if (!clinicId || openVisitId) return
    return registerScannerClaim({
      onScan: (ev) => {
        if (!ev.ok) return
        navigate(hospitalPath(normalizedCode, 'pharmacy/new'), {
          state: { scannedBarcode: ev.code },
        })
      },
    })
  }, [clinicId, openVisitId, navigate, normalizedCode])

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
      setActiveTab('patients')
      navigate(
        hospitalPath(normalizedCode, `pharmacy/dispense/${opened.visitId}`),
      )
    })
  }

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

  const initArrivedForTransfer = (tr: PendingPharmacyTransfer) => {
    const init: Record<string, string> = {}
    for (const l of tr.lines) {
      init[`${l.productId}:${l.batchId}`] = String(l.sentQuantity)
    }
    setArrivedMap(init)
    setTransferNote('')
    setTransferError('')
    setConfirmMoreOpen(false)
  }

  const toQueueItem = (row: PharmacyWaitingRow) => {
    const name = row.visit.is_walk_in
      ? row.visit.buyer_name || t('pharmacy:walkIn')
      : row.patient?.is_unknown_patient
        ? t('pharmacy:unknownPatient')
        : row.patient?.full_name || row.visit.visit_number
    const numberPart =
      row.receipt_number ||
      row.patient?.patient_number ||
      row.visit.visit_number
    const drugsPart =
      row.drugs_to_give > 0
        ? t('pharmacy:queue.drugsCount', { count: row.drugs_to_give })
        : t('pharmacy:allGiven')
    const st = rowStatusMeta(row, t)
    return {
      id: row.visit_id,
      name,
      time: formatTime(row.totals.last_activity_at, lang, timeZone),
      subtitle: `${numberPart}, ${drugsPart}`,
      statusLabel: st.label,
      statusTone: st.tone,
    }
  }

  const patientGroups: QueueListGroup[] = [
    {
      id: 'ready',
      label: t('pharmacy:queue.groupReady'),
      count: readyRows.length,
      items: readyRows.map(toQueueItem),
    },
    {
      id: 'unpaid',
      label: t('pharmacy:queue.groupUnpaid'),
      count: unpaidRows.length,
      items: unpaidRows.map(toQueueItem),
    },
  ]

  const transferCount = pendingTransfers?.length ?? 0
  const openReqCount = stockRequests.filter(
    (r) => r.request.status === 'open',
  ).length
  const storeBadgeCount = transferCount + openReqCount

  const storeGroups: QueueListGroup[] = [
    {
      id: 'deliveries',
      label: t('pharmacy:queue.groupDeliveries'),
      count: transferCount,
      items: (pendingTransfers ?? []).map((tr) => ({
        id: `tr:${tr.documentId}`,
        name: t('pharmacy:confirmTransfer.notice', { count: tr.lines.length }),
        subtitle: tr.senderName,
        statusLabel: tr.isSoloBothRoles
          ? t('pharmacy:confirmTransfer.samePerson')
          : t('pharmacy:queue.statusToConfirm'),
        statusTone: tr.isSoloBothRoles ? 'info' : 'warn',
      })),
    },
    {
      id: 'requests',
      label: t('pharmacy:queue.groupRequests'),
      count: stockRequests.length,
      items: stockRequests.map((req) => ({
        id: `req:${req.id}`,
        name: req.lines.map((l) => `${l.name} (${l.quantity})`).join(', '),
        subtitle:
          req.request.status === 'closed'
            ? (req.request.reason ?? '—')
            : req.sentLines.map((l) => `${l.name} (${l.quantity})`).join(', '),
        statusLabel:
          req.request.status === 'open'
            ? t('pharmacy:queue.statusWaiting')
            : req.request.status === 'sent'
              ? t('pharmacy:queue.statusSent')
              : t('pharmacy:queue.statusClosed'),
        statusTone:
          req.request.status === 'open'
            ? 'info'
            : req.request.status === 'sent'
              ? 'ok'
              : 'warn',
      })),
    },
  ]

  const effectiveStoreId =
    activeTab === 'store'
      ? (selectedStoreId ??
        (transferCount > 0
          ? `tr:${pendingTransfers![0].documentId}`
          : stockRequests[0]
            ? `req:${stockRequests[0].id}`
            : null))
      : null

  const activeTransfer = effectiveStoreId?.startsWith('tr:')
    ? ((pendingTransfers ?? []).find(
        (tr) => `tr:${tr.documentId}` === effectiveStoreId,
      ) ?? null)
    : null
  const activeRequest = effectiveStoreId?.startsWith('req:')
    ? (stockRequests.find((r) => `req:${r.id}` === effectiveStoreId) ?? null)
    : null

  const hasSelection =
    activeTab === 'patients' ? Boolean(openVisitId) : Boolean(effectiveStoreId)

  const handleQueueSelect = (id: string) => {
    if (activeTab === 'patients') {
      navigate(hospitalPath(normalizedCode, `pharmacy/dispense/${id}`))
      return
    }
    setSelectedStoreId(id)
    if (id.startsWith('tr:')) {
      const tr = (pendingTransfers ?? []).find(
        (item) => `tr:${item.documentId}` === id,
      )
      if (tr) initArrivedForTransfer(tr)
    }
  }

  const queueElement = (
    <QueueList
      ariaLabel={t('pharmacy:title')}
      tabs={
        <Tabs
          ariaLabel={t('pharmacy:title')}
          value={activeTab}
          onChange={(next) => {
            setActiveTab(next)
            if (next === 'store' && transferCount > 0 && !selectedStoreId) {
              setSelectedStoreId(`tr:${pendingTransfers![0].documentId}`)
              initArrivedForTransfer(pendingTransfers![0])
            }
          }}
          options={[
            {
              value: 'patients',
              label: t('pharmacy:queue.tabPatients'),
            },
            {
              value: 'store',
              label: t('pharmacy:queue.tabStore'),
              badge: storeBadgeCount,
            },
          ]}
        />
      }
      search={
        activeTab === 'patients' ? (
          <SearchBox
            label={t('pharmacy:searchLabel')}
            placeholder={t('pharmacy:searchPlaceholder')}
            value={query}
            onChange={setQuery}
            results={[]}
            emptyText=""
            onSelect={() => undefined}
            clearOnSelect={false}
          />
        ) : undefined
      }
      afterSearch={
        activeTab === 'patients' ? (
          <div className="flex items-center justify-between gap-2 px-1">
            <Button
              type="button"
              variant="other"
              size="sm"
              onClick={() => setPrintBlankKey(Date.now())}
            >
              {t('pharmacy:printBlankForms')}
            </Button>
          </div>
        ) : undefined
      }
      groups={activeTab === 'patients' ? patientGroups : storeGroups}
      selectedId={activeTab === 'patients' ? openVisitId : effectiveStoreId}
      onSelect={handleQueueSelect}
      emptyMessage={
        activeTab === 'patients'
          ? query.trim()
            ? t('pharmacy:searchNoMatches')
            : t('pharmacy:queue.nothingWaits')
          : t('pharmacy:queue.noStoreItems')
      }
    />
  )

  const renderTransferActionBar = (tr: PendingPharmacyTransfer) => {
    const hasChangedArrived = tr.lines.some((l) => {
      const raw = arrivedMap[`${l.productId}:${l.batchId}`]
      const val =
        raw === undefined || raw === ''
          ? l.sentQuantity
          : Math.trunc(Number(raw))
      return val !== l.sentQuantity
    })
    const hasMoreThanSent = tr.lines.some((l) => {
      const raw = arrivedMap[`${l.productId}:${l.batchId}`]
      const val =
        raw === undefined || raw === ''
          ? l.sentQuantity
          : Math.trunc(Number(raw))
      return val > l.sentQuantity
    })
    const saveLines = (useAllArrived: boolean) => {
      if (!clinicId) return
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
            documentId: tr.documentId,
            note: transferNote.trim() || null,
            lines: tr.lines.map((l) => ({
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
          setSelectedStoreId(null)
          setConfirmMoreOpen(false)
          appFeedback.showToast({
            message: t('pharmacy:confirmTransfer.savedToast'),
          })
        } catch {
          setTransferError(t('pharmacy:confirmTransfer.ownTransferError'))
        }
      })
    }

    if (tr.isSoloBothRoles || tr.senderSameAsViewer) {
      return <ActionBar help={t('pharmacy:confirmTransfer.ownTransferError')} />
    }

    return (
      <ActionBar
        help={
          confirmMoreOpen
            ? t('pharmacy:confirmTransfer.moreThanSentWarning')
            : t('pharmacy:confirmTransfer.sentBy', { name: tr.senderName })
        }
        actions={
          <>
            <Button
              type="button"
              variant={hasChangedArrived ? 'main' : 'other'}
              disabled={submitting}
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
                size="lg"
                disabled={submitting}
                onClick={() => saveLines(true)}
              >
                {t('pharmacy:confirmTransfer.allArrived')}
              </Button>
            ) : null}
          </>
        }
      />
    )
  }

  return (
    <>
      <QueuePage
        queue={queueElement}
        hasSelection={hasSelection}
        backLabel={t('pharmacy:queue.backToList')}
        onBack={() => {
          if (activeTab === 'patients') {
            navigate(hospitalPath(normalizedCode, 'pharmacy'))
          } else {
            setSelectedStoreId(null)
          }
        }}
        actionBar={
          activeTab === 'store' && activeTransfer ? (
            renderTransferActionBar(activeTransfer)
          ) : activeTab === 'store' &&
            activeRequest &&
            activeRequest.request.status === 'open' ? (
            <ActionBar
              help={t('pharmacy:askStore.openNotice', {
                lines: activeRequest.lines
                  .map((l) => `${l.name} (${l.quantity})`)
                  .join(', '),
              })}
              actions={
                <Button
                  type="button"
                  variant="other"
                  disabled={submitting}
                  onClick={() => takeBackRequest(activeRequest.id)}
                >
                  {t('pharmacy:askStore.takeBack')}
                </Button>
              }
            />
          ) : undefined
        }
      >
        {activeTab === 'patients' ? (
          openVisitId ? (
            <DispenseView
              key={openVisitId}
              visitIdOverride={openVisitId}
              embedded
            />
          ) : (
            <EmptyState
              title={
                query.trim()
                  ? t('pharmacy:searchNoMatches')
                  : t('pharmacy:queue.nothingWaits')
              }
              body={query.trim() ? '' : t('pharmacy:emptyBody')}
            />
          )
        ) : activeTransfer ? (
          <div className="flex flex-col gap-4">
            <div>
              <SectionHeading>
                {t('pharmacy:confirmTransfer.title')}
              </SectionHeading>
              <HelpText>
                {t('pharmacy:confirmTransfer.sentBy', {
                  name: activeTransfer.senderName,
                })}
              </HelpText>
            </div>
            {transferError ? <Notice tone="bad" title={transferError} /> : null}
            <SectionCard>
              <DataTable
                mobileCards
                rows={activeTransfer.lines.map((l) => ({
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
            </SectionCard>
            <Field
              label={t('pharmacy:confirmTransfer.noteOptional')}
              maxLength={500}
              value={transferNote}
              onChange={setTransferNote}
            />
          </div>
        ) : activeRequest ? (
          <div className="flex flex-col gap-3">
            <SectionHeading>{t('pharmacy:queue.groupRequests')}</SectionHeading>
            <Notice
              tone={
                activeRequest.request.status === 'open'
                  ? 'info'
                  : activeRequest.request.status === 'sent'
                    ? 'ok'
                    : 'warn'
              }
              title={
                activeRequest.request.status === 'open'
                  ? t('pharmacy:askStore.openNotice', {
                      lines: activeRequest.lines
                        .map((l) => `${l.name} (${l.quantity})`)
                        .join(', '),
                    })
                  : activeRequest.request.status === 'sent'
                    ? t('pharmacy:askStore.sentNotice', {
                        lines: activeRequest.sentLines
                          .map((l) => `${l.name} (${l.quantity})`)
                          .join(', '),
                      })
                    : t('pharmacy:askStore.closedNotice', {
                        reason: activeRequest.request.reason ?? '—',
                      })
              }
            />
          </div>
        ) : (
          <EmptyState title={t('pharmacy:queue.noStoreItems')} body="" />
        )}
      </QueuePage>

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
              results={emergencyPatients.map((pt) => ({
                id: pt.id,
                name: pt.full_name,
                meta: [pt.patient_number, pt.phone].filter(Boolean).join(' · '),
              }))}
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
