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

/** The same decision description is used on Home and in Staff requests. */
export function staffDecisionWords(
  t: Translate,
  request: StaffRequestTextInput & {
    status: string
    username: string
    asked_at: string
    asked_by: string
    decided_by: string | null
    decided_at: string | null
  },
  name: string,
  when: string,
) {
  const away = request.status === 'approved_away'
  return {
    title: t(
      away
        ? 'settings:staffRequests.awayHeading'
        : `settings:staffRequests.askTitle.${request.action}`,
      { name: request.full_name },
    ),
    subtitle: t(
      away
        ? 'settings:staffRequests.addedAwayBy'
        : 'settings:staffRequests.askedBy',
      { name, when },
    ),
    name: request.full_name,
    fields: [
      { label: t('settings:staff.usernameLabel', {}), value: request.username },
      {
        label: t('settings:staff.rolesLabel', {}),
        value: staffRolesText(t, request),
      },
    ],
    notice: t(
      away
        ? `settings:director.undoHelp.${request.action}`
        : 'settings:director.provisioningHelp',
      {},
    ),
    positive: t(
      away ? 'settings:staffRequests.keep' : 'settings:director.approve',
      {},
    ),
    negative: t(
      away ? 'settings:staffRequests.undo' : 'settings:director.refuse',
      {},
    ),
    cancel: t('common:actions.cancel', {}),
    closeLabel: t('common:actions.closeDialog', {}),
  }
}

export function staffDecisionToast(
  t: Translate,
  request: StaffRequestTextInput & { status: string },
  positive: boolean,
): string {
  if (request.status === 'approved_away')
    return positive
      ? t('settings:staffRequests.keptToast', {})
      : t(`settings:staffRequests.undoneToastFor.${request.action}`, {
          name: request.full_name,
        })
  if (!positive) return t('settings:staffRequests.refusedToast', {})
  return request.action === 'set_roles' || request.action === 'deactivate'
    ? t('settings:staffRequests.approvedDoneToast', {})
    : t('settings:staffRequests.approvedToast', { name: request.full_name })
}
