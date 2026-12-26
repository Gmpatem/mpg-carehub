/** What a staff request changes, without the database around it. */
export interface StaffRequestChange {
  id: string
  action: 'add' | 'set_roles' | 'deactivate' | 'activate' | 'reset_password'
  target_staff_id: string | null
  roles: readonly string[]
  previous_roles?: readonly string[] | null
  previous_active?: boolean | null
  status: string
  asked_at: string
}

export interface StaffState {
  roles?: string[]
  active?: boolean
}

function sameRoles(a: readonly string[], b: readonly string[]): boolean {
  return [...a].sort().join(',') === [...b].sort().join(',')
}

function sameKind(a: StaffRequestChange, b: StaffRequestChange): boolean {
  const isSwitch = (r: StaffRequestChange) =>
    r.action === 'activate' || r.action === 'deactivate'
  return a.action === b.action || (isSwitch(a) && isSwitch(b))
}

/**
 * The state a person gets back when the Director presses Undo.
 * Mirrors public.op_staff_request_undo. Null means nothing changes now: a later
 * change still counts, or the Director has given other roles since.
 */
export function staffStateAfterUndo(
  request: StaffRequestChange,
  person: { roles: readonly string[] },
  allRequests: readonly StaffRequestChange[],
): StaffState | null {
  if (
    request.action === 'add' ||
    (request.action === 'set_roles' && !request.previous_roles)
  ) {
    return { active: false }
  }
  const laterStands = allRequests.some(
    (r) =>
      r.id !== request.id &&
      r.target_staff_id === request.target_staff_id &&
      r.status === 'approved_away' &&
      r.asked_at > request.asked_at &&
      sameKind(r, request),
  )
  if (laterStands) return null
  if (request.action === 'set_roles') {
    return sameRoles(person.roles, request.roles)
      ? { roles: [...(request.previous_roles ?? [])] }
      : null
  }
  return { active: request.previous_active ?? request.action === 'deactivate' }
}
