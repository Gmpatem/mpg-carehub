import { Workbox } from 'workbox-window'

export const UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000
/** Coming back to the window asks at most this often. */
export const UPDATE_CHECK_RETURN_MS = 60 * 1000

type UpdateListener = (ready: boolean) => void

let updateReady = false
let reloadRequestedHere = false
let activatedByOtherWindow = false
let wbInstance: Workbox | null = null
let updateIntervalId: number | null = null
let onlineHandler: (() => void) | null = null
let visibleHandler: (() => void) | null = null
let lastCheckAt = 0
let inFlightSaves = 0

const listeners = new Set<UpdateListener>()
const saveFinishWaiters = new Set<() => void>()

function notifyListeners() {
  for (const listener of listeners) {
    listener(updateReady)
  }
}

function markWaiting() {
  updateReady = true
  activatedByOtherWindow = false
  notifyListeners()
}

export function beginLocalSave(): void {
  inFlightSaves += 1
}

export function endLocalSave(): void {
  if (inFlightSaves > 0) {
    inFlightSaves -= 1
  }
  if (inFlightSaves === 0) {
    const waiters = Array.from(saveFinishWaiters)
    saveFinishWaiters.clear()
    for (const resolve of waiters) {
      resolve()
    }
  }
}

export function isLocalSaveActive(): boolean {
  return inFlightSaves > 0
}

export function shouldTreatControllingAsUpdate(
  hadControllerAtInit: boolean,
  eventIsUpdate?: boolean,
): boolean {
  return hadControllerAtInit || Boolean(eventIsUpdate)
}

export async function waitForLocalSavesToFinish(): Promise<void> {
  if (inFlightSaves <= 0) return
  await new Promise<void>((resolve) => {
    saveFinishWaiters.add(resolve)
  })
}

export async function checkForAppUpdate(): Promise<void> {
  if (
    !import.meta.env.PROD ||
    typeof window === 'undefined' ||
    !('serviceWorker' in navigator)
  ) {
    return
  }
  lastCheckAt = Date.now()
  try {
    if (wbInstance) {
      await wbInstance.update()
      return
    }
    const reg = await navigator.serviceWorker.getRegistration('/')
    await reg?.update()
  } catch {
    // Offline or check failure — stay silent; next check or reconnect tries again
  }
}

export function initPwaRegistration() {
  if (
    !import.meta.env.PROD ||
    typeof window === 'undefined' ||
    !('serviceWorker' in navigator)
  ) {
    return
  }
  if (wbInstance) return

  const hadControllerAtInit = Boolean(navigator.serviceWorker.controller)
  const wb = new Workbox('/sw.js', { scope: '/' })
  wbInstance = wb

  wb.addEventListener('waiting', () => {
    markWaiting()
  })

  wb.addEventListener('controlling', (event) => {
    if (reloadRequestedHere) {
      window.location.reload()
      return
    }
    if (
      !shouldTreatControllingAsUpdate(
        hadControllerAtInit,
        (event as { isUpdate?: boolean } | undefined)?.isUpdate,
      )
    ) {
      return
    }
    // Another window applied the update; keep the notice here until pressed.
    activatedByOtherWindow = true
    updateReady = true
    notifyListeners()
  })

  void wb
    .register()
    .then((registration) => {
      if (registration?.waiting) {
        markWaiting()
      } else {
        void checkForAppUpdate()
      }
    })
    .catch(() => {
      // A browser may deny service worker registration. The open app still works.
    })

  onlineHandler = () => {
    void checkForAppUpdate()
  }
  window.addEventListener('online', onlineHandler)

  // An app window that stays open for days still learns of a new version.
  visibleHandler = () => {
    if (document.visibilityState !== 'visible') return
    if (Date.now() - lastCheckAt < UPDATE_CHECK_RETURN_MS) return
    void checkForAppUpdate()
  }
  document.addEventListener('visibilitychange', visibleHandler)
  window.addEventListener('focus', visibleHandler)

  updateIntervalId = window.setInterval(() => {
    void checkForAppUpdate()
  }, UPDATE_CHECK_INTERVAL_MS)
}

export function subscribePwaUpdate(listener: UpdateListener): () => void {
  listeners.add(listener)
  listener(updateReady)
  return () => {
    listeners.delete(listener)
  }
}

export async function applyPwaUpdate(onReloadOverride?: () => void) {
  await waitForLocalSavesToFinish()

  if (onReloadOverride) {
    onReloadOverride()
    return
  }

  reloadRequestedHere = true
  if (!wbInstance || activatedByOtherWindow) {
    window.location.reload()
    return
  }
  const registration = await navigator.serviceWorker.getRegistration('/')
  if (!registration?.waiting) {
    window.location.reload()
    return
  }
  wbInstance.messageSkipWaiting()
}

export function notifyTestUpdateReady(ready: boolean): void {
  updateReady = ready
  notifyListeners()
}

export function resetPwaStateForTest(): void {
  updateReady = false
  reloadRequestedHere = false
  activatedByOtherWindow = false
  wbInstance = null
  inFlightSaves = 0
  saveFinishWaiters.clear()
  if (updateIntervalId !== null && typeof window !== 'undefined') {
    window.clearInterval(updateIntervalId)
    updateIntervalId = null
  }
  if (onlineHandler && typeof window !== 'undefined') {
    window.removeEventListener('online', onlineHandler)
    onlineHandler = null
  }
  if (visibleHandler && typeof window !== 'undefined') {
    document.removeEventListener('visibilitychange', visibleHandler)
    window.removeEventListener('focus', visibleHandler)
    visibleHandler = null
  }
  lastCheckAt = 0
  listeners.clear()
}
