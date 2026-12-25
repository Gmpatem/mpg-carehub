export function datePartsInTimeZone(
  refDate: Date = new Date(),
  timeZone?: string | null,
): { year: number; month: number; day: number } {
  const cleanTz = timeZone?.trim()
  if (cleanTz) {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: cleanTz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(refDate)
      const y = Number(parts.find((p) => p.type === 'year')?.value)
      const m = Number(parts.find((p) => p.type === 'month')?.value)
      const d = Number(parts.find((p) => p.type === 'day')?.value)
      if (Number.isFinite(y) && Number.isFinite(m) && Number.isFinite(d)) {
        return { year: y, month: m - 1, day: d }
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
  const options: Intl.DateTimeFormatOptions = {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }
  if (timeZone?.trim()) {
    options.timeZone = timeZone.trim()
  }
  try {
    return date.toLocaleDateString(intlLocale, options)
  } catch {
    return date.toLocaleDateString(intlLocale, {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    })
  }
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
  const options: Intl.DateTimeFormatOptions = {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }
  if (timeZone?.trim()) {
    options.timeZone = timeZone.trim()
  }
  try {
    return date.toLocaleTimeString(intlLocale, options)
  } catch {
    return date.toLocaleTimeString(intlLocale, {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
  }
}

export function formatInteger(value: number, locale = 'en'): string {
  const intlLocale = locale.startsWith('fr') ? 'fr-FR' : 'en-US'
  return new Intl.NumberFormat(intlLocale, {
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
  const opts: Intl.DateTimeFormatOptions = {
    day: 'numeric',
    month: 'short',
    ...(timeZone?.trim() ? { timeZone: timeZone.trim() } : {}),
  }
  let dateLabel: string
  try {
    dateLabel = date.toLocaleDateString(intlLocale, opts)
  } catch {
    dateLabel = date.toLocaleDateString(intlLocale, {
      day: 'numeric',
      month: 'short',
    })
  }
  return `${dateLabel}, ${timeStr}`
}
