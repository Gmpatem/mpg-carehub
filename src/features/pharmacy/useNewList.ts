import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { hospitalPath } from '@/config/hospital'
import { findLatestOpenVisitForPatient } from '@/db/cashier'
import { clearPersonDraft, readPersonDraft, savePersonDraft } from '@/db/drafts'
import type { ClinicRecord, PatientRecord, VisitRecord } from '@/db/types'
import { billItemsOf, type DrugDraft } from '@/features/pharmacy/drugDrafts'
import { careComesFirst } from '@/features/pharmacy/waitingStatus'
import { formatMoney } from '@/lib/money'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { picksTotal } from '@/rules/dispense'
import { roleAllowsAction, type RoleCode } from '@/rules/permissions'
import { addBillItemsOp, openVisitOp } from '@/sync/cashierOps'
import { useSyncSnapshot } from '@/sync/receiver'

const DRAFT_SCREEN = 'pharmacy:new-list'

export type NewListWho = 'find' | 'new' | 'walk_in'

export interface NewListDraft {
  who: NewListWho
  patient: PatientRecord | null
  buyerName: string
  drugs: DrugDraft[]
}

const EMPTY: NewListDraft = {
  who: 'find',
  patient: null,
  buyerName: '',
  drugs: [],
}

/** The list a pharmacist makes from a paper: kept while typing, then sent. */
export function useNewList({
  hospitalCode,
  clinic,
  staffId,
  roles,
  deviceId,
}: {
  hospitalCode: string
  clinic: ClinicRecord
  staffId: string
  roles: readonly string[]
  deviceId?: string
}) {
  const { t, i18n } = useTranslation(['pharmacy'])
  const navigate = useNavigate()
  const [draft, setDraft] = useState<NewListDraft>(EMPTY)
  const latest = useRef(draft)
  const [openVisit, setOpenVisit] = useState<VisitRecord | null>(null)
  const { submitting, runLocked } = useSubmitLock()
  const online = useSyncSnapshot(hospitalCode).online
  const timeZone = clinic.time_zone ?? null

  /** Two quick scans come in before the page is drawn again. */
  const change = useCallback(
    (step: (prev: NewListDraft) => NewListDraft) => {
      const next = step(latest.current)
      latest.current = next
      setDraft(next)
      const empty =
        !next.patient && !next.buyerName.trim() && next.drugs.length === 0
      void (empty
        ? clearPersonDraft(hospitalCode, staffId, DRAFT_SCREEN)
        : savePersonDraft(hospitalCode, staffId, DRAFT_SCREEN, { ...next }))
    },
    [hospitalCode, staffId],
  )

  useEffect(() => {
    let cancelled = false
    void readPersonDraft(hospitalCode, staffId, DRAFT_SCREEN).then((found) => {
      const saved = found?.data as Partial<NewListDraft> | undefined
      if (cancelled || !Array.isArray(saved?.drugs)) return
      // A scan can be in before the saved list is read.
      const { drugs, ...rest } = { ...EMPTY, ...saved }
      const next = { ...rest, drugs: [...drugs, ...latest.current.drugs] }
      latest.current = next
      setDraft(next)
    })
    return () => {
      cancelled = true
    }
  }, [hospitalCode, staffId])

  const patientId = draft.patient?.id ?? ''
  useEffect(() => {
    setOpenVisit(null)
    if (!patientId) return
    let cancelled = false
    void findLatestOpenVisitForPatient(hospitalCode, patientId, timeZone).then(
      (visit) => {
        if (!cancelled) setOpenVisit(visit)
      },
    )
    return () => {
      cancelled = true
    }
  }, [hospitalCode, patientId, timeZone])

  const isWalkIn = draft.who === 'walk_in'
  const visit = isWalkIn ? null : openVisit
  /** Admitted and emergency patients get the drugs now, paid or not. */
  const giveNow = Boolean(visit && careComesFirst(visit))
  const canTakePayment = roleAllowsAction(roles as RoleCode[], 'payment.record')
  const unpriced = draft.drugs.some((d) => d.unitPrice === null)
  /** Without internet the cashier would never see a list without a name. */
  const walkInOffline = isWalkIn && !online && !canTakePayment
  const complete =
    draft.drugs.length > 0 &&
    (isWalkIn || draft.patient !== null) &&
    (!unpriced || giveNow)

  const finish = (takePayment: boolean) => {
    if (!complete || (!takePayment && walkInOffline)) return
    if (visit && giveNow) {
      void clearPersonDraft(hospitalCode, staffId, DRAFT_SCREEN)
      void navigate(
        hospitalPath(hospitalCode, `pharmacy/dispense/${visit.id}`),
        { state: { newListItems: draft.drugs } },
      )
      return
    }
    void runLocked(async () => {
      const items = billItemsOf(draft.drugs, null)
      const actor = { hospitalCode, clinicId: clinic.id, staffId, deviceId }
      let bill = { id: visit?.id ?? '', number: visit?.visit_number ?? '' }
      if (visit) {
        await addBillItemsOp({ ...actor, visitId: visit.id, items })
      } else {
        const opened = await openVisitOp({
          ...actor,
          patientId: isWalkIn ? null : patientId,
          isWalkIn,
          buyerName: isWalkIn ? draft.buyerName.trim() || null : null,
          isEmergency: false,
          items,
        })
        bill = { id: opened.visitId, number: opened.visitNumber }
      }
      await clearPersonDraft(hospitalCode, staffId, DRAFT_SCREEN)
      if (takePayment) {
        void navigate(hospitalPath(hospitalCode, `cashier/bill/${bill.id}`), {
          state: { openPayment: true },
        })
        return
      }
      appFeedback.showToast({
        message: t(
          visit
            ? online
              ? 'pharmacy:newList.addedToVisitToast'
              : 'pharmacy:newList.addedToVisitOfflineToast'
            : online
              ? 'pharmacy:newList.sentToast'
              : 'pharmacy:newList.savedOfflineToast',
          {
            number: bill.number,
            total: formatMoney(
              picksTotal(draft.drugs),
              clinic.currency,
              i18n.language,
              true,
            ),
          },
        ),
      })
      void navigate(hospitalPath(hospitalCode, 'pharmacy'))
    })
  }

  return {
    draft,
    latest,
    change,
    discard: () => change(() => EMPTY),
    visit,
    giveNow,
    online,
    canTakePayment,
    unpriced,
    walkInOffline,
    complete,
    submitting,
    finish,
  }
}

export type NewList = ReturnType<typeof useNewList>
