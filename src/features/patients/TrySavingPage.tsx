import * as React from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useOutletContext, useParams } from 'react-router'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { Field } from '@/components/shared/Field'
import { ListPage } from '@/components/shared/ListPage'
import { Status } from '@/components/shared/Status'
import { HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { normalizeHospitalCode } from '@/config/hospital'
import { readPersonDraft, savePersonDraft } from '@/db/drafts'
import { useTrySavingData, type TrySavingRow } from '@/db/trySaving'
import { enqueueAndApplyOp } from '@/sync/localApply'
import { getHospitalSyncEngine } from '@/sync/receiver'

export interface TrySavingPageProps {
  staffIdOverride?: string
  onTriggerSync?: () => void
}

export function TrySavingPage({
  staffIdOverride,
  onTriggerSync,
}: TrySavingPageProps = {}) {
  const { code = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const outletCtx = useOutletContext<{ activeStaffId?: string } | undefined>()
  const staffId = staffIdOverride ?? outletCtx?.activeStaffId ?? ''

  const { t } = useTranslation(['patients', 'common'])
  const data = useTrySavingData(normalizedCode, staffId)

  const nameInputRef = useRef<HTMLInputElement>(null)
  const renameInputRef = useRef<HTMLInputElement>(null)

  const [name, setName] = useState('')
  const [nameError, setNameError] = useState<string | undefined>()
  const [saving, setSaving] = useState(false)
  const [highlightedId, setHighlightedId] = useState<string | null>(null)

  const [renameTargetId, setRenameTargetId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [renameError, setRenameError] = useState<string | undefined>()
  const [renaming, setRenaming] = useState(false)

  useEffect(() => {
    if (!normalizedCode || !staffId) return
    let cancelled = false
    void readPersonDraft(normalizedCode, staffId, 'try').then((draft) => {
      if (cancelled || !draft) return
      if (typeof draft.data.name === 'string') {
        setName(draft.data.name)
      }
      if (typeof draft.data.renameTargetId === 'string') {
        setRenameTargetId(draft.data.renameTargetId)
        setRenameValue(
          typeof draft.data.renameValue === 'string'
            ? draft.data.renameValue
            : '',
        )
      }
    })
    return () => {
      cancelled = true
    }
  }, [normalizedCode, staffId])

  const persistDraft = (
    nextName: string,
    nextRenameId: string | null,
    nextRenameVal: string,
  ) => {
    if (!normalizedCode || !staffId) return
    void savePersonDraft(normalizedCode, staffId, 'try', {
      name: nextName,
      renameTargetId: nextRenameId,
      renameValue: nextRenameVal,
    })
  }

  const triggerSync = () => {
    if (onTriggerSync) {
      onTriggerSync()
      return
    }
    void getHospitalSyncEngine(normalizedCode).triggerSyncNow()
  }

  const handleSaveNew = async (event: React.FormEvent) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) {
      setNameError(t('patients:testPatientNameRequired'))
      nameInputRef.current?.focus()
      return
    }
    if (!data?.maker || !data.clinicId) return

    setSaving(true)
    setNameError(undefined)
    const id = crypto.randomUUID()
    try {
      await enqueueAndApplyOp(normalizedCode, {
        type: 'patient.create',
        clinicId: data.clinicId,
        deviceId: data.deviceId,
        maker: data.maker,
        payload: {
          id,
          full_name: trimmed,
          phone: null,
          sex: 'unknown',
          birth_date: null,
          birth_date_is_estimated: false,
          is_unknown_patient: false,
          address: null,
          next_of_kin: null,
        },
      })
      setName('')
      setHighlightedId(id)
      persistDraft('', renameTargetId, renameValue)
      triggerSync()
      nameInputRef.current?.focus()
    } finally {
      setSaving(false)
    }
  }

  const handleSaveRename = async (event: React.FormEvent) => {
    event.preventDefault()
    const trimmed = renameValue.trim()
    if (!trimmed) {
      setRenameError(t('patients:testPatientNameRequired'))
      renameInputRef.current?.focus()
      return
    }
    if (!renameTargetId || !data?.maker || !data.clinicId) return

    setRenaming(true)
    setRenameError(undefined)
    try {
      await enqueueAndApplyOp(normalizedCode, {
        type: 'patient.update',
        clinicId: data.clinicId,
        deviceId: data.deviceId,
        maker: data.maker,
        payload: {
          id: renameTargetId,
          full_name: trimmed,
        },
      })
      setHighlightedId(renameTargetId)
      setRenameTargetId(null)
      setRenameValue('')
      persistDraft(name, null, '')
      triggerSync()
    } finally {
      setRenaming(false)
    }
  }

  const highlightedSet = useMemo(
    () => (highlightedId ? new Set([highlightedId]) : undefined),
    [highlightedId],
  )

  const columns: readonly DataTableColumn<TrySavingRow>[] = [
    {
      key: 'number',
      header: t('patients:columnNumber'),
      render: (row) => row.patientNumber,
    },
    {
      key: 'patient',
      header: t('patients:columnPatient'),
      render: (row) => row.fullName,
    },
    {
      key: 'savedBy',
      header: t('patients:columnSavedBy'),
      render: (row) => row.savedByName,
    },
    {
      key: 'status',
      header: t('patients:columnStatus'),
      render: (row) => (
        <Status
          tone={
            row.syncStatus === 'saved'
              ? 'ok'
              : row.syncStatus === 'waiting'
                ? 'warn'
                : 'bad'
          }
          label={
            row.syncStatus === 'saved'
              ? t('patients:statusSaved')
              : row.syncStatus === 'waiting'
                ? t('patients:statusWaiting')
                : t('patients:statusNotSaved')
          }
        />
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
          onClick={() => {
            setRenameTargetId(row.id)
            setRenameValue(row.fullName)
            setRenameError(undefined)
            persistDraft(name, row.id, row.fullName)
          }}
        >
          {t('patients:rename')}
        </Button>
      ),
    },
  ]

  return (
    <>
      <ListPage
        title={t('patients:trySavingTitle')}
        controls={
          <div className="flex flex-col gap-3">
            <HelpText>{t('patients:trySavingHelp')}</HelpText>
            <form
              onSubmit={(e) => {
                void handleSaveNew(e)
              }}
              className="flex flex-wrap items-end gap-3"
            >
              <Field
                inputRef={nameInputRef}
                label={t('patients:testPatientNameLabel')}
                value={name}
                error={nameError}
                onChange={(val) => {
                  setName(val)
                  if (nameError) setNameError(undefined)
                  persistDraft(val, renameTargetId, renameValue)
                }}
              />
              <Button type="submit" variant="main" loading={saving}>
                {t('patients:saveTestPatient')}
              </Button>
            </form>
          </div>
        }
      >
        <DataTable
          columns={columns}
          rows={data?.rows ?? []}
          highlightedIds={highlightedSet}
          empty={
            <EmptyState
              title={t('patients:tryEmptyTitle')}
              body={t('patients:tryEmptyBody')}
            />
          }
        />
      </ListPage>

      <Dialog
        open={Boolean(renameTargetId)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setRenameTargetId(null)
            setRenameValue('')
            setRenameError(undefined)
            persistDraft(name, null, '')
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('patients:renameDialogTitle')}</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              void handleSaveRename(e)
            }}
            className="flex flex-col gap-4"
          >
            <Field
              inputRef={renameInputRef}
              label={t('patients:newPatientNameLabel')}
              value={renameValue}
              error={renameError}
              autoFocus
              onChange={(val) => {
                setRenameValue(val)
                if (renameError) setRenameError(undefined)
                persistDraft(name, renameTargetId, val)
              }}
            />
            <DialogFooter>
              <Button
                type="button"
                variant="other"
                disabled={renaming}
                onClick={() => {
                  setRenameTargetId(null)
                  setRenameValue('')
                  setRenameError(undefined)
                  persistDraft(name, null, '')
                }}
              >
                {t('common:actions.cancel')}
              </Button>
              <Button type="submit" variant="main" loading={renaming}>
                {t('common:actions.save')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
