import { normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, notifyHospitalDbChanged } from '@/db/database'
import type {
  ComputerConfig,
  DeviceRecord,
  ReservedNumbersState,
} from '@/db/types'
import type { ComputerDepartment } from '@/rules/computerSetup'
import { getStaffSupabaseClient } from '@/sync/client'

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
  existingDeviceId?: string
  existingDeviceNumber?: number
}): Promise<ComputerConfig> {
  const code = normalizeHospitalCode(params.hospitalCode)
  const db = getHospitalDb(code)
  const client = getStaffSupabaseClient(code, params.staffId)

  const trimmedLabel = params.label.trim()
  const { data: deviceRow, error: deviceErr } = await client.rpc(
    'register_device',
    {
      p_hospital_code: code,
      p_label: trimmedLabel,
      p_department: params.department,
      p_device_id: params.existingDeviceId ?? null,
      p_device_number: params.existingDeviceNumber ?? null,
    },
  )

  if (deviceErr || !deviceRow) {
    throw deviceErr ?? new Error('register_device failed')
  }

  const savedDevice = deviceRow as DeviceRecord
  const config: ComputerConfig = {
    device_id: savedDevice.id,
    device_number: savedDevice.device_number,
    label: savedDevice.label,
    department: savedDevice.department,
    clinic_id: savedDevice.clinic_id || params.clinicId,
    sound_enabled: true,
  }

  const existingNumbers = await db.device_settings.get('reserved_numbers')
  let reserved = (existingNumbers?.value as
    ReservedNumbersState | undefined) ?? {
    patient: [],
    visit: [],
  }

  if (reserved.patient.length === 0) {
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

  if (reserved.visit.length === 0) {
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

  notifyHospitalDbChanged(code)
  return config
}
