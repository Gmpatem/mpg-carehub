import { Workbox } from 'workbox-window'

type UpdateListener = (ready: boolean) => void

let updateReady = false
let wbInstance: Workbox | null = null
const listeners = new Set<UpdateListener>()

function notifyListeners() {
  for (const listener of listeners) {
    listener(updateReady)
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

  const wb = new Workbox('/sw.js', { scope: '/' })
  wbInstance = wb

  wb.addEventListener('waiting', () => {
    updateReady = true
    notifyListeners()
  })

  wb.addEventListener('controlling', () => {
    window.location.reload()
  })

  void wb.register()
}

export function subscribePwaUpdate(listener: UpdateListener): () => void {
  listeners.add(listener)
  listener(updateReady)
  return () => {
    listeners.delete(listener)
  }
}

export function applyPwaUpdate() {
  if (!wbInstance) return
  wbInstance.messageSkipWaiting()
}
