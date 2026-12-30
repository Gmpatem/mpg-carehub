import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { Segment } from '@/components/shared/Segment'
import { ToneArea } from '@/components/shared/ToneArea'
import {
  ActionLink,
  WsField,
  WsFieldLabel,
  WsSplitPopupBody,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import {
  billDraftScreen,
  findUnsavedBillOfPatient,
  type PendingVisitMeta,
} from '@/db/billDrafts'
import {
  findLatestOpenVisitForPatient,
  useBillDetail,
  usePendingBillPatientInfo,
} from '@/db/cashier'
import { clearPersonDraft, readPersonDraft, savePersonDraft } from '@/db/drafts'
import { BillLinesEditor } from '@/features/cashier/BillLinesEditor'
import { DiscardDraftPopup } from '@/features/cashier/DiscardDraftPopup'
import { PatientFinder } from '@/features/cashier/PatientFinder'
import { QuickPatientForm } from '@/features/cashier/QuickPatientForm'
import { useBillLineEditing } from '@/features/cashier/useBillLineEditing'
import { useBillScan } from '@/features/cashier/useBillScan'
import { usePatientLines } from '@/i18n/usePatientLines'
import { formatMoney } from '@/lib/money'
import { useSubmitLock } from '@/lib/useSubmitLock'
import {
  billDraftPayload,
  billDraftSums,
  type BillDraftLine,
} from '@/rules/billDraft'
import { addBillItemsOp } from '@/sync/cashierOps'

interface Target {
  visitId: string
  /** Null on a bill that is saved already. */
  pending: PendingVisitMeta | null
}

const WALK_IN: PendingVisitMeta = {
  patient_id: null,
  is_walk_in: true,
  buyer_name: null,
  is_emergency: false,
}

export interface NewBillPopupProps {
  hospitalCode: string
  clinicId: string
  currency: string
  timeZone: string | null
  staffId: string
  deviceId?: string
  /** Unfinished bill to go on with. */
  draftVisitId?: string
  /** Patient chosen before the pop-up opened. */
  initialPatientId?: string
  onClose: () => void
  /** The bill is saved, or for a walk-in ready to be paid. */
  onDone: (
    visitId: string,
    next: { takePayment: boolean; pendingVisit: PendingVisitMeta | null },
  ) => void
}

export function NewBillPopup({
  hospitalCode,
  clinicId,
  currency,
  timeZone,
  staffId,
  deviceId,
  draftVisitId,
  initialPatientId,
  onClose,
  onDone,
}: NewBillPopupProps) {
  const { t, i18n } = useTranslation(['cashier', 'common'])
  const { nameOf, numberSexAgeLine } = usePatientLines(timeZone)
  const [mode, setMode] = useState<'find' | 'new' | 'walk_in'>('find')
  const [target, setTarget] = useState<Target | null>(null)
  const [buyerName, setBuyerName] = useState('')
  const buyerInput = useRef({ value: '', revision: 0 })
  const [lines, setLines] = useState<BillDraftLine[]>([])
  const [askDiscard, setAskDiscard] = useState(false)
  const { submitting, runLocked } = useSubmitLock()

  const { data: detail } = useBillDetail(
    hospitalCode,
    clinicId,
    target?.visitId,
  )
  const pendingInfo = usePendingBillPatientInfo(
    hospitalCode,
    clinicId,
    target?.pending?.patient_id,
  )
  const visit = detail?.visit ?? null
  const patient = detail?.patient ?? pendingInfo?.patient ?? null
  const olderDebt = visit
    ? (detail?.olderDebtTotal ?? 0)
    : (pendingInfo?.olderDebtTotal ?? 0)
  const isWalkIn = Boolean(visit?.is_walk_in ?? target?.pending?.is_walk_in)
  const allowUnpriced = Boolean(
    visit && (visit.is_emergency || visit.admitted_at),
  )
  const savedItems = (detail?.billItems ?? []).filter((i) => !i.cancelled_at)
  const sums = billDraftSums(lines)
  const total =
    (detail?.totals?.total ?? 0) + (detail?.roomSoFar ?? 0) + sums.total

  /** Every change is kept on this computer at once. */
  const keep = useCallback(
    async (where: Target, nextLines: BillDraftLine[], nextBuyer: string) => {
      const screen = billDraftScreen(where.visitId)
      if (nextLines.length === 0 && !nextBuyer.trim()) {
        await clearPersonDraft(hospitalCode, staffId, screen)
        return
      }
      await savePersonDraft(hospitalCode, staffId, screen, {
        items: nextLines,
        buyerName: nextBuyer,
        ...(where.pending ? { pendingVisit: where.pending } : {}),
      })
    },
    [hospitalCode, staffId],
  )

  const editing = useBillLineEditing({
    hospitalCode,
    lines,
    allowUnpriced,
    onChange: (change) =>
      setLines((prev) => {
        const next = change(prev)
        if (target) void keep(target, next, buyerName)
        return next
      }),
  })

  /** Opens the bill this belongs to and brings along what is typed already. */
  const moveTo = async (next: Target) => {
    const buyerRevision = buyerInput.current.revision
    const draft = await readPersonDraft(
      hospitalCode,
      staffId,
      billDraftScreen(next.visitId),
    )
    const walkIn = Boolean(next.pending?.is_walk_in)
    const kept = Array.isArray(draft?.data.items)
      ? (draft.data.items as BillDraftLine[])
      : []
    const typed = lines.filter(
      (l) =>
        (!walkIn || l.kind === 'product') && !kept.some((k) => k.id === l.id),
    )
    const nextLines = [...kept, ...typed]
    const nextBuyer =
      walkIn && buyerInput.current.revision !== buyerRevision
        ? buyerInput.current.value
        : typeof draft?.data.buyerName === 'string'
          ? draft.data.buyerName
          : walkIn
            ? buyerInput.current.value
            : ''
    if (target && target.visitId !== next.visitId) {
      await clearPersonDraft(
        hospitalCode,
        staffId,
        billDraftScreen(target.visitId),
      )
    }
    setTarget(next)
    setLines(nextLines)
    buyerInput.current.value = nextBuyer
    setBuyerName(nextBuyer)
    if (typed.length > 0 || (walkIn && nextBuyer.trim()))
      await keep(next, nextLines, nextBuyer)
  }

  /** A patient never gets a second open bill. */
  const choosePatient = async (patientId: string) => {
    const open = await findLatestOpenVisitForPatient(
      hospitalCode,
      patientId,
      timeZone,
    )
    const unsaved = open
      ? null
      : await findUnsavedBillOfPatient(hospitalCode, staffId, patientId)
    await moveTo({
      visitId: open?.id ?? unsaved ?? crypto.randomUUID(),
      pending: open
        ? null
        : { ...WALK_IN, patient_id: patientId, is_walk_in: false },
    })
  }

  const startedRef = useRef(false)
  useEffect(() => {
    if (startedRef.current) return
    startedRef.current = true
    if (initialPatientId) {
      void choosePatient(initialPatientId)
    } else if (draftVisitId) {
      void readPersonDraft(
        hospitalCode,
        staffId,
        billDraftScreen(draftVisitId),
      ).then((draft) => {
        const pending =
          (draft?.data.pendingVisit as PendingVisitMeta | undefined) ?? null
        if (pending?.is_walk_in) setMode('walk_in')
        void moveTo({ visitId: draftVisitId, pending })
      })
    }
    // Only once, when the pop-up opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const leaveTarget = () => {
    if (target) {
      void clearPersonDraft(
        hospitalCode,
        staffId,
        billDraftScreen(target.visitId),
      )
    }
    setTarget(null)
  }

  const changeMode = (next: 'find' | 'new' | 'walk_in') => {
    setMode(next)
    if (next === 'walk_in') {
      void moveTo({ visitId: crypto.randomUUID(), pending: WALK_IN })
    } else if (isWalkIn) {
      leaveTarget()
    }
  }

  const canFinish =
    target !== null &&
    !submitting &&
    (lines.length > 0 || (visit !== null && savedItems.length > 0))

  const finish = (takePayment: boolean) => {
    if (editing.waitForStock(() => finishRef.current(takePayment))) return
    if (!target || !canFinish) return
    void runLocked(async () => {
      const pendingVisit =
        target.pending && isWalkIn
          ? { ...target.pending, buyer_name: buyerName.trim() || null }
          : target.pending
      if (isWalkIn && !visit) {
        // Saved together with its payment; until then it stays unfinished.
        await keep({ ...target, pending: pendingVisit }, lines, buyerName)
        onDone(target.visitId, { takePayment: true, pendingVisit })
        return
      }
      if (lines.length > 0) {
        await addBillItemsOp({
          hospitalCode,
          clinicId,
          staffId,
          deviceId,
          visitId: target.visitId,
          items: billDraftPayload(lines),
          clearDraftScreen: billDraftScreen(target.visitId),
          pendingVisit: visit ? undefined : (pendingVisit ?? undefined),
        })
      }
      onDone(target.visitId, { takePayment, pendingVisit: null })
    })
  }

  const finishRef = useRef(finish)
  useEffect(() => {
    finishRef.current = finish
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'F4' || e.repeat) return
      e.preventDefault()
      finishRef.current(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const onScan = useBillScan({
    hospitalCode,
    clinicId,
    ready: target !== null,
    onAdd: (opt) => editing.add(opt, true),
  })

  const who = isWalkIn
    ? buyerName.trim() || t('cashier:status.walk_in')
    : patient
      ? nameOf(patient)
      : ''

  return (
    <>
      <Popup
        open
        size="lg"
        bodyScroll={false}
        title={t('cashier:newBill')}
        subtitle={
          lines.length > 0 ? t('cashier:ws.draftSavedLocally') : undefined
        }
        closeLabel={t('common:actions.close')}
        onClose={onClose}
        onScan={onScan}
        footerStart={
          <div className="flex min-w-0 flex-col">
            <WsText tone="quiet" truncate>
              {[
                who,
                visit
                  ? t('cashier:bill.title', { number: visit.visit_number })
                  : t('cashier:newBill'),
              ]
                .filter(Boolean)
                .join(' · ')}
            </WsText>
            <WsText size="sum" weight="bold" numeric>
              {formatMoney(total, currency, i18n.language, true)}
            </WsText>
          </div>
        }
        footerCenter={
          lines.length > 0 ? (
            <ActionLink tone="danger" onClick={() => setAskDiscard(true)}>
              {t('cashier:ws.discardDraft')}
            </ActionLink>
          ) : null
        }
        footer={
          <>
            {isWalkIn ? null : (
              <Button
                type="button"
                variant="other"
                disabled={!canFinish || lines.length === 0}
                onClick={() => finish(false)}
              >
                {t('cashier:ws.payLater')}
              </Button>
            )}
            <Button
              type="button"
              variant="main"
              disabled={!canFinish}
              loading={submitting}
              onClick={() => finish(true)}
            >
              {t('cashier:bill.takePayment')} F4
            </Button>
          </>
        }
      >
        <WsSplitPopupBody
          left={
            target && !isWalkIn ? (
              <>
                <WsFieldLabel>{t('cashier:columns.patient')}</WsFieldLabel>
                {patient ? (
                  <ToneArea tone="main">
                    <div className="flex flex-col items-start gap-1.5">
                      <WsText size="item" weight="bold">
                        {nameOf(patient)}
                      </WsText>
                      <WsText tone="quiet">{numberSexAgeLine(patient)}</WsText>
                      {olderDebt > 0 ? (
                        <WsText tone="warn" numeric>
                          {t('cashier:ws.olderBalance', {
                            amount: formatMoney(
                              olderDebt,
                              currency,
                              i18n.language,
                              true,
                            ),
                          })}
                        </WsText>
                      ) : null}
                      <ActionLink
                        onClick={() => {
                          leaveTarget()
                          setMode('find')
                        }}
                      >
                        {t('cashier:ws.changePatient')}
                      </ActionLink>
                    </div>
                  </ToneArea>
                ) : null}
                {visit ? (
                  <WsText tone="quiet">
                    {t('cashier:ws.openBillUsed', {
                      number: visit.visit_number,
                    })}
                  </WsText>
                ) : null}
              </>
            ) : (
              <>
                <Segment<'find' | 'new' | 'walk_in'>
                  ariaLabel={t('cashier:ws.whoIsItFor')}
                  value={mode}
                  onChange={changeMode}
                  options={[
                    { value: 'find', label: t('cashier:ws.segFind') },
                    { value: 'new', label: t('cashier:ws.segNewPatient') },
                    { value: 'walk_in', label: t('cashier:ws.segWalkIn') },
                  ]}
                />
                {mode === 'find' ? (
                  <>
                    <PatientFinder
                      hospitalCode={hospitalCode}
                      timeZone={timeZone}
                      currency={currency}
                      onPick={(p) => void choosePatient(p.id)}
                    />
                    <WsText tone="quiet">
                      {t('cashier:ws.selectPatientToStart')}
                    </WsText>
                  </>
                ) : mode === 'new' ? (
                  <QuickPatientForm
                    formId="new-bill-patient"
                    hospitalCode={hospitalCode}
                    clinicId={clinicId}
                    timeZone={timeZone}
                    staffId={staffId}
                    deviceId={deviceId}
                    submitLabel={t('cashier:ws.usePatient')}
                    onReady={choosePatient}
                  />
                ) : (
                  <>
                    <WsField
                      label={t('cashier:bill.buyerNameLabel')}
                      maxLength={160}
                      value={buyerName}
                      onChange={(name) => {
                        buyerInput.current = {
                          value: name,
                          revision: buyerInput.current.revision + 1,
                        }
                        setBuyerName(name)
                        if (target) void keep(target, lines, name)
                      }}
                    />
                    <ToneArea tone="main">
                      <div className="flex flex-col gap-1">
                        <WsText weight="bold" tone="main">
                          {t('cashier:newPatient.walkInSale')}
                        </WsText>
                        <WsText tone="quiet">
                          {t('cashier:ws.walkInHint')}
                        </WsText>
                      </div>
                    </ToneArea>
                  </>
                )}
              </>
            )
          }
          right={
            <BillLinesEditor
              hospitalCode={hospitalCode}
              clinicId={clinicId}
              currency={currency}
              searchLabel={t('cashier:ws.searchBillItems')}
              emptyText={
                target
                  ? t('cashier:bill.noItems')
                  : t('cashier:ws.selectPatientToStart')
              }
              lines={lines}
              savedItems={savedItems}
              onlyProducts={isWalkIn}
              quickAddCount={5}
              quickAddProducts={isWalkIn}
              disabled={!target}
              focusKey={isWalkIn ? '' : (target?.visitId ?? '')}
              onAdd={editing.add}
              onQuantity={editing.setQuantity}
              onUnit={editing.setUnit}
              onRemove={editing.remove}
            />
          }
        />
      </Popup>
      {editing.stockQuestion}
      {askDiscard ? (
        <DiscardDraftPopup
          onClose={() => setAskDiscard(false)}
          onDiscard={() => {
            leaveTarget()
            onClose()
          }}
        />
      ) : null}
    </>
  )
}
