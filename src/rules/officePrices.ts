/** Price-list drafts accept whole francs, including grouping from the formatted field. */
export function parseOfficePrice(raw: string): number | null {
  const value = raw.trim().replace(/[\s\u00a0\u202f]/g, '')
  if (!/^\d+$/.test(value) && !/^\d{1,3}(,\d{3})+$/.test(value)) return null
  const amount = Number(value.replace(/,/g, ''))
  return Number.isSafeInteger(amount) && amount <= 99_999_999 ? amount : null
}

/** Use the server's entry time when known; a future or invalid date cannot unlock fallback. */
export function canLetOwnPriceListCount(
  list: {
    entered_by: string
    status: string
    entered_at: string
    server_entered_at?: string | null
  },
  staffId: string,
  now: number,
): boolean {
  const entered = Date.parse(list.server_entered_at ?? list.entered_at)
  return (
    list.entered_by === staffId &&
    list.status === 'waiting' &&
    Number.isFinite(entered) &&
    now - entered >= 3 * 24 * 60 * 60 * 1000
  )
}
