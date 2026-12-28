/** Last synchronization is evidence of synced records, never proof of presence. */
export function isComputerSyncStale(
  lastSeen: string | null | undefined,
  now: number,
): boolean {
  const seen = lastSeen ? Date.parse(lastSeen) : NaN
  return !Number.isFinite(seen) || now - seen > 15 * 60 * 1000
}

/** Only explicit origin IDs attribute an event to a computer. Older events stay unassigned. */
export function actionsForComputer<
  T extends { deviceId?: string | null; at: string },
>(actions: readonly T[], deviceId: string): T[] {
  return actions
    .filter((action) => action.deviceId === deviceId)
    .sort((a, b) => b.at.localeCompare(a.at))
}

export function computerOpenMoney(
  rows: readonly {
    deviceId: string
    expectedByMethod: Record<string, number>
  }[],
  deviceId: string,
) {
  let cash = 0
  let other = 0
  for (const row of rows) {
    if (row.deviceId !== deviceId) continue
    for (const [method, amount] of Object.entries(row.expectedByMethod)) {
      if (method === 'cash') cash += amount
      else other += amount
    }
  }
  return { cash, other }
}
