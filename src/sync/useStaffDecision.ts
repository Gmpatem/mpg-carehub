import { useState } from 'react'
import type { StaffRequestRecord } from '@/db/types'
import { useSubmitLock } from '@/lib/useSubmitLock'
import {
  approveStaffRequestOp,
  refuseStaffRequestOp,
  keepStaffRequestOp,
  undoStaffRequestOp,
} from '@/sync/officeDecisionsOps'

/** Dashboard and Staff use the same operations and synchronous submission lock. */
export function useStaffDecision(
  hospitalCode: string,
  clinicId: string,
  staffId: string,
  onComplete: (request: StaffRequestRecord, positive: boolean) => void,
) {
  const { submitting, runLocked } = useSubmitLock()
  const [failed, setFailed] = useState(false)
  const decide = (request: StaffRequestRecord, positive: boolean) => {
    if (request.status !== 'waiting' && request.status !== 'approved_away')
      return
    void runLocked(async () => {
      setFailed(false)
      try {
        const op =
          request.status === 'approved_away'
            ? positive
              ? keepStaffRequestOp
              : undoStaffRequestOp
            : positive
              ? approveStaffRequestOp
              : refuseStaffRequestOp
        await op({ hospitalCode, clinicId, staffId, requestId: request.id })
        onComplete(request, positive)
      } catch {
        setFailed(true)
      }
    })
  }
  return { submitting, failed, decide, clearFailure: () => setFailed(false) }
}
