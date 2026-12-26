import { normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, notifyDeviceMetaChanged } from '@/db/database'
import type {
  ComputerConfig,
  DeviceRecord,
  ReservedNumbersState,
} from '@/db/types'
import type { ComputerDepartment } from '@/rules/computerSetup'
import { getStaffSupabaseClient } from '@/sync/client'
import { flushPendingOps } from '@/sync/sender'

export interface DeferredInstallPrompt {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

export type InstallMode =
  'prompt_ready' | 'chrome_instructions' | 'other_browser' | 'installed'

let capturedPrompt: DeferredInstallPrompt | null = null
let installedFlag = false
let captureInitialized = false
const installListeners = new Set<() => void>()

function emitInstallChange() {
  for (const listener of installListeners) {
    listener()
  }
}

export function initInstallPromptCapture(): void {
  if (captureInitialized || typeof window === 'undefined') return
  captureInitialized = true

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    capturedPrompt = event as unknown as DeferredInstallPrompt
    emitInstallChange()
  })

  window.addEventListener('appinstalled', () => {
    capturedPrompt = null
    installedFlag = true
    emitInstallChange()
  })
}

export function subscribeInstallState(listener: () => void): () => void {
  initInstallPromptCapture()
  installListeners.add(listener)
  return () => {
    installListeners.delete(listener)
  }
}

export function isRunningStandalone(): boolean {
  if (typeof window === 'undefined') return false
  if (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches
  ) {
    return true
  }
  return Boolean((navigator as { standalone?: boolean }).standalone)
}

export function isChromiumBrowser(
  userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '',
): boolean {
  return (
    /\b(?:Chrome|Chromium|Edg|CriOS|Brave)\b/i.test(userAgent) &&
    !/\b(?:OPR|SamsungBrowser)\b/i.test(userAgent)
  )
}

export function getCurrentInstallState(): {
  mode: InstallMode
  deferredPrompt: DeferredInstallPrompt | null
} {
  if (installedFlag || isRunningStandalone()) {
    return { mode: 'installed', deferredPrompt: null }
  }
  if (capturedPrompt) {
    return { mode: 'prompt_ready', deferredPrompt: capturedPrompt }
  }
  if (isChromiumBrowser()) {
    return { mode: 'chrome_instructions', deferredPrompt: null }
  }
  return { mode: 'other_browser', deferredPrompt: null }
}

export function consumeCapturedInstallPrompt(): void {
  capturedPrompt = null
  emitInstallChange()
}

export function markAppInstalled(): void {
  capturedPrompt = null
  installedFlag = true
  emitInstallChange()
}

function buildNumberBlock(start: number, end: number): number[] {
  const result: number[] = []
  for (let n = start; n <= end; n += 1) {
    result.push(n)
  }
  return result
}

export async function registerComputerAndReserveNumbers(params: {
  hospitalCode: string
  staffId: string
  clinicId: string
  label: string
  department: ComputerDepartment
  deviceKind?: 'computer' | 'store_phone'
  existingDeviceId?: string
  existingDeviceNumber?: number
}): Promise<ComputerConfig> {
  const code = normalizeHospitalCode(params.hospitalCode)
  const db = getHospitalDb(code)
  const client = getStaffSupabaseClient(code, params.staffId)
  const deviceKind = params.deviceKind ?? 'computer'

  const trimmedLabel = params.label.trim()
  let candidateLabel = trimmedLabel
  let savedDeviceRow: DeviceRecord | null = null
  let lastDeviceErr: unknown = null

  // Item 7: Before switching to store_phone, flush any unsent ops first and refuse
  // before mutating the server device record if any unsent ops remain.
  if (deviceKind === 'store_phone') {
    const countUnsent = async () =>
      db.local_ops
        .filter((op) => op.status === 'pending' || op.status === 'rejected')
        .count()
    const beforeUnsent = await countUnsent()
    if (beforeUnsent > 0) {
      await flushPendingOps(code).catch(() => undefined)
      const remainingUnsent = await countUnsent()
      if (remainingUnsent > 0) {
        throw new Error('unsent_ops_before_store_phone')
      }
    }
  }

  const maxAttempts = params.existingDeviceId ? 1 : 4
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const { data: deviceRow, error: deviceErr } = await client.rpc(
      'register_device',
      {
        p_hospital_code: code,
        p_label: candidateLabel,
        p_department: params.department,
        p_device_id: params.existingDeviceId ?? null,
        p_device_number: params.existingDeviceNumber ?? null,
        p_device_kind: deviceKind,
      },
    )

    if (!deviceErr && deviceRow) {
      savedDeviceRow = deviceRow as DeviceRecord
      break
    }

    lastDeviceErr = deviceErr
    const errMsg =
      typeof (deviceErr as { message?: unknown })?.message === 'string'
        ? (deviceErr as { message: string }).message
        : ''
    const errCode =
      typeof (deviceErr as { code?: unknown })?.code === 'string'
        ? (deviceErr as { code: string }).code
        : ''
    const isLabelCollision =
      !params.existingDeviceId &&
      attempt + 1 < maxAttempts &&
      (errCode === '23505' ||
        errMsg.includes('devices_clinic_lower_label_uidx'))

    if (!isLabelCollision) {
      break
    }

    const { data: existingList } = await client
      .from('devices')
      .select('label')
      .eq('clinic_id', params.clinicId)
    const taken = new Set(
      (existingList ?? []).map((r: { label: string }) =>
        r.label.trim().toLowerCase(),
      ),
    )
    taken.add(candidateLabel.toLowerCase())
    const base = trimmedLabel.replace(/\s+\d+$/, '') || trimmedLabel
    let n = 2
    let nextCandidate = `${base} ${n}`
    while (taken.has(nextCandidate.toLowerCase())) {
      n += 1
      nextCandidate = `${base} ${n}`
    }
    candidateLabel = nextCandidate
  }

  if (!savedDeviceRow) {
    throw lastDeviceErr ?? new Error('register_device failed')
  }

  return finishDeviceRegistration(db, code, params, savedDeviceRow, client)
}

async function finishDeviceRegistration(
  db: ReturnType<typeof getHospitalDb>,
  code: string,
  params: {
    hospitalCode: string
    staffId: string
    clinicId: string
    label: string
    department: ComputerDepartment
    deviceKind?: 'computer' | 'store_phone'
    existingDeviceId?: string
    existingDeviceNumber?: number
  },
  savedDevice: DeviceRecord,
  client: ReturnType<typeof getStaffSupabaseClient>,
): Promise<ComputerConfig> {
  const resolvedKind: 'computer' | 'store_phone' =
    savedDevice.device_kind ?? params.deviceKind ?? 'computer'
  const config: ComputerConfig = {
    device_id: savedDevice.id,
    device_number: savedDevice.device_number,
    label: savedDevice.label,
    department: savedDevice.department,
    device_kind: resolvedKind,
    clinic_id: savedDevice.clinic_id || params.clinicId,
    sound_enabled: true,
  }

  const existingNumbers = await db.device_settings.get('reserved_numbers')
  let reserved = (existingNumbers?.value as
    ReservedNumbersState | undefined) ?? {
    patient: [],
    visit: [],
  }

  if (resolvedKind !== 'store_phone' && reserved.patient.length === 0) {
    const { data: pBlock } = await client.rpc('reserve_numbers', {
      p_hospital_code: code,
      p_kind: 'patient',
      p_count: 200,
    })
    if (
      pBlock &&
      typeof (pBlock as { start?: unknown }).start === 'number' &&
      typeof (pBlock as { end?: unknown }).end === 'number'
    ) {
      const b = pBlock as { start: number; end: number }
      reserved = {
        ...reserved,
        patient: buildNumberBlock(b.start, b.end),
      }
    }
  }

  if (resolvedKind !== 'store_phone' && reserved.visit.length === 0) {
    const { data: vBlock } = await client.rpc('reserve_numbers', {
      p_hospital_code: code,
      p_kind: 'visit',
      p_count: 200,
    })
    if (
      vBlock &&
      typeof (vBlock as { start?: unknown }).start === 'number' &&
      typeof (vBlock as { end?: unknown }).end === 'number'
    ) {
      const b = vBlock as { start: number; end: number }
      reserved = {
        ...reserved,
        visit: buildNumberBlock(b.start, b.end),
      }
    }
  }

  const prevComputerEntry = await db.device_settings.get('computer')
  const prevKind = (prevComputerEntry?.value as ComputerConfig | undefined)
    ?.device_kind
  const shouldWipeClinicalData =
    resolvedKind === 'store_phone' ||
    Boolean(prevKind && prevKind !== resolvedKind)

  if (shouldWipeClinicalData) {
    // Item 7: Setting/changing to store_phone (or changing device_kind) always wipes local clinical data before re-downloading.
    await db.transaction(
      'rw',
      [
        db.patients,
        db.visits,
        db.services,
        db.bill_items,
        db.payments,
        db.bed_stays,
        db.dispenses,
        db.issues,
        db.cash_closings,
        db.cash_handovers,
        db.pharmacy_shifts,
        db.payment_requests,
        db.price_lists,
        db.staff_requests,
        db.visit_totals,
        db.device_settings,
        db.devices,
      ],
      async () => {
        await Promise.all([
          db.patients.clear(),
          db.visits.clear(),
          db.services.clear(),
          db.bill_items.clear(),
          db.payments.clear(),
          db.bed_stays.clear(),
          db.dispenses.clear(),
          db.issues.clear(),
          db.cash_closings.clear(),
          db.cash_handovers.clear(),
          db.pharmacy_shifts.clear(),
          db.payment_requests.clear(),
          db.price_lists.clear(),
          db.staff_requests.clear(),
          db.visit_totals.clear(),
        ])
        await db.device_settings.put({
          key: 'sync',
          value: {
            last_seq: 0,
            initial_download_done: false,
            last_sync_at: null,
            current_table: null,
            total_estimated_rows: 0,
          },
        })
        await db.devices.put(savedDevice)
        await db.device_settings.put({
          key: 'reserved_numbers',
          value: reserved,
        })
        await db.device_settings.put({
          key: 'computer',
          value: config,
        })
      },
    )
  } else {
    await db.transaction('rw', [db.device_settings, db.devices], async () => {
      await db.devices.put(savedDevice)
      await db.device_settings.put({
        key: 'reserved_numbers',
        value: reserved,
      })
      await db.device_settings.put({
        key: 'computer',
        value: config,
      })
    })
  }

  notifyDeviceMetaChanged(code)
  if (resolvedKind === 'store_phone') {
    void fetch('/wasm/zxing_reader.wasm', { credentials: 'same-origin' }).catch(
      () => undefined,
    )
  }
  return config
}
