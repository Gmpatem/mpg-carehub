const dateTimeFormatterCache = new Map<string, Intl.DateTimeFormat>()
const numberFormatterCache = new Map<string, Intl.NumberFormat>()

function getCachedDateTimeFormat(
  locale: string,
  cacheKey: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  let fmt = dateTimeFormatterCache.get(cacheKey)
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale, options)
    dateTimeFormatterCache.set(cacheKey, fmt)
  }
  return fmt
}

function getCachedNumberFormat(
  locale: string,
  cacheKey: string,
  options: Intl.NumberFormatOptions,
): Intl.NumberFormat {
  let fmt = numberFormatterCache.get(cacheKey)
  if (!fmt) {
    fmt = new Intl.NumberFormat(locale, options)
    numberFormatterCache.set(cacheKey, fmt)
  }
  return fmt
}

const datePartsCache = new Map<
  string,
  { sec: number; value: { year: number; month: number; day: number } }
>()

export function datePartsInTimeZone(
  refDate: Date = new Date(),
  timeZone?: string | null,
): { year: number; month: number; day: number } {
  const cleanTz = timeZone?.trim()
  if (cleanTz) {
    const sec = Math.floor(refDate.getTime() / 1000)
    const cached = datePartsCache.get(cleanTz)
    if (cached && cached.sec === sec) {
      return cached.value
    }
    try {
      const parts = getCachedDateTimeFormat('en-CA', `ymd:${cleanTz}`, {
        timeZone: cleanTz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(refDate)
      const y = Number(parts.find((p) => p.type === 'year')?.value)
      const m = Number(parts.find((p) => p.type === 'month')?.value)
      const d = Number(parts.find((p) => p.type === 'day')?.value)
      if (Number.isFinite(y) && Number.isFinite(m) && Number.isFinite(d)) {
        const value = { year: y, month: m - 1, day: d }
        if (datePartsCache.size > 32) datePartsCache.clear()
        datePartsCache.set(cleanTz, { sec, value })
        return value
      }
    } catch {
      // Fallback to local clock if timeZone string is invalid
    }
  }
  return {
    year: refDate.getFullYear(),
    month: refDate.getMonth(),
    day: refDate.getDate(),
  }
}

export function formatDate(
  iso: string | null | undefined,
  locale = 'en',
  timeZone?: string | null,
): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const intlLocale = locale.startsWith('fr') ? 'fr-FR' : 'en-GB'
  const cleanTz = timeZone?.trim()
  if (cleanTz) {
    try {
      return getCachedDateTimeFormat(intlLocale, `d:${intlLocale}:${cleanTz}`, {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        timeZone: cleanTz,
      }).format(date)
    } catch {
      // Fallback to local time zone if invalid
    }
  }
  return getCachedDateTimeFormat(intlLocale, `d:${intlLocale}:`, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date)
}

function formatDateInWords(
  iso: string | null | undefined,
  locale: string,
  timeZone: string | null | undefined,
  withYear: boolean,
): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const intlLocale = locale.startsWith('fr') ? 'fr-FR' : 'en-GB'
  const options: Intl.DateTimeFormatOptions = {
    day: '2-digit',
    month: 'short',
    year: withYear ? 'numeric' : undefined,
  }
  const cleanTz = timeZone?.trim()
  const key = `w${withYear ? 'y' : ''}:${intlLocale}`
  // Every English month has three letters, also September.
  const words = (text: string) =>
    intlLocale === 'en-GB' ? text.replace('Sept', 'Sep') : text
  if (cleanTz) {
    try {
      return words(
        getCachedDateTimeFormat(intlLocale, `${key}:${cleanTz}`, {
          ...options,
          timeZone: cleanTz,
        }).format(date),
      )
    } catch {
      // Fallback to local time zone if invalid
    }
  }
  return words(
    getCachedDateTimeFormat(intlLocale, `${key}:`, options).format(date),
  )
}

/** "26 Dec", for narrow lists of recent dates. */
export function formatDayMonth(
  iso: string | null | undefined,
  locale = 'en',
  timeZone?: string | null,
): string {
  return formatDateInWords(iso, locale, timeZone, false)
}

/** "26 Dec" within this year, "26 Dec 2025" before it. */
export function formatDayMonthRecent(
  iso: string | null | undefined,
  locale = 'en',
  timeZone?: string | null,
): string {
  if (!iso) return ''
  const thisYear =
    datePartsInTimeZone(new Date(iso), timeZone).year ===
    datePartsInTimeZone(new Date(), timeZone).year
  return formatDateInWords(iso, locale, timeZone, !thisYear)
}

/** "Apr 2028" for the last month a batch may be used. */
export function formatExpiryInWords(
  expiryDate: string | null | undefined,
  locale = 'en',
): string {
  if (!expiryDate) return ''
  const day = formatDateInWords(`${expiryDate}T12:00:00Z`, locale, 'UTC', true)
  return day.replace(/^\S+\s/, '')
}

/** "26 Dec 2026", the date of the approved cashier pages. */
export function formatDayMonthYear(
  iso: string | null | undefined,
  locale = 'en',
  timeZone?: string | null,
): string {
  return formatDateInWords(iso, locale, timeZone, true)
}

export function formatTime(
  iso: string | null | undefined,
  locale = 'en',
  timeZone?: string | null,
): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const intlLocale = locale.startsWith('fr') ? 'fr-FR' : 'en-GB'
  const cleanTz = timeZone?.trim()
  if (cleanTz) {
    try {
      return getCachedDateTimeFormat(intlLocale, `t:${intlLocale}:${cleanTz}`, {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        timeZone: cleanTz,
      }).format(date)
    } catch {
      // Fallback to local time zone if invalid
    }
  }
  return getCachedDateTimeFormat(intlLocale, `t:${intlLocale}:`, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)
}

export function formatInteger(value: number, locale = 'en'): string {
  const intlLocale = locale.startsWith('fr') ? 'fr-FR' : 'en-US'
  return getCachedNumberFormat(intlLocale, `int:${intlLocale}`, {
    maximumFractionDigits: 0,
    useGrouping: true,
  }).format(Math.trunc(value))
}

export function formatLastSyncRelative(
  iso: string | null | undefined,
  locale = 'en',
  timeZone?: string | null,
  nowMs = Date.now(),
): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const isFr = locale.startsWith('fr')
  const timeStr = formatTime(iso, locale, timeZone)

  const target = datePartsInTimeZone(date, timeZone)
  const today = datePartsInTimeZone(new Date(nowMs), timeZone)
  const yesterday = datePartsInTimeZone(
    new Date(nowMs - 24 * 60 * 60 * 1000),
    timeZone,
  )

  if (
    target.year === today.year &&
    target.month === today.month &&
    target.day === today.day
  ) {
    return `${isFr ? "Aujourd'hui" : 'Today'}, ${timeStr}`
  }

  if (
    target.year === yesterday.year &&
    target.month === yesterday.month &&
    target.day === yesterday.day
  ) {
    return `${isFr ? 'Hier' : 'Yesterday'}, ${timeStr}`
  }

  const intlLocale = isFr ? 'fr-FR' : 'en-GB'
  const cleanTz = timeZone?.trim()
  let dateLabel: string
  if (cleanTz) {
    try {
      dateLabel = getCachedDateTimeFormat(
        intlLocale,
        `md:${intlLocale}:${cleanTz}`,
        {
          day: 'numeric',
          month: 'short',
          timeZone: cleanTz,
        },
      ).format(date)
    } catch {
      dateLabel = getCachedDateTimeFormat(intlLocale, `md:${intlLocale}:`, {
        day: 'numeric',
        month: 'short',
      }).format(date)
    }
  } else {
    dateLabel = getCachedDateTimeFormat(intlLocale, `md:${intlLocale}:`, {
      day: 'numeric',
      month: 'short',
    }).format(date)
  }
  return `${dateLabel}, ${timeStr}`
}

export function formatDateTime(
  iso: string | null | undefined,
  locale = 'en',
  timeZone?: string | null,
): string {
  const datePart = formatDate(iso, locale, timeZone)
  const timePart = formatTime(iso, locale, timeZone)
  if (!datePart) return ''
  return timePart ? `${datePart}, ${timePart}` : datePart
}

/**
 * Returns the UTC ISO `[startIso, endIso]` bounds covering the calendar day of `refDate`
 * in the hospital's time zone (e.g. `Africa/Douala`).
 */
export function hospitalDayRangeUtcIso(
  refDate: Date = new Date(),
  timeZone?: string | null,
): { startIso: string; endIso: string } {
  const { year, month, day } = datePartsInTimeZone(refDate, timeZone)
  const cleanTz = timeZone?.trim()
  if (!cleanTz) {
    const start = new Date(year, month, day, 0, 0, 0, 0)
    const end = new Date(year, month, day + 1, 0, 0, 0, 0)
    return {
      startIso: start.toISOString(),
      endIso: new Date(end.getTime() - 1).toISOString(),
    }
  }

  // Approximate midnight UTC then adjust by observed wall-clock offset in `cleanTz`.
  const approxMidnight = Date.UTC(year, month, day, 0, 0, 0, 0)
  const partsAtApprox = getCachedDateTimeFormat('en-CA', `ymdhm:${cleanTz}`, {
    timeZone: cleanTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(new Date(approxMidnight))
  const py = Number(partsAtApprox.find((p) => p.type === 'year')?.value)
  const pm = Number(partsAtApprox.find((p) => p.type === 'month')?.value) - 1
  const pd = Number(partsAtApprox.find((p) => p.type === 'day')?.value)
  const ph = Number(partsAtApprox.find((p) => p.type === 'hour')?.value) % 24
  const pmin = Number(partsAtApprox.find((p) => p.type === 'minute')?.value)
  const psec = Number(partsAtApprox.find((p) => p.type === 'second')?.value)
  const observedWallUtc = Date.UTC(py, pm, pd, ph, pmin, psec, 0)
  const offsetMs = observedWallUtc - approxMidnight
  const startMs = approxMidnight - offsetMs
  const endMs = startMs + 24 * 60 * 60 * 1000 - 1
  return {
    startIso: new Date(startMs).toISOString(),
    endIso: new Date(endMs).toISOString(),
  }
}

/**
 * Formats an ISO timestamp as `{ date: 'YYYY-MM-DD', time: 'HH:MM' }` in the hospital time zone.
 */
export function dateTimeInputPartsInTimeZone(
  iso: string | Date,
  timeZone?: string | null,
): { date: string; time: string } {
  const dateObj = typeof iso === 'string' ? new Date(iso) : iso
  const valid = Number.isNaN(dateObj.getTime()) ? new Date() : dateObj
  const { year, month, day } = datePartsInTimeZone(valid, timeZone)
  const time = formatTime(valid.toISOString(), 'en', timeZone)
  return {
    date: `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    time: time || '00:00',
  }
}

/**
 * Combines a local `YYYY-MM-DD` and `HH:MM` typed in the hospital time zone into a UTC ISO string.
 */
export function localHospitalDateTimeToIso(
  dateStr: string,
  timeStr: string,
  timeZone?: string | null,
): string | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim())
  const tm = /^(\d{2}):(\d{2})$/.exec(timeStr.trim())
  if (!dm || !tm) return null
  const y = Number(dm[1])
  const m = Number(dm[2]) - 1
  const d = Number(dm[3])
  const h = Number(tm[1])
  const min = Number(tm[2])
  const cleanTz = timeZone?.trim()
  if (!cleanTz) {
    const dt = new Date(y, m, d, h, min, 0, 0)
    return Number.isNaN(dt.getTime()) ? null : dt.toISOString()
  }
  const approxUtc = Date.UTC(y, m, d, h, min, 0, 0)
  try {
    const parts = getCachedDateTimeFormat('en-CA', `ymdhm:${cleanTz}`, {
      timeZone: cleanTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(new Date(approxUtc))
    const py = Number(parts.find((p) => p.type === 'year')?.value)
    const pm = Number(parts.find((p) => p.type === 'month')?.value) - 1
    const pd = Number(parts.find((p) => p.type === 'day')?.value)
    const ph = Number(parts.find((p) => p.type === 'hour')?.value) % 24
    const pmin = Number(parts.find((p) => p.type === 'minute')?.value)
    const psec = Number(parts.find((p) => p.type === 'second')?.value)
    const observedWallUtc = Date.UTC(py, pm, pd, ph, pmin, psec, 0)
    const offsetMs = observedWallUtc - approxUtc
    return new Date(approxUtc - offsetMs).toISOString()
  } catch {
    return new Date(approxUtc).toISOString()
  }
}

export function todayIsoDateInTimeZone(
  refDate: Date = new Date(),
  timeZone?: string | null,
): string {
  const { year, month, day } = datePartsInTimeZone(refDate, timeZone)
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** Digits of an amount field with thousands separators, empty when empty. */
export function formatThousands(raw: string, locale: string): string {
  const digits = raw.replace(/\D+/g, '')
  if (!digits) return ''
  const intlLocale = locale.startsWith('fr') ? 'fr-FR' : 'en-US'
  return new Intl.NumberFormat(intlLocale, {
    maximumFractionDigits: 0,
    useGrouping: true,
  }).format(Number(digits))
}
