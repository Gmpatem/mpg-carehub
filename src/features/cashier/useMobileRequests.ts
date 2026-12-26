import { useEffect, useMemo, useRef, useState } from 'react'
import { useVisitPaymentRequests } from '@/db/cashier'
import { getHospitalDb } from '@/db/database'
import type { PaymentRecord } from '@/db/types'
import { checkMobileMoneyRequest } from '@/sync/mobileMoney'

const STOPPED_KEY = 'mm-stopped-waiting'

/** Payment requests of one bill, and which ones nobody waits for here. */
export function useMobileRequests({
  hospitalCode,
  staffId,
  visitId,
  payments,
  onPaid,
}: {
  hospitalCode: string
  staffId: string
  visitId: string
  payments: readonly PaymentRecord[] | undefined
  /** A request that waited while this bill was on the screen is now paid. */
  onPaid: (payment: PaymentRecord) => void
}) {
  // Right after another bill is chosen the list is still that of the last one.
  const allRequests = useVisitPaymentRequests(hospitalCode, visitId)
  const requests = useMemo(
    () => allRequests.filter((r) => r.visit_id === visitId),
    [allRequests, visitId],
  )
  const waiting = requests.find((r) => r.state === 'waiting') ?? null
  const [stoppedIds, setStoppedIds] = useState<string[]>([])
  const [checking, setChecking] = useState(false)
  const seenWaitingRef = useRef(new Set<string>())
  const onPaidRef = useRef(onPaid)

  useEffect(() => {
    onPaidRef.current = onPaid
  })

  useEffect(() => {
    if (!hospitalCode) return
    let cancelled = false
    void getHospitalDb(hospitalCode)
      .device_settings.get(STOPPED_KEY)
      .then((rec) => {
        if (!cancelled && Array.isArray(rec?.value)) {
          setStoppedIds(rec.value.filter((x) => typeof x === 'string'))
        }
      })
    return () => {
      cancelled = true
    }
  }, [hospitalCode])

  useEffect(() => {
    const seen = seenWaitingRef.current
    for (const request of requests) {
      if (request.state === 'waiting') {
        seen.add(request.id)
      } else if (request.state === 'paid' && seen.has(request.id)) {
        const payment = payments?.find((p) => p.id === request.payment_id)
        if (!payment) continue
        seen.delete(request.id)
        onPaidRef.current(payment)
      }
    }
  }, [requests, payments])

  return {
    waiting,
    latest: requests[0] ?? null,
    stoppedWaiting: waiting !== null && stoppedIds.includes(waiting.id),
    checking,
    check: async () => {
      if (!waiting) return
      setChecking(true)
      try {
        await checkMobileMoneyRequest({
          hospitalCode,
          staffId,
          requestId: waiting.id,
        })
      } finally {
        setChecking(false)
      }
    },
    /** Only this computer stops waiting; the phone can still pay. */
    stopWaiting: async () => {
      if (!waiting) return
      const next = [...new Set([...stoppedIds, waiting.id])]
      setStoppedIds(next)
      await getHospitalDb(hospitalCode).device_settings.put({
        key: STOPPED_KEY,
        value: next,
      })
    },
  }
}
