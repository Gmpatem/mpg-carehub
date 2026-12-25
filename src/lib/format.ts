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
