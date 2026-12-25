import * as React from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useOutletContext, useParams } from 'react-router'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { Field } from '@/components/shared/Field'
import { ListPage } from '@/components/shared/ListPage'
import { Notice } from '@/components/shared/Notice'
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
import {
  readTrySavingMeta,
  useTrySavingData,
  type TrySavingRow,
} from '@/db/trySaving'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { enqueueAndApplyOp } from '@/sync/localApply'
import { getHospitalSyncEngine } from '@/sync/receiver'

const EMPTY_ROWS: readonly TrySavingRow[] = []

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
  const latestNameRef = useRef('')
  const draftTimerRef = useRef<number | null>(null)
  const postSaveTimerRef = useRef<(() => void) | null>(null)
  const postSaveTimeoutIdRef = useRef<number | null>(null)

  const [name, setName] = useState('')
  const [nameError, setNameError] = useState<string | undefined>()
  const [saveError, setSaveError] = useState<string | undefined>()
  const [highlightedId, setHighlightedId] = useState<string | null>(null)

  const [renameTargetId, setRenameTargetId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [renameError, setRenameError] = useState<string | undefined>()
  const { submitting: savingNew, runLocked: runNewLocked } = useSubmitLock()
  const { submitting: renaming, runLocked: runRenameLocked } = useSubmitLock()

  useEffect(() => {
    latestNameRef.current = name
  }, [name])

  useEffect(() => {
    if (!normalizedCode || !staffId) return
    let cancelled = false
    void readPersonDraft(normalizedCode, staffId, 'try').then((draft) => {
      if (cancelled || !draft) return
      const restoredName =
        typeof draft.data.name === 'string' ? draft.data.name : ''
      const restoredRenameId =
        typeof draft.data.renameTargetId === 'string'
          ? draft.data.renameTargetId
          : null
      if (restoredName) {
        latestNameRef.current = restoredName
        setName(restoredName)
      }
      if (restoredRenameId) {
        setRenameTargetId(restoredRenameId)
        setRenameValue(
          typeof draft.data.renameValue === 'string'
            ? draft.data.renameValue
            : '',
        )
        window.requestAnimationFrame(() => {
          renameInputRef.current?.focus()
        })
      } else if (restoredName) {
        window.requestAnimationFrame(() => {
          nameInputRef.current?.focus()
        })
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
    immediate = false,
  ) => {
    if (!normalizedCode || !staffId) return
    if (draftTimerRef.current !== null) {
      window.clearTimeout(draftTimerRef.current)
      draftTimerRef.current = null
    }
    const write = () => {
      void savePersonDraft(normalizedCode, staffId, 'try', {
        name: nextName,
        renameTargetId: nextRenameId,
        renameValue: nextRenameVal,
      })
    }
    if (immediate) {
      write()
      return
    }
    draftTimerRef.current = window.setTimeout(() => {
      draftTimerRef.current = null
      write()
    }, 150)
  }

  useEffect(() => {
    return () => {
      if (postSaveTimeoutIdRef.current !== null) {
        window.clearTimeout(postSaveTimeoutIdRef.current)
        postSaveTimeoutIdRef.current = null
      }
      if (postSaveTimerRef.current) {
        const flush = postSaveTimerRef.current
        postSaveTimerRef.current = null
        flush()
      }
      if (draftTimerRef.current !== null) {
        window.clearTimeout(draftTimerRef.current)
        draftTimerRef.current = null
        if (normalizedCode && staffId) {
          void savePersonDraft(normalizedCode, staffId, 'try', {
            name: latestNameRef.current,
            renameTargetId: null,
            renameValue: '',
          })
        }
      }
    }
  }, [normalizedCode, staffId])

  const triggerSync = () => {
    if (onTriggerSync) {
      onTriggerSync()
      return
    }
    void getHospitalSyncEngine(normalizedCode).triggerSyncNow()
  }

  const handleSaveNew = async (event: React.FormEvent) => {
    event.preventDefault()
    await runNewLocked(async () => {
      const trimmed = name.trim()
      if (!trimmed) {
        setNameError(t('patients:testPatientNameRequired'))
        nameInputRef.current?.focus()
        return
      }
      // Cancel any debounced typing write cleanly before starting the patient save tx
      if (draftTimerRef.current !== null) {
        window.clearTimeout(draftTimerRef.current)
        draftTimerRef.current = null
      }
      const resolvedMeta =
        data?.maker && data.clinicId
          ? data
          : await readTrySavingMeta(normalizedCode, staffId)
      if (!resolvedMeta.maker || !resolvedMeta.clinicId) {
        setSaveError(t('patients:saveFailed'))
        return
      }

      setNameError(undefined)
      setSaveError(undefined)
      let savedOp
      try {
        savedOp = await enqueueAndApplyOp(normalizedCode, {
          type: 'patient.create',
          clinicId: resolvedMeta.clinicId,
          deviceId: resolvedMeta.deviceId,
          maker: resolvedMeta.maker,
          payload: {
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
      } catch (err) {
        if (
          err instanceof Error &&
          err.message === 'no_reserved_patient_numbers'
        ) {
          setSaveError(t('patients:noReservedPatientNumbers'))
        } else {
          setSaveError(t('patients:saveFailed'))
        }
        return
      }

      const id = String(savedOp.payload.id ?? '')
      setName((prev) => {
        const nextVal = prev.trim() === trimmed ? '' : prev
        latestNameRef.current = nextVal
        return nextVal
      })
      setHighlightedId(id)
      nameInputRef.current?.focus()
      // Defer background draft write and network sync well past the 200ms paint frame
      // so IDB/sync work never competes with painting the new row on slow 4x-CPU hardware.
      if (postSaveTimeoutIdRef.current !== null) {
        window.clearTimeout(postSaveTimeoutIdRef.current)
      }
      const flushPostSave = () => {
        postSaveTimerRef.current = null
        postSaveTimeoutIdRef.current = null
        persistDraft(latestNameRef.current, renameTargetId, renameValue, true)
        triggerSync()
      }
      postSaveTimerRef.current = flushPostSave
      postSaveTimeoutIdRef.current = window.setTimeout(flushPostSave, 300)
    })
  }

  const handleSaveRename = async (event: React.FormEvent) => {
    event.preventDefault()
    await runRenameLocked(async () => {
      const trimmed = renameValue.trim()
      if (!trimmed) {
        setRenameError(t('patients:testPatientNameRequired'))
        renameInputRef.current?.focus()
        return
      }
      const resolvedMeta =
        data?.maker && data.clinicId
          ? data
          : await readTrySavingMeta(normalizedCode, staffId)
      if (!renameTargetId || !resolvedMeta.maker || !resolvedMeta.clinicId) {
        setRenameError(t('patients:saveFailed'))
        return
      }

      setRenameError(undefined)
      try {
        await enqueueAndApplyOp(normalizedCode, {
          type: 'patient.update',
          clinicId: resolvedMeta.clinicId,
          deviceId: resolvedMeta.deviceId,
          maker: resolvedMeta.maker,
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
      } catch {
        setRenameError(t('patients:saveFailed'))
      }
    })
  }

  const highlightedSet = useMemo(
    () => (highlightedId ? new Set([highlightedId]) : undefined),
    [highlightedId],
  )

  const emptyState = useMemo(
    () => (
      <EmptyState
        title={t('patients:tryEmptyTitle')}
        body={t('patients:tryEmptyBody')}
      />
    ),
    [t],
  )

  const columns: readonly DataTableColumn<TrySavingRow>[] = useMemo(
    () => [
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
              if (normalizedCode && staffId) {
                void savePersonDraft(normalizedCode, staffId, 'try', {
                  name: latestNameRef.current,
                  renameTargetId: row.id,
                  renameValue: row.fullName,
                })
              }
            }}
          >
            {t('patients:rename')}
          </Button>
        ),
      },
    ],
    [t, normalizedCode, staffId],
  )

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
                  if (saveError) setSaveError(undefined)
                  persistDraft(val, renameTargetId, renameValue)
                }}
              />
              <Button type="submit" variant="main" disabled={savingNew}>
                {t('patients:saveTestPatient')}
              </Button>
            </form>
            {saveError ? <Notice tone="bad" title={saveError} /> : null}
          </div>
        }
      >
        <DataTable
          columns={columns}
          rows={data?.rows ?? EMPTY_ROWS}
          highlightedIds={highlightedSet}
          empty={emptyState}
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
