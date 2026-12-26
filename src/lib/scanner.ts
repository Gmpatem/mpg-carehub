import {
  GS1_SEPARATOR,
  normalizeBarcodeForStorage,
  parseGs1ElementString,
} from '@/lib/gs1'

export const SCAN_FAST_GAP_MS = 50
export const SCAN_NO_ENTER_PAUSE_MS = 100
export const SCAN_DEDUP_MS = 500
export const SCAN_MIN_LENGTH_WITH_TERMINATOR = 6
export const SCAN_MIN_DIGITS_NO_TERMINATOR = 8
export const SCAN_MAX_LENGTH = 48
const SLOW_DIAGNOSTIC_MAX_GAP_MS = 250

export type ScanRejectReason = 'not_a_product_barcode' | 'wrong_chars'

export type ScanEvent =
  | {
      ok: true
      code: string
      rawCode: string
      hadTerminator: boolean
      hadEnter: boolean
      reason: 'ok' | 'no_enter'
      batchNumber?: string | null
      expiryDate?: string | null
      batchAmbiguous?: boolean
    }
  | {
      ok: false
      code: ''
      rawCode: string
      hadTerminator: boolean
      hadEnter: boolean
      reason: ScanRejectReason
    }

export type ScanDiagnosticKind = 'too_slow'

export interface ScannerClaim {
  onScan: (event: ScanEvent) => void
  onDiagnostic?: (kind: ScanDiagnosticKind, rawCode: string) => void
}

const activeClaims: ScannerClaim[] = []

export function registerScannerClaim(claim: ScannerClaim): () => void {
  activeClaims.push(claim)
  return () => {
    const idx = activeClaims.lastIndexOf(claim)
    if (idx !== -1) {
      activeClaims.splice(idx, 1)
    }
  }
}

export function clearAllScannerListeners(): void {
  activeClaims.length = 0
}

/**
 * Shared entry point for non-keyboard scan sources (e.g. camera reader).
 * Uses the exact same GS1 / barcode parsing and dispatches to the top active claim.
 * Preserves GS1 separator character 29.
 */
export function submitExternalScan(raw: string): ScanEvent {
  const parsed = extractScannedBarcode(raw, false)
  const event: ScanEvent = parsed.ok
    ? {
        ok: true,
        code: parsed.code,
        rawCode: parsed.rawCode,
        hadTerminator: true,
        hadEnter: false,
        reason: 'ok',
        batchNumber: parsed.batchNumber,
        expiryDate: parsed.expiryDate,
        batchAmbiguous: parsed.batchAmbiguous,
      }
    : {
        ok: false,
        code: '',
        rawCode: parsed.rawCode,
        hadTerminator: true,
        hadEnter: false,
        reason: parsed.reason,
      }

  const topClaim = activeClaims[activeClaims.length - 1]
  if (topClaim) {
    topClaim.onScan(event)
  }
  return event
}

const MODIFIER_KEYS = new Set([
  'Shift',
  'Control',
  'Alt',
  'Meta',
  'AltGraph',
  'CapsLock',
  'NumLock',
  'ScrollLock',
])

const DIGIT_CODE_MAP: Readonly<Record<string, string>> = {
  Digit0: '0',
  Digit1: '1',
  Digit2: '2',
  Digit3: '3',
  Digit4: '4',
  Digit5: '5',
  Digit6: '6',
  Digit7: '7',
  Digit8: '8',
  Digit9: '9',
  Numpad0: '0',
  Numpad1: '1',
  Numpad2: '2',
  Numpad3: '3',
  Numpad4: '4',
  Numpad5: '5',
  Numpad6: '6',
  Numpad7: '7',
  Numpad8: '8',
  Numpad9: '9',
}

const ALLOWED_NON_DIGIT_KEY_RE = /^[A-Za-z0-9\-_./:]$/

interface InputSnapshot {
  el: HTMLInputElement | HTMLTextAreaElement
  value: string
  selectionStart: number | null
  selectionEnd: number | null
}

function captureActiveInputSnapshot(): InputSnapshot | null {
  if (typeof document === 'undefined') return null
  const active = document.activeElement
  if (
    active instanceof HTMLInputElement ||
    active instanceof HTMLTextAreaElement
  ) {
    return {
      el: active,
      value: active.value,
      selectionStart: active.selectionStart,
      selectionEnd: active.selectionEnd,
    }
  }
  return null
}

function restoreInputSnapshot(snapshot: InputSnapshot | null): void {
  if (!snapshot) return
  const { el, value, selectionStart, selectionEnd } = snapshot
  if (el.value === value) return
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype
  const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  if (nativeSetter) {
    nativeSetter.call(el, value)
  } else {
    el.value = value
  }
  el.dispatchEvent(new Event('input', { bubbles: true }))
  if (selectionStart !== null && selectionEnd !== null) {
    try {
      el.setSelectionRange(selectionStart, selectionEnd)
    } catch {
      // Ignore for input types (e.g. email/number) that disallow selection ranges
    }
  }
}

function decodeKeyChar(
  e: KeyboardEvent,
): { char: string; wrongChar: boolean } | null {
  if (e.code && DIGIT_CODE_MAP[e.code]) {
    return { char: DIGIT_CODE_MAP[e.code], wrongChar: false }
  }
  if (e.key.length !== 1) return null
  if (/^[0-9]$/.test(e.key)) {
    return { char: e.key, wrongChar: false }
  }
  const wrongChar = !ALLOWED_NON_DIGIT_KEY_RE.test(e.key)
  return { char: e.key, wrongChar }
}

export function extractScannedBarcode(
  raw: string,
  wrongCharDetected = false,
):
  | {
      ok: true
      code: string
      rawCode: string
      batchNumber?: string | null
      expiryDate?: string | null
      batchAmbiguous?: boolean
    }
  | { ok: false; reason: ScanRejectReason; rawCode: string } {
  const withoutPrefix = raw.replace(/^\]d2|^\]Q3|^\]C1|^\]e0|^\]E0/i, '').trim()
  const stripped = withoutPrefix.split(GS1_SEPARATOR).join('').trim()

  if (wrongCharDetected) {
    return { ok: false, reason: 'wrong_chars', rawCode: stripped }
  }

  if (
    /^https?:\/\//i.test(stripped) ||
    /^www\./i.test(stripped) ||
    /\.[a-z]{2,}\//i.test(stripped)
  ) {
    return { ok: false, reason: 'not_a_product_barcode', rawCode: stripped }
  }

  // GS1 DataMatrix / QR starting with AI 01 + 14-digit GTIN and trailing AI data
  const gs1 = parseGs1ElementString(withoutPrefix)
  if (gs1) {
    return {
      ok: true,
      code: gs1.gtin,
      rawCode: stripped,
      batchNumber: gs1.batchNumber,
      expiryDate: gs1.expiryDate,
      batchAmbiguous: gs1.batchAmbiguous,
    }
  }

  if (
    stripped.length < SCAN_MIN_LENGTH_WITH_TERMINATOR ||
    stripped.length > SCAN_MAX_LENGTH
  ) {
    return { ok: false, reason: 'not_a_product_barcode', rawCode: stripped }
  }

  if (!/^[A-Za-z0-9._-]+$/.test(stripped)) {
    return { ok: false, reason: 'wrong_chars', rawCode: stripped }
  }

  return {
    ok: true,
    code: normalizeBarcodeForStorage(stripped),
    rawCode: stripped,
  }
}

export interface BarcodeScannerOptions {
  onScan?: (event: ScanEvent) => void
  onDiagnostic?: (kind: ScanDiagnosticKind, rawCode: string) => void
}

export interface BarcodeScannerController {
  attach: (target?: Window | Document | HTMLElement) => void
  detach: () => void
  setActive: (active: boolean) => void
}

export function createBarcodeScannerListener(
  options: BarcodeScannerOptions = {},
): BarcodeScannerController {
  let active = true
  let attachedTarget: Window | Document | HTMLElement | null = null

  let fastChars: string[] = []
  let fastWrongChar = false
  let fastLastTime = -Infinity
  let fastSnapshot: InputSnapshot | null = null
  let pauseTimer: number | null = null

  let diagChars: string[] = []
  let diagMaxGap = 0
  let diagLastTime = -Infinity

  let lastEmittedCode = ''
  let lastEmittedAt = -Infinity
  let suppressClickUntil = -Infinity

  const clearPauseTimer = () => {
    if (pauseTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(pauseTimer)
      pauseTimer = null
    }
  }

  const resetFastBuffer = () => {
    clearPauseTimer()
    fastChars = []
    fastWrongChar = false
    fastLastTime = -Infinity
    fastSnapshot = null
  }

  const resetDiagBuffer = () => {
    diagChars = []
    diagMaxGap = 0
    diagLastTime = -Infinity
  }

  const emitScan = (
    raw: string,
    wrongChars: boolean,
    hadTerminator: boolean,
    hadEnter: boolean,
    nowTs: number,
  ) => {
    const parsed = extractScannedBarcode(raw, wrongChars)
    const dedupKey = parsed.ok
      ? parsed.code
      : `ERR:${parsed.reason}:${parsed.rawCode}`
    if (dedupKey === lastEmittedCode && nowTs - lastEmittedAt < SCAN_DEDUP_MS) {
      return
    }
    lastEmittedCode = dedupKey
    lastEmittedAt = nowTs

    const event: ScanEvent = parsed.ok
      ? {
          ok: true,
          code: parsed.code,
          rawCode: parsed.rawCode,
          hadTerminator,
          hadEnter,
          reason: hadTerminator ? 'ok' : 'no_enter',
          batchNumber: parsed.batchNumber,
          expiryDate: parsed.expiryDate,
          batchAmbiguous: parsed.batchAmbiguous,
        }
      : {
          ok: false,
          code: '',
          rawCode: parsed.rawCode,
          hadTerminator,
          hadEnter,
          reason: parsed.reason,
        }

    const topClaim = activeClaims[activeClaims.length - 1]
    if (topClaim) {
      topClaim.onScan(event)
      return
    }
    options.onScan?.(event)
  }

  const emitDiagnostic = (kind: ScanDiagnosticKind, rawCode: string) => {
    const topClaim = activeClaims[activeClaims.length - 1]
    if (topClaim?.onDiagnostic) {
      topClaim.onDiagnostic(kind, rawCode)
      return
    }
    options.onDiagnostic?.(kind, rawCode)
  }

  const hasDiagnosticConsumer = () => {
    const topClaim = activeClaims[activeClaims.length - 1]
    return Boolean(topClaim?.onDiagnostic || options.onDiagnostic)
  }

  const handleKeyDown = (rawEvent: Event) => {
    const e = rawEvent as KeyboardEvent
    if (!active) {
      resetFastBuffer()
      resetDiagBuffer()
      return
    }
    if (MODIFIER_KEYS.has(e.key)) return
    if (e.repeat) {
      resetFastBuffer()
      resetDiagBuffer()
      return
    }
    const ts =
      Number.isFinite(e.timeStamp) && e.timeStamp > 0 ? e.timeStamp : Date.now()

    // Handle GS1 Group Separator (character 29 / Ctrl+]) without breaking the scan
    if (
      e.key === GS1_SEPARATOR ||
      (e.ctrlKey && !e.metaKey && !e.altKey && e.key === ']')
    ) {
      const gap = ts - fastLastTime
      if (fastChars.length > 0 && gap <= SCAN_FAST_GAP_MS) {
        e.preventDefault()
        fastChars.push(GS1_SEPARATOR)
        fastLastTime = ts
      }
      return
    }
    if (
      e.ctrlKey ||
      e.metaKey ||
      (e.altKey && !e.getModifierState?.('AltGraph'))
    ) {
      resetFastBuffer()
      resetDiagBuffer()
      return
    }

    const isTerminator = e.key === 'Enter' || e.key === 'Tab'

    if (isTerminator) {
      const gap = ts - fastLastTime
      const withinFastWindow = fastChars.length > 0 && gap <= SCAN_FAST_GAP_MS
      if (
        withinFastWindow &&
        fastChars.length >= SCAN_MIN_LENGTH_WITH_TERMINATOR
      ) {
        const raw = fastChars.join('')
        const wrong = fastWrongChar
        const snapshot = fastSnapshot
        const hadEnter = e.key === 'Enter'
        e.preventDefault()
        e.stopPropagation()
        if (typeof e.stopImmediatePropagation === 'function') {
          e.stopImmediatePropagation()
        }
        suppressClickUntil = ts + 80
        resetFastBuffer()
        resetDiagBuffer()
        restoreInputSnapshot(snapshot)
        emitScan(raw, wrong, true, hadEnter, ts)
        return
      }

      if (
        hasDiagnosticConsumer() &&
        diagChars.length >= SCAN_MIN_LENGTH_WITH_TERMINATOR &&
        ts - diagLastTime <= SLOW_DIAGNOSTIC_MAX_GAP_MS &&
        diagMaxGap > SCAN_FAST_GAP_MS
      ) {
        const diagRaw = diagChars.join('')
        e.preventDefault()
        e.stopPropagation()
        resetFastBuffer()
        resetDiagBuffer()
        emitDiagnostic('too_slow', diagRaw)
        return
      }

      resetFastBuffer()
      resetDiagBuffer()
      return
    }

    const decoded = decodeKeyChar(e)
    if (!decoded) {
      resetFastBuffer()
      resetDiagBuffer()
      return
    }

    const gap = ts - fastLastTime
    if (fastChars.length > 0 && gap <= SCAN_FAST_GAP_MS) {
      fastChars.push(decoded.char)
      if (decoded.wrongChar) fastWrongChar = true
      fastLastTime = ts
    } else {
      resetFastBuffer()
      fastSnapshot = captureActiveInputSnapshot()
      fastChars = [decoded.char]
      fastWrongChar = decoded.wrongChar
      fastLastTime = ts
    }

    clearPauseTimer()
    const rawSoFar = fastChars.join('')
    if (
      fastChars.length >= SCAN_MIN_DIGITS_NO_TERMINATOR &&
      /^\d+$/.test(rawSoFar) &&
      typeof window !== 'undefined'
    ) {
      const capturedTs = ts
      const capturedSnapshot = fastSnapshot
      const capturedWrong = fastWrongChar
      pauseTimer = window.setTimeout(() => {
        pauseTimer = null
        if (fastChars.join('') === rawSoFar) {
          resetFastBuffer()
          resetDiagBuffer()
          restoreInputSnapshot(capturedSnapshot)
          emitScan(
            rawSoFar,
            capturedWrong,
            false,
            false,
            capturedTs + SCAN_NO_ENTER_PAUSE_MS,
          )
        }
      }, SCAN_NO_ENTER_PAUSE_MS)
    }

    if (hasDiagnosticConsumer()) {
      const diagGap = ts - diagLastTime
      if (diagChars.length > 0 && diagGap <= SLOW_DIAGNOSTIC_MAX_GAP_MS) {
        diagChars.push(decoded.char)
        if (diagGap > diagMaxGap) diagMaxGap = diagGap
        diagLastTime = ts
      } else {
        diagChars = [decoded.char]
        diagMaxGap = 0
        diagLastTime = ts
      }
    }
  }

  const handleClickCapture = (ev: Event) => {
    const e = ev as MouseEvent
    const ts =
      Number.isFinite(e.timeStamp) && e.timeStamp > 0 ? e.timeStamp : Date.now()
    if (ts <= suppressClickUntil && e.detail === 0) {
      e.preventDefault()
      e.stopPropagation()
      if (typeof e.stopImmediatePropagation === 'function') {
        e.stopImmediatePropagation()
      }
    }
  }

  return {
    attach(target = typeof window !== 'undefined' ? window : undefined) {
      if (!target || attachedTarget) return
      attachedTarget = target
      target.addEventListener('keydown', handleKeyDown, true)
      target.addEventListener('click', handleClickCapture, true)
    },
    detach() {
      resetFastBuffer()
      resetDiagBuffer()
      if (!attachedTarget) return
      attachedTarget.removeEventListener('keydown', handleKeyDown, true)
      attachedTarget.removeEventListener('click', handleClickCapture, true)
      attachedTarget = null
    },
    setActive(next: boolean) {
      active = next
      if (!next) {
        resetFastBuffer()
        resetDiagBuffer()
      }
    },
  }
}

const AZERTY_DIGIT_CHARS: Readonly<Record<string, string>> = {
  '0': 'à',
  '1': '&',
  '2': 'é',
  '3': '"',
  '4': "'",
  '5': '(',
  '6': '-',
  '7': 'è',
  '8': '_',
  '9': 'ç',
}

function keyToCode(ch: string): string {
  if (/^[0-9]$/.test(ch)) return `Digit${ch}`
  if (/^[a-zA-Z]$/.test(ch)) return `Key${ch.toUpperCase()}`
  if (ch === ';') return 'Semicolon'
  if (ch === ',') return 'Comma'
  if (ch === '?') return 'Slash'
  if (ch === '-') return 'Minus'
  if (ch === '.') return 'Period'
  if (ch === '/') return 'Slash'
  if (ch === ':') return 'Semicolon'
  return ''
}

export interface SimulatedScanOptions {
  code: string
  layout?: 'qwerty' | 'azerty'
  ending?: 'Enter' | 'Tab' | 'none'
  intervalMs?: number
  startTimeMs?: number
  repeatKeys?: boolean
  mutateInputValue?: boolean
}

function dispatchTimedKeyboardEvent(
  target: EventTarget,
  type: 'keydown',
  init: {
    key: string
    code: string
    shiftKey?: boolean
    repeat?: boolean
  },
  timeStampMs: number,
): boolean {
  const ev = new KeyboardEvent(type, {
    key: init.key,
    code: init.code,
    shiftKey: init.shiftKey ?? false,
    repeat: init.repeat ?? false,
    bubbles: true,
    cancelable: true,
  })
  Object.defineProperty(ev, 'timeStamp', {
    configurable: true,
    value: timeStampMs,
  })
  return target.dispatchEvent(ev)
}

export function sendSimulatedScan(
  target: EventTarget,
  options: SimulatedScanOptions,
): void {
  const {
    code,
    layout = 'qwerty',
    ending = 'Enter',
    intervalMs = 10,
    startTimeMs = 1000,
    repeatKeys = false,
    mutateInputValue = false,
  } = options

  let ts = startTimeMs
  for (let i = 0; i < code.length; i += 1) {
    const ch = code[i]
    const eventCode = keyToCode(ch)
    const eventKey =
      layout === 'azerty' && AZERTY_DIGIT_CHARS[ch]
        ? AZERTY_DIGIT_CHARS[ch]
        : ch
    const notCancelled = dispatchTimedKeyboardEvent(
      target,
      'keydown',
      {
        key: eventKey,
        code: eventCode,
        repeat: repeatKeys && i > 0,
      },
      ts,
    )
    if (
      notCancelled &&
      mutateInputValue &&
      typeof HTMLInputElement !== 'undefined' &&
      target instanceof HTMLInputElement
    ) {
      const nativeSetter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set
      nativeSetter?.call(target, `${target.value}${eventKey}`)
      target.dispatchEvent(new Event('input', { bubbles: true }))
    }
    ts += intervalMs
  }

  if (ending !== 'none') {
    const endNotCancelled = dispatchTimedKeyboardEvent(
      target,
      'keydown',
      {
        key: ending,
        code: ending,
      },
      ts,
    )
    if (
      endNotCancelled &&
      ending === 'Enter' &&
      typeof HTMLButtonElement !== 'undefined' &&
      target instanceof HTMLButtonElement
    ) {
      target.click()
    }
  }
}
