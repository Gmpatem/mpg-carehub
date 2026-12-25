let persistPromise: Promise<boolean> | null = null

export async function requestPersistentStorage(): Promise<boolean> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.storage ||
    typeof navigator.storage.persist !== 'function'
  ) {
    return false
  }
  if (!persistPromise) {
    persistPromise = navigator.storage
      .persist()
      .then((granted) => Boolean(granted))
      .catch(() => false)
  }
  return persistPromise
}

export function resetPersistentStorageCache() {
  persistPromise = null
}
