import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useOutletContext, useParams } from 'react-router'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Segment } from '@/components/shared/Segment'
import { InlineSelect } from '@/components/shared/InlineControls'
import { Choice } from '@/components/shared/Choice'
import { OfficeNote } from '@/components/shared/OfficeNote'
import { filteredOfficeStaff } from '@/rules/officeStaff'
import { Field } from '@/components/shared/Field'
import { FieldGroup } from '@/components/shared/FieldGroup'
import { LoadingRows } from '@/components/shared/LoadingRows'
import {
  MultiChoice,
  type MultiChoiceOption,
} from '@/components/shared/MultiChoice'
import { Notice } from '@/components/shared/Notice'
import { SectionCard } from '@/components/shared/SectionCard'
import { Status } from '@/components/shared/Status'
import { BodyText, FactRow, HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { normalizeHospitalCode } from '@/config/hospital'
import { useHospitalRecord } from '@/db/hospital'
import { getHospitalDb } from '@/db/database'
import { useHospitalStaffList } from '@/db/staff'
import type { StaffRecord, StaffRequestRecord } from '@/db/types'
import { StaffRequestsPanel } from '@/features/settings/components/StaffRequestsPanel'
import { useSettingsSectionContext } from '@/features/settings/settingsContext'
import { generateOneTimePassword } from '@/lib/oneTimePassword'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { ROLES, type RoleCode } from '@/rules/permissions'
import {
  checkUsernameAvailability,
  deriveDefaultUsername,
  isRemovingLastAdmin,
} from '@/rules/staffUsername'
import { useSyncSnapshot } from '@/sync/receiver'
import { askStaffRequestOp } from '@/sync/officeDecisionsOps'
import {
  defaultStaffAdminCaller,
  runStaffAdminAction,
  type StaffAdminCaller,
} from '@/sync/staffAdmin'

const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{1,39}$/

type StaffDialogState =
  | { kind: 'closed' }
  | { kind: 'add' }
  | {
      kind: 'otp'
      mode: 'added' | 'reset'
      fullName: string
      username: string
      password: string
    }
  | {
      kind: 'edit'
      staffId: string
      subView: 'form' | 'reset_confirm' | 'deactivate_confirm' | 'last_admin'
    }

type SimpleRole = 'cashier' | 'pharmacist' | 'storekeeper' | 'viewer'

const SIMPLE_ROLES: readonly string[] = [
  'cashier',
  'pharmacist',
  'storekeeper',
  'viewer',
] satisfies SimpleRole[]

/** The Director decides at once. Others ask first, or say that the Director is away. */
type ChangeMode = 'direct' | 'ask' | 'away'

export interface StaffSectionProps {
  onlineOverride?: boolean
  callStaffAdmin?: StaffAdminCaller
}

export default function StaffSection({
  onlineOverride,
  callStaffAdmin = defaultStaffAdminCaller,
}: StaffSectionProps = {}) {
  const { code = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t } = useTranslation(['settings', 'common'])
  const outletCtx = useOutletContext<
    { activeStaffId?: string; activeStaffRoles?: readonly string[] } | undefined
  >()
  const { setHeaderAction } = useSettingsSectionContext()
  const staffRows = useHospitalStaffList(normalizedCode)
  const clinic = useHospitalRecord(normalizedCode)
  const syncSnap = useSyncSnapshot(normalizedCode)
  const online = onlineOverride ?? syncSnap.online

  const [fallbackActorId, setFallbackActorId] = useState('')
  const [fallbackRoles, setFallbackRoles] = useState<string[]>([])
  const actorStaffId = outletCtx?.activeStaffId || fallbackActorId
  const actorRoles = outletCtx?.activeStaffRoles ?? fallbackRoles
  const isDirectorActor =
    actorRoles.includes('admin') || actorRoles.length === 0
  const { submitting, runLocked } = useSubmitLock()

  const [dialog, setDialog] = useState<StaffDialogState>({ kind: 'closed' })
  const [addFullName, setAddFullName] = useState('')
  const [addUsername, setAddUsername] = useState('')
  const [usernameEditedManually, setUsernameEditedManually] = useState(false)
  const [addRoles, setAddRoles] = useState<RoleCode[]>([])
  const [addErrors, setAddErrors] = useState<{
    fullName?: string
    username?: string
    roles?: string
    server?: string
  }>({})

  const [editFullName, setEditFullName] = useState('')
  const [editRoles, setEditRoles] = useState<RoleCode[]>([])
  const [editErrors, setEditErrors] = useState<{
    fullName?: string
    roles?: string
    server?: string
  }>({})

  const addNameInputRef = useRef<HTMLInputElement>(null)
  const addUsernameInputRef = useRef<HTMLInputElement>(null)
  const editNameInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (outletCtx?.activeStaffId || !normalizedCode) return
    let cancelled = false
    void getHospitalDb(normalizedCode)
      .local_staff_auth.toCollection()
      .first()
      .then((staff) => {
        if (!cancelled && staff) {
          setFallbackActorId(staff.staff_id)
          setFallbackRoles(staff.roles)
        }
      })
      // The page was left and its database closed before the answer came.
      .catch((error: unknown) => {
        if (!cancelled) throw error
      })
    return () => {
      cancelled = true
    }
  }, [outletCtx?.activeStaffId, normalizedCode])

  const openAddDialog = useCallback(() => {
    setAddFullName('')
    setAddUsername('')
    setUsernameEditedManually(false)
    setAddRoles([])
    setAddErrors({})
    setDialog({ kind: 'add' })
  }, [])

  useEffect(() => {
    setHeaderAction(
      <Button
        type="button"
        variant="main"
        disabled={!online}
        onClick={openAddDialog}
      >
        {t('settings:staff.addStaff')}
      </Button>,
    )
    return () => {
      setHeaderAction(null)
    }
  }, [online, openAddDialog, setHeaderAction, t])

  const roleOptions: MultiChoiceOption<RoleCode>[] = useMemo(
    () =>
      (isDirectorActor ? ROLES : ROLES.filter((r) => SIMPLE_ROLES.includes(r)))
        .filter(
          (role) =>
            !clinic ||
            ((role !== 'pharmacist' || clinic.modules.includes('pharmacy')) &&
              (role !== 'storekeeper' || clinic.modules.includes('inventory'))),
        )
        .map((role) => ({
          value: role,
          label: t(`settings:staff.roleNames.${role}`),
        })),
    [isDirectorActor, clinic, t],
  )

  const openEditDialog = useCallback((row: StaffRecord) => {
    setEditFullName(row.full_name)
    setEditRoles(
      row.roles.filter((r): r is RoleCode =>
        (ROLES as readonly string[]).includes(r),
      ),
    )
    setEditErrors({})
    setDialog({ kind: 'edit', staffId: row.id, subView: 'form' })
  }, [])

  const staffList = useMemo(() => staffRows ?? [], [staffRows])
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [tab, setTab] = useState<'members' | 'requests'>('members')
  const displayedStaff = useMemo(
    () => filteredOfficeStaff(staffList, query, roleFilter, statusFilter),
    [staffList, query, roleFilter, statusFilter],
  )

  const activeAdminCount = useMemo(
    () => staffList.filter((s) => s.active && s.roles.includes('admin')).length,
    [staffList],
  )

  const liveAddUsernameCheck = useMemo(() => {
    if (dialog.kind !== 'add') return { taken: false as const }
    return checkUsernameAvailability(addUsername, addFullName, staffList)
  }, [dialog.kind, addUsername, addFullName, staffList])

  const editTarget = useMemo(() => {
    if (dialog.kind !== 'edit') return null
    return staffList.find((s) => s.id === dialog.staffId) ?? null
  }, [dialog, staffList])

  const handleAddNameChange = (value: string) => {
    setAddFullName(value)
    setAddErrors((prev) => ({
      ...prev,
      fullName: undefined,
      server: undefined,
    }))
    if (!usernameEditedManually) {
      setAddUsername(deriveDefaultUsername(value))
      setAddErrors((prev) => ({ ...prev, username: undefined }))
    }
  }

  const handleCreateSubmit = (mode: ChangeMode = 'direct') => {
    const trimmedName = addFullName.trim()
    const cleanUsername = addUsername.trim().toLowerCase()

    if (!trimmedName) {
      setAddErrors({ fullName: t('settings:staff.fullNameRequired') })
      addNameInputRef.current?.focus()
      return
    }
    if (!USERNAME_RE.test(cleanUsername)) {
      setAddErrors({ username: t('settings:staff.usernameInvalid') })
      addUsernameInputRef.current?.focus()
      return
    }
    const avail = checkUsernameAvailability(
      cleanUsername,
      trimmedName,
      staffList,
    )
    if (avail.taken) {
      setAddErrors({
        username: t('settings:staff.usernameTaken', {
          owner: avail.ownerName,
          suggestion: avail.suggestion,
        }),
      })
      addUsernameInputRef.current?.focus()
      return
    }
    if (addRoles.length === 0) {
      setAddErrors({ roles: t('settings:staff.chooseRoleError') })
      return
    }

    setAddErrors({})
    if (mode === 'ask') {
      void runLocked(async () => {
        const clinicId = staffList[0]?.clinic_id ?? ''
        await askStaffRequestOp({
          hospitalCode: normalizedCode,
          clinicId,
          fullName: trimmedName,
          username: cleanUsername,
          roles: addRoles.filter(isSimpleRole),
          staffId: actorStaffId,
        })
        setDialog({ kind: 'closed' })
        appFeedback.showToast({
          tone: 'ok',
          message: t('settings:staffRequests.sentToDirector'),
        })
      })
      return
    }
    void runLocked(async () => {
      const otp = generateOneTimePassword()
      const res = await runStaffAdminAction(
        normalizedCode,
        actorStaffId,
        {
          action: 'create',
          full_name: trimmedName,
          username: cleanUsername,
          password: otp,
          roles: [...addRoles],
          must_change_password: true,
          ...(mode === 'away' ? { approve_away: true } : {}),
        },
        callStaffAdmin,
      )
      if (!res.ok) {
        if (res.kind === 'username_taken') {
          setAddErrors({ username: t('settings:staff.usernameTakenGeneric') })
          addUsernameInputRef.current?.focus()
        } else if (res.kind === 'simple_roles_only') {
          setAddErrors({ server: t('settings:staffRequests.simpleRolesOnly') })
        } else {
          setAddErrors({ server: t('settings:staff.requestFailed') })
        }
        return
      }
      setDialog({
        kind: 'otp',
        mode: 'added',
        fullName: res.staff.full_name,
        username: res.staff.username,
        password: otp,
      })
    })
  }

  /** Errors that are the same for every change of an existing person. */
  const showEditError = (
    res: Exclude<Awaited<ReturnType<typeof runStaffAdminAction>>, { ok: true }>,
    staffIdOfRow: string,
  ) => {
    if (res.kind === 'last_admin') {
      setDialog({
        kind: 'edit',
        staffId: staffIdOfRow,
        subView: 'last_admin',
      })
      return
    }
    setEditErrors({ server: staffErrorText(res.kind) })
  }

  const staffErrorText = (kind: string) =>
    kind === 'simple_roles_only'
      ? t('settings:staffRequests.simpleRolesOnly')
      : kind === 'director_only_reactivate'
        ? t('settings:staffRequests.directorOnlyReactivate')
        : kind === 'staff_already_active'
          ? t('settings:staffRequests.alreadyActive')
          : t('settings:staff.requestFailed')

  const askDirector = async (
    person: StaffRecord,
    action: 'set_roles' | 'deactivate' | 'activate',
    roles: readonly string[],
  ): Promise<boolean> => {
    // Only the four simple roles can be asked for this way, before and after the change.
    if (![...person.roles, ...roles].every(isSimpleRole)) {
      setEditErrors({ server: t('settings:staffRequests.simpleRolesOnly') })
      return false
    }
    await askStaffRequestOp({
      hospitalCode: normalizedCode,
      clinicId: person.clinic_id,
      action,
      targetStaffId: person.id,
      fullName: person.full_name,
      username: person.username,
      roles: roles.filter(isSimpleRole),
      staffId: actorStaffId,
    })
    appFeedback.showToast({
      tone: 'ok',
      message: t('settings:staffRequests.sentToDirector'),
    })
    return true
  }

  const editRolesChanged =
    editTarget !== null &&
    (editRoles.length !== editTarget.roles.length ||
      editRoles.some((r) => !editTarget.roles.includes(r)))

  const handleSaveEdit = (mode: ChangeMode = 'direct') => {
    if (!editTarget || dialog.kind !== 'edit') return
    const trimmedName = editFullName.trim()
    if (!trimmedName) {
      setEditErrors({ fullName: t('settings:staff.fullNameRequired') })
      editNameInputRef.current?.focus()
      return
    }
    if (editRoles.length === 0) {
      setEditErrors({ roles: t('settings:staff.chooseRoleError') })
      return
    }

    if (
      isRemovingLastAdmin(
        editTarget.id,
        editRoles,
        editTarget.active,
        staffList,
      )
    ) {
      setDialog({
        kind: 'edit',
        staffId: editTarget.id,
        subView: 'last_admin',
      })
      return
    }

    const nameChanged = trimmedName !== editTarget.full_name
    const rolesChanged = editRolesChanged

    if (!nameChanged && !rolesChanged) {
      setDialog({ kind: 'closed' })
      return
    }

    setEditErrors({})
    void runLocked(async () => {
      if (nameChanged) {
        const resName = await runStaffAdminAction(
          normalizedCode,
          actorStaffId,
          {
            action: 'set_name',
            staff_id: editTarget.id,
            full_name: trimmedName,
          },
          callStaffAdmin,
        )
        if (!resName.ok) {
          setEditErrors({ server: t('settings:staff.requestFailed') })
          return
        }
      }
      if (rolesChanged && mode === 'ask') {
        if (await askDirector(editTarget, 'set_roles', editRoles)) {
          setDialog({ kind: 'closed' })
        }
        return
      }
      if (rolesChanged) {
        const resRoles = await runStaffAdminAction(
          normalizedCode,
          actorStaffId,
          {
            action: 'set_roles',
            staff_id: editTarget.id,
            roles: [...editRoles],
            ...(mode === 'away' ? { approve_away: true } : {}),
          },
          callStaffAdmin,
        )
        if (!resRoles.ok) {
          showEditError(resRoles, editTarget.id)
          return
        }
      }
      appFeedback.showToast({ message: t('settings:staff.savedToast') })
      setDialog({ kind: 'closed' })
    })
  }

  const handleConfirmResetPassword = () => {
    if (!editTarget) return
    void runLocked(async () => {
      const otp = generateOneTimePassword()
      const res = await runStaffAdminAction(
        normalizedCode,
        actorStaffId,
        {
          action: 'reset_password',
          staff_id: editTarget.id,
          password: otp,
          must_change_password: true,
        },
        callStaffAdmin,
      )
      if (!res.ok) {
        setEditErrors({ server: t('settings:staff.requestFailed') })
        return
      }
      setDialog({
        kind: 'otp',
        mode: 'reset',
        fullName: res.staff.full_name,
        username: res.staff.username,
        password: otp,
      })
    })
  }

  const handleConfirmDeactivate = (mode: ChangeMode) => {
    if (!editTarget) return
    void runLocked(async () => {
      if (mode === 'ask') {
        if (await askDirector(editTarget, 'deactivate', editTarget.roles)) {
          setDialog({ kind: 'closed' })
        }
        return
      }
      const res = await runStaffAdminAction(
        normalizedCode,
        actorStaffId,
        {
          action: 'deactivate',
          staff_id: editTarget.id,
          ...(mode === 'away' ? { approve_away: true } : {}),
        },
        callStaffAdmin,
      )
      if (!res.ok) {
        showEditError(res, editTarget.id)
        return
      }
      appFeedback.showToast({ message: t('settings:staff.savedToast') })
      setDialog({ kind: 'closed' })
    })
  }

  const handleActivateAgain = (mode: ChangeMode) => {
    if (!editTarget) return
    void runLocked(async () => {
      if (mode === 'ask') {
        if (await askDirector(editTarget, 'activate', editTarget.roles)) {
          setDialog({ kind: 'closed' })
        }
        return
      }
      const otp = generateOneTimePassword()
      const res = await runStaffAdminAction(
        normalizedCode,
        actorStaffId,
        {
          action: 'activate',
          staff_id: editTarget.id,
          password: otp,
          ...(mode === 'away' ? { approve_away: true } : {}),
        },
        callStaffAdmin,
      )
      if (!res.ok) {
        showEditError(res, editTarget.id)
        return
      }
      setDialog({
        kind: 'otp',
        mode: 'reset',
        fullName: res.staff.full_name,
        username: res.staff.username,
        password: otp,
      })
    })
  }

  const columns: DataTableColumn<StaffRecord>[] = useMemo(
    () => [
      {
        key: 'name',
        header: t('settings:staff.colName'),
        render: (row) => (
          <div className="flex flex-col gap-1">
            <BodyText weight="semibold">{row.full_name}</BodyText>
            <HelpText>
              {row.full_name
                .split(/\s+/)
                .map((word) => word[0])
                .slice(0, 2)
                .join('')
                .toUpperCase()}
            </HelpText>
          </div>
        ),
      },
      {
        key: 'username',
        header: t('settings:staff.colUsername'),
        render: (row) => row.username,
      },
      {
        key: 'roles',
        header: t('settings:staff.colRoles'),
        render: (row) =>
          row.roles
            .map((r) => t(`settings:staff.roleNames.${r}`, { defaultValue: r }))
            .join(', '),
      },
      {
        key: 'status',
        header: t('settings:staff.colStatus'),
        render: (row) =>
          !row.active ? (
            <Status tone="info" label={t('settings:staff.statusDeactivated')} />
          ) : row.must_change_password ? (
            <Status tone="warn" label={t('settings:staff.statusFirstLogin')} />
          ) : (
            <Status tone="ok" label={t('settings:staff.statusActive')} />
          ),
      },
      {
        key: 'actions',
        header: '',
        align: 'right',
        render: (row) => (
          <Button
            type="button"
            variant="other"
            size="sm"
            disabled={!online}
            onClick={() => openEditDialog(row)}
          >
            {t('settings:staff.edit')}
          </Button>
        ),
      },
    ],
    [online, openEditDialog, t],
  )

  if (staffRows === undefined) {
    return <LoadingRows rows={5} />
  }

  const addUsernameError =
    addErrors.username ??
    (liveAddUsernameCheck.taken
      ? t('settings:staff.usernameTaken', {
          owner: liveAddUsernameCheck.ownerName,
          suggestion: liveAddUsernameCheck.suggestion,
        })
      : undefined)

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      {!online ? (
        <Notice
          tone="warn"
          title={t('settings:staff.offlineTitle')}
          body={t('settings:staff.offlineBody')}
        />
      ) : null}

      {isDirectorActor ? (
        <Segment
          appearance="underline"
          ariaLabel={t('settings:tabs.staff')}
          value={tab}
          onChange={setTab}
          options={[
            { value: 'members', label: t('settings:director.staffMembers') },
            { value: 'requests', label: t('settings:director.requests') },
          ]}
        />
      ) : null}

      {!isDirectorActor || tab === 'requests' ? (
        <StaffRequestsPanel
          hospitalCode={normalizedCode}
          clinicId={staffList[0]?.clinic_id ?? ''}
          activeStaffId={actorStaffId}
          activeRoles={actorRoles}
          timeZone={clinic?.time_zone}
          onFulfillApprovedRequest={(req: StaffRequestRecord) => {
            void runLocked(async () => {
              const otp = generateOneTimePassword()
              const res = await runStaffAdminAction(
                normalizedCode,
                actorStaffId,
                req.action === 'activate' && req.target_staff_id
                  ? {
                      action: 'activate',
                      staff_id: req.target_staff_id,
                      password: otp,
                      request_id: req.id,
                    }
                  : {
                      action: 'create',
                      full_name: req.full_name,
                      username: req.username,
                      password: otp,
                      roles: [...req.roles],
                      must_change_password: true,
                      request_id: req.id,
                    },
                callStaffAdmin,
              )
              if (res.ok) {
                // Mark request used locally immediately so "Ready to start" hides it before pull
                void getHospitalDb(normalizedCode).staff_requests.update(
                  req.id,
                  {
                    status: 'used',
                    target_staff_id: res.staff.id,
                  },
                )
                // One-time password is shown ONLY in this dialog (never toast/bell)
                setDialog({
                  kind: 'otp',
                  mode: req.action === 'activate' ? 'reset' : 'added',
                  fullName: req.full_name,
                  username: req.username,
                  password: otp,
                })
              } else {
                appFeedback.showToast({
                  tone: 'bad',
                  message: staffErrorText(res.kind),
                })
              }
            })
          }}
        />
      ) : null}

      {!isDirectorActor || tab === 'members' ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mb-4 flex flex-wrap items-end gap-4">
            <div className="w-full max-w-sm">
              <Field
                label={t('settings:office.findStaff')}
                value={query}
                onChange={setQuery}
              />
            </div>
            {isDirectorActor ? (
              <>
                <InlineSelect
                  ariaLabel={t('settings:staff.colRoles')}
                  value={roleFilter}
                  onChange={setRoleFilter}
                  options={[
                    { value: 'all', label: t('settings:director.allRoles') },
                    ...roleOptions.map((role) => ({
                      value: role.value,
                      label: role.label,
                    })),
                  ]}
                />
                <InlineSelect
                  ariaLabel={t('settings:staff.colStatus')}
                  value={statusFilter}
                  onChange={setStatusFilter}
                  options={[
                    { value: 'all', label: t('settings:director.allStatuses') },
                    {
                      value: 'active',
                      label: t('settings:staff.statusActive'),
                    },
                    {
                      value: 'first_login',
                      label: t('settings:staff.statusFirstLogin'),
                    },
                    {
                      value: 'deactivated',
                      label: t('settings:staff.statusDeactivated'),
                    },
                  ]}
                />
                {activeAdminCount === 1 ? (
                  <Status
                    tone="warn"
                    label={t('settings:staff.onlyOneAdminTitle')}
                  />
                ) : null}
              </>
            ) : (
              <Choice
                ariaLabel={t('settings:staff.colRoles')}
                value={roleFilter}
                onChange={setRoleFilter}
                options={[
                  'all',
                  'cashier',
                  'pharmacist',
                  'storekeeper',
                  'office',
                ].map((value) => ({
                  value,
                  label: t(
                    value === 'all'
                      ? 'settings:office.allStaff'
                      : value === 'office'
                        ? 'settings:office.officeRoles'
                        : `settings:staff.roleNames.${value}`,
                  ),
                }))}
              />
            )}
          </div>
          <DataTable
            office
            columns={columns}
            rows={displayedStaff}
            footer={t('settings:office.staffAccessHelp')}
          />
        </div>
      ) : null}

      {/* Add staff member */}
      <Dialog
        open={dialog.kind === 'add'}
        onOpenChange={(open) => {
          if (!open) setDialog({ kind: 'closed' })
        }}
      >
        <DialogContent office closeLabel={t('common:actions.closeDialog')}>
          <DialogHeader>
            <DialogTitle>{t('settings:staff.addStaff')}</DialogTitle>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              // Enter never chooses between asking and approving.
              if (isDirectorActor) handleCreateSubmit()
            }}
          >
            <Field
              label={t('settings:staff.fullNameLabel')}
              inputRef={addNameInputRef}
              maxLength={160}
              autoFocus
              value={addFullName}
              error={addErrors.fullName}
              onChange={handleAddNameChange}
            />

            <Field
              label={t('settings:staff.usernameLabel')}
              inputRef={addUsernameInputRef}
              maxLength={40}
              help={t('settings:staff.usernameHelp')}
              value={addUsername}
              error={addUsernameError}
              onChange={(val) => {
                setUsernameEditedManually(true)
                setAddUsername(val.toLowerCase())
                setAddErrors((prev) => ({
                  ...prev,
                  username: undefined,
                  server: undefined,
                }))
              }}
            />

            <FieldGroup
              label={t('settings:staff.rolesLabel')}
              error={addErrors.roles}
            >
              <MultiChoice<RoleCode>
                ariaLabel={t('settings:staff.rolesLabel')}
                options={roleOptions}
                values={addRoles}
                onChange={(next) => {
                  setAddRoles(next)
                  setAddErrors((prev) => ({ ...prev, roles: undefined }))
                }}
              />
            </FieldGroup>

            {addRoles.length > 0 ? (
              <div className="flex flex-col gap-1">
                {addRoles.map((role) => (
                  <HelpText key={role}>
                    {t(`settings:staff.roleDescriptions.${role}`)}
                  </HelpText>
                ))}
                {addRoles.includes('storekeeper') &&
                (addRoles.includes('pharmacist') ||
                  addRoles.includes('cashier')) ? (
                  <Notice
                    tone="info"
                    title={t('settings:staff.dualStockRoleNotice')}
                  />
                ) : null}
              </div>
            ) : null}

            {!isDirectorActor ? (
              <OfficeNote>{t('settings:office.staffApprovalHelp')}</OfficeNote>
            ) : null}
            {addErrors.server ? (
              <Notice tone="bad" title={addErrors.server} />
            ) : null}

            <DialogFooter>
              <Button
                type="button"
                variant="other"
                onClick={() => setDialog({ kind: 'closed' })}
              >
                {t('common:actions.cancel')}
              </Button>
              {isDirectorActor ? (
                <Button type="submit" variant="main" loading={submitting}>
                  {t('settings:staff.addStaff')}
                </Button>
              ) : (
                <ChangeButtons
                  isDirector={false}
                  label={t('settings:staff.addStaff')}
                  submitting={submitting}
                  onChoose={handleCreateSubmit}
                />
              )}
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* One-time password display (shown once) */}
      <Dialog
        open={dialog.kind === 'otp'}
        onOpenChange={(open) => {
          if (!open) setDialog({ kind: 'closed' })
        }}
      >
        <DialogContent office closeLabel={t('common:actions.closeDialog')}>
          {dialog.kind === 'otp' ? (
            <>
              <DialogHeader>
                <DialogTitle>
                  {dialog.mode === 'added'
                    ? t('settings:staff.addedTitle', { name: dialog.fullName })
                    : t('settings:staff.newPasswordTitle', {
                        name: dialog.fullName,
                      })}
                </DialogTitle>
              </DialogHeader>
              <div className="flex flex-col gap-4">
                <BodyText>
                  {t('settings:staff.otpGiveToStaff', {
                    name: dialog.fullName,
                  })}
                </BodyText>
                <SectionCard>
                  <FactRow
                    label={t('settings:staff.usernameLabel')}
                    value={dialog.username}
                  />
                  <FactRow
                    label={t('settings:staff.oneTimePasswordLabel')}
                    value={dialog.password}
                    numeric
                  />
                </SectionCard>
                <Notice
                  tone="warn"
                  title={t('settings:staff.otpShownOnceHelp')}
                />
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="other"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(
                        `${dialog.username} / ${dialog.password}`,
                      )
                      appFeedback.showToast({
                        message: t('settings:staff.copied'),
                      })
                    } catch {
                      appFeedback.showToast({
                        tone: 'bad',
                        message: t('settings:director.copyFailed'),
                      })
                    }
                  }}
                >
                  {t('settings:staff.copy')}
                </Button>
                <Button
                  type="button"
                  variant="main"
                  onClick={() => setDialog({ kind: 'closed' })}
                >
                  {t('common:actions.close')}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Edit / Deactivate / Reset password / Activate again / Last Admin */}
      <Dialog
        open={dialog.kind === 'edit'}
        onOpenChange={(open) => {
          if (!open) setDialog({ kind: 'closed' })
        }}
      >
        <DialogContent office closeLabel={t('common:actions.closeDialog')}>
          {dialog.kind === 'edit' && editTarget ? (
            dialog.subView === 'last_admin' ? (
              <>
                <DialogHeader>
                  <DialogTitle>
                    {t('settings:staff.lastAdminTitle', {
                      name: editTarget.full_name,
                    })}
                  </DialogTitle>
                </DialogHeader>
                <Notice tone="warn" title={t('settings:staff.lastAdminBody')} />
                <DialogFooter>
                  <Button
                    type="button"
                    variant="main"
                    onClick={() => setDialog({ kind: 'closed' })}
                  >
                    {t('common:actions.close')}
                  </Button>
                </DialogFooter>
              </>
            ) : !editTarget.active ? (
              <>
                <DialogHeader>
                  <DialogTitle>
                    {t('settings:director.reactivateTitle', {
                      name: editTarget.full_name,
                    })}
                  </DialogTitle>
                </DialogHeader>
                <SectionCard>
                  <FactRow
                    label={t('settings:staff.usernameLabel')}
                    value={editTarget.username}
                  />
                  <FactRow
                    label={t('settings:staff.rolesLabel')}
                    value={editTarget.roles
                      .map((role) => t(`settings:staff.roleNames.${role}`))
                      .join(', ')}
                  />
                </SectionCard>
                <BodyText>
                  {!isDirectorActor && editTarget.undone_by_director
                    ? t('settings:staffRequests.directorOnlyReactivate')
                    : t('settings:director.reactivateHelp')}
                </BodyText>
                {editErrors.server ? (
                  <Notice tone="bad" title={editErrors.server} />
                ) : null}
                <DialogFooter>
                  <Button
                    type="button"
                    variant="other"
                    onClick={() => setDialog({ kind: 'closed' })}
                  >
                    {t('common:actions.cancel')}
                  </Button>
                  {isDirectorActor || !editTarget.undone_by_director ? (
                    <ChangeButtons
                      isDirector={isDirectorActor}
                      label={t('settings:staff.activateAgain')}
                      submitting={submitting}
                      onChoose={handleActivateAgain}
                    />
                  ) : null}
                </DialogFooter>
              </>
            ) : dialog.subView === 'reset_confirm' ? (
              <>
                <DialogHeader>
                  <DialogTitle>
                    {t('settings:staff.resetConfirmTitle', {
                      name: editTarget.full_name,
                    })}
                  </DialogTitle>
                </DialogHeader>
                <SectionCard>
                  <FactRow
                    label={t('settings:staff.usernameLabel')}
                    value={editTarget.username}
                  />
                </SectionCard>
                <BodyText>{t('settings:staff.resetConfirmBody')}</BodyText>
                {editErrors.server ? (
                  <Notice tone="bad" title={editErrors.server} />
                ) : null}
                <DialogFooter>
                  <Button
                    type="button"
                    variant="other"
                    onClick={() =>
                      setDialog({
                        kind: 'edit',
                        staffId: editTarget.id,
                        subView: 'form',
                      })
                    }
                  >
                    {t('settings:staff.goBack')}
                  </Button>
                  <Button
                    type="button"
                    variant="main"
                    loading={submitting}
                    onClick={handleConfirmResetPassword}
                  >
                    {t('settings:staff.giveNewPassword')}
                  </Button>
                </DialogFooter>
              </>
            ) : dialog.subView === 'deactivate_confirm' ? (
              <>
                <DialogHeader>
                  <DialogTitle>
                    {t('settings:staff.deactivateConfirmTitle', {
                      name: editTarget.full_name,
                    })}
                  </DialogTitle>
                </DialogHeader>
                <SectionCard>
                  <BodyText weight="bold">{editTarget.full_name}</BodyText>
                  <HelpText>{editTarget.username}</HelpText>
                </SectionCard>
                <Notice
                  tone="bad"
                  title={t('settings:staff.deactivateConfirmBody', {
                    name: editTarget.full_name,
                  })}
                />
                {editErrors.server ? (
                  <Notice tone="bad" title={editErrors.server} />
                ) : null}
                <DialogFooter>
                  <Button
                    type="button"
                    variant="other"
                    onClick={() =>
                      setDialog({
                        kind: 'edit',
                        staffId: editTarget.id,
                        subView: 'form',
                      })
                    }
                  >
                    {t('settings:staff.keepActive')}
                  </Button>
                  <ChangeButtons
                    isDirector={isDirectorActor}
                    label={t('settings:staff.deactivate')}
                    danger
                    submitting={submitting}
                    onChoose={handleConfirmDeactivate}
                  />
                </DialogFooter>
              </>
            ) : (
              <>
                <DialogHeader>
                  <DialogTitle>{t('settings:director.editStaff')}</DialogTitle>
                  <HelpText>{editTarget.full_name}</HelpText>
                </DialogHeader>
                <form
                  className="flex flex-col gap-4"
                  onSubmit={(e) => {
                    e.preventDefault()
                    // Enter never chooses between asking and approving.
                    if (isDirectorActor || !editRolesChanged) handleSaveEdit()
                  }}
                >
                  <Field
                    label={t('settings:staff.fullNameLabel')}
                    inputRef={editNameInputRef}
                    maxLength={160}
                    value={editFullName}
                    error={editErrors.fullName}
                    onChange={(val) => {
                      setEditFullName(val)
                      setEditErrors((prev) => ({
                        ...prev,
                        fullName: undefined,
                        server: undefined,
                      }))
                    }}
                  />

                  <FactRow
                    label={t('settings:staff.usernameLabel')}
                    value={editTarget.username}
                  />

                  <FieldGroup
                    label={t('settings:staff.rolesLabel')}
                    error={editErrors.roles}
                  >
                    <MultiChoice<RoleCode>
                      ariaLabel={t('settings:staff.rolesLabel')}
                      options={roleOptions}
                      values={editRoles}
                      onChange={(next) => {
                        setEditRoles(next)
                        setEditErrors((prev) => ({ ...prev, roles: undefined }))
                      }}
                    />
                  </FieldGroup>

                  {editRoles.length > 0 ? (
                    <div className="flex flex-col gap-1">
                      {editRoles.map((role) => (
                        <HelpText key={role}>
                          {t(`settings:staff.roleDescriptions.${role}`)}
                        </HelpText>
                      ))}
                      {editRoles.includes('storekeeper') &&
                      (editRoles.includes('pharmacist') ||
                        editRoles.includes('cashier')) ? (
                        <Notice
                          tone="info"
                          title={t('settings:staff.dualStockRoleNotice')}
                        />
                      ) : null}
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      type="button"
                      variant="other"
                      onClick={() =>
                        setDialog({
                          kind: 'edit',
                          staffId: editTarget.id,
                          subView: 'reset_confirm',
                        })
                      }
                    >
                      {t('settings:staff.resetPassword')}
                    </Button>
                    <Button
                      type="button"
                      variant="other"
                      onClick={() => {
                        if (
                          isRemovingLastAdmin(
                            editTarget.id,
                            editTarget.roles,
                            false,
                            staffList,
                          )
                        ) {
                          setDialog({
                            kind: 'edit',
                            staffId: editTarget.id,
                            subView: 'last_admin',
                          })
                          return
                        }
                        setDialog({
                          kind: 'edit',
                          staffId: editTarget.id,
                          subView: 'deactivate_confirm',
                        })
                      }}
                    >
                      {t('settings:staff.deactivate')}
                    </Button>
                  </div>

                  {!isDirectorActor ? (
                    <OfficeNote>
                      {t('settings:office.staffApprovalHelp')}
                    </OfficeNote>
                  ) : null}
                  {editErrors.server ? (
                    <Notice tone="bad" title={editErrors.server} />
                  ) : null}

                  <DialogFooter>
                    <Button
                      type="button"
                      variant="other"
                      onClick={() => setDialog({ kind: 'closed' })}
                    >
                      {t('common:actions.cancel')}
                    </Button>
                    {isDirectorActor || !editRolesChanged ? (
                      <Button type="submit" variant="main" loading={submitting}>
                        {t('common:actions.save')}
                      </Button>
                    ) : (
                      <ChangeButtons
                        isDirector={false}
                        label={t('common:actions.save')}
                        submitting={submitting}
                        onChoose={handleSaveEdit}
                      />
                    )}
                  </DialogFooter>
                </form>
              </>
            )
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function isSimpleRole(role: string): role is SimpleRole {
  return SIMPLE_ROLES.includes(role)
}

/** One button for the Director. The others choose: ask first, or approve while the Director is away. */
function ChangeButtons({
  isDirector,
  label,
  danger = false,
  submitting,
  onChoose,
}: {
  isDirector: boolean
  label: string
  danger?: boolean
  submitting: boolean
  onChoose: (mode: ChangeMode) => void
}) {
  const { t } = useTranslation(['settings'])
  if (isDirector) {
    return (
      <Button
        type="button"
        variant={danger ? 'danger' : 'main'}
        loading={submitting}
        onClick={() => onChoose('direct')}
      >
        {label}
      </Button>
    )
  }
  return (
    <>
      <Button
        type="button"
        variant="other"
        disabled={submitting}
        onClick={() => onChoose('away')}
      >
        {t('settings:staffRequests.approveAway')}
      </Button>
      <Button
        type="button"
        variant="main"
        loading={submitting}
        onClick={() => onChoose('ask')}
      >
        {t('settings:staffRequests.askDirector')}
      </Button>
    </>
  )
}
