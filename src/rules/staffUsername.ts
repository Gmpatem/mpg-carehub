export interface StaffIdentitySummary {
  id: string
  full_name: string
  username: string
  roles: readonly string[]
  active: boolean
}

function normalizeAsciiToken(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '')
    .replace(/^[._-]+|[._-]+$/g, '')
}

export function deriveDefaultUsername(fullName: string): string {
  const firstWord = fullName.trim().split(/\s+/)[0] ?? ''
  const cleaned = normalizeAsciiToken(firstWord)
  if (cleaned.length < 2) return cleaned
  return cleaned.slice(0, 40)
}

export type UsernameAvailabilityResult =
  { taken: false } | { taken: true; ownerName: string; suggestion: string }

export function checkUsernameAvailability(
  candidate: string,
  fullName: string,
  existingStaff: readonly StaffIdentitySummary[],
): UsernameAvailabilityResult {
  const normalized = candidate.trim().toLowerCase()
  if (!normalized) return { taken: false }

  const match = existingStaff.find(
    (s) => s.username.trim().toLowerCase() === normalized,
  )
  if (!match) {
    return { taken: false }
  }

  const takenSet = new Set(
    existingStaff.map((s) => s.username.trim().toLowerCase()),
  )
  const parts = fullName.trim().split(/\s+/).filter(Boolean)
  const first =
    normalizeAsciiToken(parts[0] ?? '') ||
    normalizeAsciiToken(normalized) ||
    'staff'
  const secondWord = parts.length > 1 ? normalizeAsciiToken(parts[1]) : ''
  const secondInitial = secondWord ? Array.from(secondWord)[0] : ''

  const proposals: string[] = []
  if (secondInitial) {
    proposals.push(`${first}.${secondInitial}`.slice(0, 40))
  }
  if (secondWord) {
    proposals.push(`${first}.${secondWord}`.slice(0, 40))
  }
  for (let n = 2; n <= 99; n += 1) {
    proposals.push(`${first}.${n}`.slice(0, 40))
  }

  const suggestion =
    proposals.find((p) => p.length >= 2 && !takenSet.has(p.toLowerCase())) ??
    `${first}.2`

  return {
    taken: true,
    ownerName: match.full_name,
    suggestion,
  }
}

export function isRemovingLastAdmin(
  targetStaffId: string,
  nextRoles: readonly string[],
  nextActive: boolean,
  allStaff: readonly StaffIdentitySummary[],
): boolean {
  const target = allStaff.find((s) => s.id === targetStaffId)
  if (!target) return false
  const wasActiveAdmin = target.active && target.roles.includes('admin')
  if (!wasActiveAdmin) return false
  const willBeActiveAdmin = nextActive && nextRoles.includes('admin')
  if (willBeActiveAdmin) return false

  return !allStaff.some(
    (s) => s.id !== targetStaffId && s.active && s.roles.includes('admin'),
  )
}
