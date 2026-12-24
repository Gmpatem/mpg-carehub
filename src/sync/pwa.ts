import { Workbox } from 'workbox-window'

type UpdateListener = (ready: boolean) => void

let updateReady = false
let reloadRequestedHere = false
let activatedByOtherWindow = false
let wbInstance: Workbox | null = null
const listeners = new Set<UpdateListener>()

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

export function initPwaRegistration() {
  if (
    !import.meta.env.PROD ||
    typeof window === 'undefined' ||
    !('serviceWorker' in navigator)
  ) {
    return
  }
  if (wbInstance) return

  const wb = new Workbox('/sw.js', { scope: '/' })
  wbInstance = wb

  wb.addEventListener('waiting', () => {
    markWaiting()
  })

  wb.addEventListener('controlling', () => {
    if (reloadRequestedHere) {
      window.location.reload()
      return
    }
    // Another window applied the update; keep the notice here until pressed.
    activatedByOtherWindow = true
    updateReady = true
    notifyListeners()
  })

  void wb.register().then((registration) => {
    if (registration?.waiting) {
      markWaiting()
    }
  })
}

export function subscribePwaUpdate(listener: UpdateListener): () => void {
  listeners.add(listener)
  listener(updateReady)
  return () => {
    listeners.delete(listener)
  }
}

export async function applyPwaUpdate() {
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
