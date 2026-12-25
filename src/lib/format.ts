export function formatDate(
  iso: string | null | undefined,
  locale = 'en',
): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const intlLocale = locale.startsWith('fr') ? 'fr-FR' : 'en-GB'
  return date.toLocaleDateString(intlLocale, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })
}

export function formatTime(
  iso: string | null | undefined,
  locale = 'en',
): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const intlLocale = locale.startsWith('fr') ? 'fr-FR' : 'en-US'
  return date.toLocaleTimeString(intlLocale, {
    hour: '2-digit',
    minute: '2-digit',
  })
}
