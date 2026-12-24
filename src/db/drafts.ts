import { normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, notifyHospitalDbChanged } from '@/db/database'
import type { DraftRecord } from '@/db/types'

export function personDraftKey(staffId: string, screen: string): string {
  return `${staffId}:${screen}`
}

export async function savePersonDraft(
  hospitalCode: string,
  staffId: string,
  screen: string,
  data: Record<string, unknown>,
): Promise<void> {
  const code = normalizeHospitalCode(hospitalCode)
  const db = getHospitalDb(code)
  const record: DraftRecord = {
    key: personDraftKey(staffId, screen),
    staff_id: staffId,
    screen,
    data,
    updated_at: new Date().toISOString(),
  }
  await db.drafts.put(record)
  notifyHospitalDbChanged(code)
}

export async function readPersonDraft(
  hospitalCode: string,
  staffId: string,
  screen: string,
): Promise<DraftRecord | null> {
  const code = normalizeHospitalCode(hospitalCode)
  const db = getHospitalDb(code)
  const found = await db.drafts.get(personDraftKey(staffId, screen))
  return found ?? null
}

export async function clearPersonDraft(
  hospitalCode: string,
  staffId: string,
  screen: string,
): Promise<void> {
  const code = normalizeHospitalCode(hospitalCode)
  const db = getHospitalDb(code)
  await db.drafts.delete(personDraftKey(staffId, screen))
  notifyHospitalDbChanged(code)
}
