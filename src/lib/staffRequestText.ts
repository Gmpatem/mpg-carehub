type Translate = (key: string, opts: Record<string, unknown>) => string

export interface StaffRequestTextInput {
  action: string
  full_name: string
  roles: readonly string[]
  previous_roles?: readonly string[] | null
}

export function roleList(t: Translate, roles: readonly string[]): string {
  return roles.map((r) => t(`auth:roles.${r}`, { defaultValue: r })).join(', ')
}

/** "Cashier → Cashier, Viewer" for a role change, otherwise the roles. */
export function staffRolesText(
  t: Translate,
  req: StaffRequestTextInput,
): string {
  if (req.action === 'set_roles' && req.previous_roles) {
    return t('settings:staffRequests.rolesChange', {
      before: roleList(t, req.previous_roles),
      after: roleList(t, req.roles),
    })
  }
  return roleList(t, req.roles)
}

/** One line that says what was asked, or what was done, and for whom. */
export function staffRequestText(
  t: Translate,
  req: StaffRequestTextInput,
  how: 'askTitle' | 'awayTitle',
): string {
  const what = t(`settings:staffRequests.${how}.${req.action}`, {
    name: req.full_name,
  })
  return `${what} (${staffRolesText(t, req)})`
}
