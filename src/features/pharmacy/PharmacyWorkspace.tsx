import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate, useParams } from 'react-router'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { isPopupOpen } from '@/components/shared/Popup'
import { QueuePage } from '@/components/shared/QueuePage'
import { SharedIcon, WsEmptyState } from '@/components/shared/WorkspaceParts'
import { WsPageCard } from '@/components/shared/WorkRowParts'
import { Button } from '@/components/ui/button'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { useHospitalRecord } from '@/db/hospital'
import {
  markHandoverSeen,
  usePharmacyHandover,
  usePharmacyWaitingList,
} from '@/db/pharmacy'
import { usePendingTransfersForPharmacy, useStockRequests } from '@/db/stock'
import { useActiveStaff } from '@/db/useActiveStaff'
import { backfillVisitTotalsIfPending } from '@/db/visitTotals'
import { DispensePanel } from '@/features/pharmacy/DispensePanel'
import type { DrugDraft } from '@/features/pharmacy/drugDrafts'
import { EmergencyPopup } from '@/features/pharmacy/EmergencyPopup'
import { HandoverCard } from '@/features/pharmacy/HandoverCard'
import { HandoverPopup } from '@/features/pharmacy/HandoverPopup'
import type { PatientTools } from '@/features/pharmacy/patientTools'
import { StockRequestPanel } from '@/features/pharmacy/StockRequestPanel'
import { StoreTransferPanel } from '@/features/pharmacy/StoreTransferPanel'
import { WaitingQueue } from '@/features/pharmacy/WaitingQueue'
import { sortWaiting } from '@/features/pharmacy/waitingStatus'
import { useAppHeader } from '@/lib/appHeaderContext'
import { registerScannerClaim } from '@/lib/scanner'
import { usePanelLayout } from '@/lib/usePanelLayout'

/** Handovers whose pop-up opened by itself once; afterwards the card is enough. */
const shownHandovers = new Set<string>()

/** Waiting for drugs: the list on the left, the open patient beside it. */
export function PharmacyWorkspace({ patients }: { patients: PatientTools }) {
  const { code = '', visitId: routeVisitId = '' } = useParams()
  const hospitalCode = normalizeHospitalCode(code)
  const { t } = useTranslation(['pharmacy', 'common'])
  const navigate = useNavigate()
  const location = useLocation()
  const { setHeader } = useAppHeader()
  const clinic = useHospitalRecord(hospitalCode)
  const clinicId = clinic?.id ?? ''
  const { staffId, roles, deviceId } = useActiveStaff(hospitalCode)
  const onePanel = usePanelLayout() === 'phone'

  const [tab, setTab] = useState<'patients' | 'store'>('patients')
  const [query, setQuery] = useState('')
  const [storeId, setStoreId] = useState('')
  const [emergencyOpen, setEmergencyOpen] = useState(false)
  const [handoverOpen, setHandoverOpen] = useState(false)

  const { rows, loading } = usePharmacyWaitingList(
    hospitalCode,
    clinicId,
    query,
  )
  const transfers =
    usePendingTransfersForPharmacy(hospitalCode, clinicId, staffId) ?? []
  const requests = useStockRequests(hospitalCode, { includeRecentDay: true })
  const handover = usePharmacyHandover(
    hospitalCode,
    clinicId,
    staffId,
    clinic?.time_zone ?? null,
  )

  // The first patient opens by itself and stays open: a change in the list must
  // never swap the patient under the hands of the pharmacist.
  const { ready, unpaid } = sortWaiting(rows)
  const waitingIds = [...ready, ...unpaid].map((r) => r.visit_id)
  const [pinnedId, setPinnedId] = useState('')
  if (!onePanel && !routeVisitId && !pinnedId && waitingIds[0] && !query) {
    setPinnedId(waitingIds[0])
  }
  const visitId =
    tab === 'patients' ? routeVisitId || (onePanel ? '' : pinnedId) : ''

  const storeIds = [
    ...transfers.map((tr) => `tr:${tr.documentId}`),
    ...requests.map((r) => `req:${r.id}`),
  ]
  const openStoreId = storeIds.includes(storeId)
    ? storeId
    : (!onePanel && storeIds[0]) || ''
  const transfer = transfers.find((r) => `tr:${r.documentId}` === openStoreId)
  const request = requests.find((r) => `req:${r.id}` === openStoreId)

  const openPath = (path: string, state?: object) =>
    void navigate(hospitalPath(hospitalCode, path), { state })
  const openVisit = (id: string) => openPath(`pharmacy/dispense/${id}`)
  const leaveVisit = () => {
    setPinnedId(waitingIds.find((id) => id !== visitId) ?? '')
    openPath('pharmacy')
  }

  useEffect(() => {
    if (clinicId) void backfillVisitTotalsIfPending(hospitalCode)
  }, [hospitalCode, clinicId])

  useEffect(() => {
    const go = (path: string) =>
      void navigate(hospitalPath(hospitalCode, `pharmacy/${path}`))
    setHeader({
      title: t('pharmacy:title'),
      flush: true,
      actions: (
        <>
          <Button type="button" variant="other" onClick={() => go('ask-store')}>
            <SharedIcon name="package" />
            <span>{t('pharmacy:askStore.button')}</span>
          </Button>
          <Button
            type="button"
            variant="other"
            onClick={() => setEmergencyOpen(true)}
          >
            <SharedIcon name="plus" />
            <span>{t('pharmacy:emergency')}</span>
          </Button>
          <Button
            type="button"
            variant="main"
            shortcut="F2"
            onClick={() => go('new')}
          >
            {t('pharmacy:newList.button')}
          </Button>
        </>
      ),
    })
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'F2' || isPopupOpen()) return
      e.preventDefault()
      go('new')
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [setHeader, t, navigate, hospitalCode])

  // An open patient takes the scans; without one a scan starts a new list.
  useEffect(() => {
    if (!clinicId || visitId) return
    return registerScannerClaim({
      onScan: (ev) => {
        if (!ev.ok || isPopupOpen()) return
        void navigate(hospitalPath(hospitalCode, 'pharmacy/new'), {
          state: { scannedBarcode: ev.code },
        })
      },
    })
  }, [clinicId, visitId, navigate, hospitalCode])

  // The note opens by itself for the person who starts, not in the middle of
  // the work of somebody who is here already.
  const startLooked = useRef('')
  useEffect(() => {
    if (handover === undefined || startLooked.current === staffId) return
    startLooked.current = staffId
    if (!handover?.shift.note) return
    const key = `${staffId}:${handover.shift.id}`
    if (shownHandovers.has(key)) return
    shownHandovers.add(key)
    setHandoverOpen(true)
  }, [handover, staffId])

  if (!clinic || !staffId) return <LoadingRows rows={6} />

  const forwarded = (
    location.state as { newListItems?: DrugDraft[] } | null | undefined
  )?.newListItems
  const queue = (
    <WaitingQueue
      clinic={clinic}
      tab={tab}
      onTab={(next) => {
        setTab(next)
        setStoreId('')
      }}
      query={query}
      onQuery={setQuery}
      ready={ready}
      unpaid={unpaid}
      transfers={transfers}
      requests={requests}
      selectedId={tab === 'patients' ? visitId : openStoreId}
      onSelect={tab === 'patients' ? openVisit : setStoreId}
    />
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {handover ? (
        <WsPageCard>
          <HandoverCard
            handover={handover}
            timeZone={clinic.time_zone ?? null}
            onView={() => setHandoverOpen(true)}
          />
        </WsPageCard>
      ) : null}
      <QueuePage
        queue={queue}
        hasSelection={Boolean(tab === 'patients' ? visitId : openStoreId)}
        backLabel={t('pharmacy:queue.backToList')}
        onBack={() => (tab === 'patients' ? leaveVisit() : setStoreId(''))}
      >
        {visitId ? (
          <DispensePanel
            key={visitId}
            hospitalCode={hospitalCode}
            clinic={clinic}
            visitId={visitId}
            staffId={staffId}
            roles={roles}
            deviceId={deviceId}
            forwarded={forwarded}
            onLeave={leaveVisit}
          />
        ) : tab === 'store' && transfer ? (
          <StoreTransferPanel
            key={transfer.documentId}
            hospitalCode={hospitalCode}
            clinic={clinic}
            staffId={staffId}
            deviceId={deviceId}
            transfer={transfer}
          />
        ) : tab === 'store' && request ? (
          <StockRequestPanel
            key={request.id}
            hospitalCode={hospitalCode}
            clinic={clinic}
            staffId={staffId}
            deviceId={deviceId}
            row={request}
          />
        ) : loading ? (
          <LoadingRows rows={6} />
        ) : (
          <WsEmptyState
            icon={tab === 'patients' ? 'receipt' : 'package'}
            title={t(
              tab === 'patients'
                ? 'pharmacy:queue.nothingWaits'
                : 'pharmacy:queue.noStoreItems',
            )}
            body={tab === 'patients' ? t('pharmacy:emptyBody') : undefined}
          />
        )}
      </QueuePage>

      {emergencyOpen ? (
        <EmergencyPopup
          hospitalCode={hospitalCode}
          clinic={clinic}
          staffId={staffId}
          deviceId={deviceId}
          patients={patients}
          onOpened={(id) => {
            setEmergencyOpen(false)
            setTab('patients')
            openVisit(id)
          }}
          onClose={() => setEmergencyOpen(false)}
        />
      ) : null}
      {handoverOpen && handover ? (
        <HandoverPopup
          hospitalCode={hospitalCode}
          clinic={clinic}
          handover={handover}
          onContinue={() => {
            setHandoverOpen(false)
            void markHandoverSeen(hospitalCode, staffId, handover.shift.id)
          }}
          onClose={() => setHandoverOpen(false)}
        />
      ) : null}
    </div>
  )
}
