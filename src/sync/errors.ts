import { normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb } from '@/db/database'
import type { LocalAppErrorRecord } from '@/db/types'
import { callStaffRpc } from '@/sync/client'

export const APP_ERROR_ALLOWED_KEYS = [
  'error_code',
  'screen',
  'app_version',
  'device_number',
  'hospital_code',
  'occurred_at',
] as const

export const APP_VERSION = '2.0.0'
const MAX_LOCAL_APP_ERRORS = 50

export function classifyErrorCode(error: unknown): string {
  if (error instanceof TypeError) return 'type_error'
  if (error instanceof RangeError) return 'range_error'
  if (error instanceof ReferenceError) return 'reference_error'
  if (error instanceof SyntaxError) return 'syntax_error'
  if (error instanceof Error) {
    const name = error.name.toLowerCase()
    if (name.includes('chunk')) return 'chunk_load_error'
    if (name.includes('quota')) return 'storage_quota_error'
    if (name.includes('dexie') || name.includes('database')) {
      return 'local_db_error'
    }
  }
  return 'unexpected_error'
}

export function sanitizeScreenName(rawScreen: string): string {
  const cleaned = rawScreen
    .trim()
    .toLowerCase()
    .replace(/^\/h\/[^/]+\/?/, '')
    .replace(/[^a-z0-9/_-]/g, '')
    .slice(0, 48)
  return cleaned || 'app'
}

export async function recordLocalAppError(params: {
  hospitalCode: string
  deviceNumber: number | null
  screen: string
  errorCode: string
  appVersion?: string
  occurredAt?: string
}): Promise<LocalAppErrorRecord> {
  const code = normalizeHospitalCode(params.hospitalCode)
  const db = getHospitalDb(code)
  const entry: LocalAppErrorRecord = {
    id: crypto.randomUUID(),
    hospital_code: code,
    device_number:
      typeof params.deviceNumber === 'number' &&
      Number.isInteger(params.deviceNumber)
        ? params.deviceNumber
        : null,
    screen: sanitizeScreenName(params.screen),
    error_code:
      params.errorCode.replace(/[^a-z0-9_.-]/gi, '').slice(0, 64) ||
      'unexpected_error',
    app_version: (params.appVersion ?? APP_VERSION).slice(0, 32),
    occurred_at: params.occurredAt ?? new Date().toISOString(),
    sent_at: null,
  }

  await db.local_app_errors.put(entry)
  const all = await db.local_app_errors.orderBy('occurred_at').toArray()
  if (all.length > MAX_LOCAL_APP_ERRORS) {
    const staleIds = all
      .slice(0, all.length - MAX_LOCAL_APP_ERRORS)
      .map((r) => r.id)
    await db.local_app_errors.bulkDelete(staleIds)
  }

  return entry
}

export function buildStrictAppErrorPayload(
  record: LocalAppErrorRecord,
): Record<(typeof APP_ERROR_ALLOWED_KEYS)[number], unknown> {
  return {
    hospital_code: record.hospital_code,
    device_number: record.device_number,
    screen: record.screen,
    error_code: record.error_code,
    app_version: record.app_version,
    occurred_at: record.occurred_at,
  }
}

export async function flushLocalAppErrors(
  hospitalCode: string,
  staffId: string,
  sendOverride?: (payload: Record<string, unknown>) => Promise<boolean>,
): Promise<number> {
  const code = normalizeHospitalCode(hospitalCode)
  const db = getHospitalDb(code)
  const pending = await db.local_app_errors
    .filter((row) => row.sent_at === null)
    .toArray()

  if (pending.length === 0) return 0

  let sentCount = 0
  for (const record of pending) {
    const strictPayload = buildStrictAppErrorPayload(record)
    let ok = false
    if (sendOverride) {
      ok = await sendOverride(strictPayload)
    } else {
      const res = await callStaffRpc<string>(
        code,
        staffId,
        'report_app_error',
        { p_payload: strictPayload },
        15_000,
      )
      ok = res.kind === 'ok'
    }

    if (!ok) {
      break
    }

    await db.local_app_errors.update(record.id, {
      sent_at: new Date().toISOString(),
    })
    sentCount += 1
  }

  return sentCount
}
