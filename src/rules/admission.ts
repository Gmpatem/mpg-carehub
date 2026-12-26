import { uuidV5 } from '@/lib/uuidV5'

export type RoomChargeRule = 'per_night' | 'per_day'

export interface RoomChargeBedStayInput {
  id: string
  room_service_id: string
  room_name?: string
  bed_label: string
  started_at: string
  ended_at: string | null
  price_per_night: number
}

export interface RoomChargeLine {
  bed_stay_id: string
  room_service_id: string
  room_name: string
  bed_label: string
  started_at: string
  ended_at: string | null
  unit_name: 'night' | 'day'
  unit_price: number
  quantity: number
  amount: number
}

export interface RoomChargeResult {
  unitName: 'night' | 'day'
  totalUnits: number
  totalAmount: number
  lines: RoomChargeLine[]
}

const ROOM_BILL_ITEM_NAMESPACE = '8b2c4d6e-1f3a-4b5c-9d7e-0a1b2c3d4e5f'

export function computeRoomBillItemId(
  dischargeOpId: string,
  bedStayId: string,
): string {
  return uuidV5(ROOM_BILL_ITEM_NAMESPACE, `room:${dischargeOpId}:${bedStayId}`)
}

function getLocalDateKey(iso: string, timeZone: string): string {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  const parts = fmt.formatToParts(new Date(iso))
  const y = parts.find((p) => p.type === 'year')?.value ?? '1970'
  const m = parts.find((p) => p.type === 'month')?.value ?? '01'
  const d = parts.find((p) => p.type === 'day')?.value ?? '01'
  return `${y}-${m}-${d}`
}

function addDaysToDateKey(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + days))
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
}

/**
 * Returns the UTC instant (ms) of local 00:00:00 on `dateKey` in `timeZone`.
 */
function localMidnightMs(dateKey: string, timeZone: string): number {
  const [y, m, d] = dateKey.split('-').map(Number)
  const approxUtc = Date.UTC(y, m - 1, d, 0, 0, 0, 0)
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
  const parts = fmt.formatToParts(new Date(approxUtc))
  const py = Number(parts.find((p) => p.type === 'year')?.value)
  const pm = Number(parts.find((p) => p.type === 'month')?.value) - 1
  const pd = Number(parts.find((p) => p.type === 'day')?.value)
  const ph = Number(parts.find((p) => p.type === 'hour')?.value) % 24
  const pmin = Number(parts.find((p) => p.type === 'minute')?.value)
  const psec = Number(parts.find((p) => p.type === 'second')?.value)
  const observedWallUtc = Date.UTC(py, pm, pd, ph, pmin, psec, 0)
  return approxUtc - (observedWallUtc - approxUtc)
}

/**
 * Shared room charge rule matching PostgreSQL `public._compute_room_charges`:
 * - Bed stays with started_at === ended_at were replaced and never count.
 * - Each midnight between admittedAt and leavingAt in the hospital's time zone
 *   charges the bed active at that midnight.
 * - For `per_day`, adds 1 extra day priced at the last non-replaced bed.
 * - For a stay with 0 midnights, charges 1 unit priced at the last non-replaced bed.
 */
export function computeRoomCharges(input: {
  admittedAt: string
  leavingAt: string
  bedStays: readonly RoomChargeBedStayInput[]
  rule: RoomChargeRule
  timeZone?: string | null
}): RoomChargeResult {
  const tz = input.timeZone?.trim() || 'UTC'
  const unitName: 'night' | 'day' = input.rule === 'per_day' ? 'day' : 'night'

  const validStays = input.bedStays
    .filter((b) => {
      if (b.ended_at === null) return true
      return Date.parse(b.ended_at) > Date.parse(b.started_at)
    })
    .sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at))

  if (validStays.length === 0) {
    return { unitName, totalUnits: 0, totalAmount: 0, lines: [] }
  }

  const startDay = getLocalDateKey(input.admittedAt, tz)
  const endDay = getLocalDateKey(input.leavingAt, tz)
  const leavingMs = Date.parse(input.leavingAt)

  const countByStayId = new Map<string, number>()
  const bump = (stayId: string) => {
    countByStayId.set(stayId, (countByStayId.get(stayId) ?? 0) + 1)
  }

  const findActiveStayAt = (instantMs: number): RoomChargeBedStayInput => {
    for (let i = validStays.length - 1; i >= 0; i -= 1) {
      const s = validStays[i]
      const sMs = Date.parse(s.started_at)
      const eMs = s.ended_at !== null ? Date.parse(s.ended_at) : Infinity
      if (sMs <= instantMs && instantMs < eMs) {
        return s
      }
    }
    return validStays[validStays.length - 1]
  }

  let nightsCount = 0
  let cursorDay = addDaysToDateKey(startDay, 1)
  while (cursorDay <= endDay) {
    const midMs = localMidnightMs(cursorDay, tz)
    if (midMs <= leavingMs) {
      nightsCount += 1
      const active = findActiveStayAt(midMs)
      bump(active.id)
    }
    cursorDay = addDaysToDateKey(cursorDay, 1)
  }

  const lastStay = validStays[validStays.length - 1]
  if (input.rule === 'per_day') {
    bump(lastStay.id)
  } else if (nightsCount === 0) {
    bump(lastStay.id)
  }

  const lines: RoomChargeLine[] = []
  let totalUnits = 0
  let totalAmount = 0
  for (const s of validStays) {
    const qty = countByStayId.get(s.id) ?? 0
    if (qty <= 0) continue
    const amount = qty * s.price_per_night
    totalUnits += qty
    totalAmount += amount
    lines.push({
      bed_stay_id: s.id,
      room_service_id: s.room_service_id,
      room_name: s.room_name ?? '',
      bed_label: s.bed_label,
      started_at: s.started_at,
      ended_at: s.ended_at,
      unit_name: unitName,
      unit_price: s.price_per_night,
      quantity: qty,
      amount,
    })
  }

  return { unitName, totalUnits, totalAmount, lines }
}

export function computeBillTotalsWithRoom(input: {
  savedTotal: number
  paid: number
  draftTotal?: number
  roomSoFarTotal?: number
}): {
  total: number
  paid: number
  balance: number
  status: 'credit' | 'paid' | 'part_paid' | 'unpaid'
} {
  const total =
    input.savedTotal + (input.draftTotal ?? 0) + (input.roomSoFarTotal ?? 0)
  const paid = input.paid
  const balance = total - paid
  const status =
    balance < 0
      ? 'credit'
      : balance === 0
        ? 'paid'
        : paid > 0
          ? 'part_paid'
          : 'unpaid'
  return { total, paid, balance, status }
}
