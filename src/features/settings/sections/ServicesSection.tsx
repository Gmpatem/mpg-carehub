import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useOutletContext, useParams } from 'react-router'
import { Choice, type ChoiceOption } from '@/components/shared/Choice'
import { EmptyState } from '@/components/shared/EmptyState'
import {
  EntryTable,
  type EntryTableColumn,
  type EntryTableRowState,
} from '@/components/shared/EntryTable'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Field } from '@/components/shared/Field'
import { BodyText, HelpText } from '@/components/shared/Text'
import { Popup } from '@/components/shared/Popup'
import { FieldGroup } from '@/components/shared/FieldGroup'
import { InlineSelect } from '@/components/shared/InlineControls'
import { OfficeSection } from '@/components/shared/OfficeSection'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { PriceListsPanel } from '@/features/settings/components/PriceListsPanel'
import { useSettingsSectionContext } from '@/features/settings/settingsContext'
import { Button } from '@/components/ui/button'
import { normalizeHospitalCode } from '@/config/hospital'
import { useHospitalServices } from '@/db/catalog'
import { getHospitalDb } from '@/db/database'
import { clearPersonDraft, readPersonDraft, savePersonDraft } from '@/db/drafts'
import { useHospitalRecord } from '@/db/hospital'
import { useWaitingPrices } from '@/db/officeDecisions'
import type { ServiceRecord } from '@/db/types'
import { saveServiceOp } from '@/features/settings/catalogHelpers'
import { formatInteger } from '@/lib/format'
import { normalizeSearchText } from '@/rules/drugs'
import { useSyncSnapshot } from '@/sync/receiver'

type ServiceFilter = 'all' | 'price_needed' | 'stopped'
type ServiceCategory = 'consultation' | 'lab' | 'procedure' | 'room' | 'other'

interface ServiceRowDraft {
  id: string
  name: string
  category: ServiceCategory
  priceRaw: string
  nameError?: string
  priceError?: string
  isNew?: boolean
}

interface ServiceEntryRow {
  id: string
  name: string
  category: ServiceCategory
  priceRaw: string
  nameError?: string
  priceError?: string
  active: boolean
  isNew: boolean
  isPersisted: boolean
  isDirty: boolean
  isPending: boolean
  isRejected: boolean
  hasNullSavedPrice: boolean
  isWaitingSecondYes: boolean
}

const MAX_PRICE = 99_999_999

const DRAFT_SCREEN = 'settings.services'

function toCategory(val: string): ServiceCategory {
  if (
    val === 'consultation' ||
    val === 'lab' ||
    val === 'procedure' ||
    val === 'room'
  ) {
    return val
  }
  return 'other'
}

export default function ServicesSection() {
  const { code = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['settings', 'common'])
  const outletCtx = useOutletContext<
    { activeStaffId?: string; activeStaffRoles?: readonly string[] } | undefined
  >()
  const clinic = useHospitalRecord(normalizedCode)
  const snapshot = useHospitalServices(normalizedCode)
  const syncSnap = useSyncSnapshot(normalizedCode)
  const waitingPrices = useWaitingPrices(normalizedCode, clinic?.id ?? '')

  const { setHeaderAction } = useSettingsSectionContext()
  const [addOpen, setAddOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [newCategory, setNewCategory] = useState<ServiceCategory>('procedure')
  const [newPrice, setNewPrice] = useState('')
  const [addError, setAddError] = useState('')
  const { submitting: adding, runLocked: runAddLocked } = useSubmitLock()
  useEffect(() => {
    setHeaderAction(
      <Button
        variant="main"
        onClick={() => {
          setNewName('')
          setNewCategory('procedure')
          setNewPrice('')
          setAddError('')
          setAddOpen(true)
        }}
      >
        {t('settings:accountant.addService')}
      </Button>,
    )
    return () => setHeaderAction(null)
  }, [setHeaderAction, t])
  const [fallbackStaffId, setFallbackStaffId] = useState('')
  const staffId = outletCtx?.activeStaffId || fallbackStaffId
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<ServiceFilter>('all')
  const [drafts, setDrafts] = useState<Record<string, ServiceRowDraft>>({})
  const [blankRowId, setBlankRowId] = useState<string>(() =>
    crypto.randomUUID(),
  )
  const [draftLoadedForStaff, setDraftLoadedForStaff] = useState('')
  const lastCommittedSigRef = useRef<Map<string, string>>(new Map())
  const rowVersionRef = useRef<Map<string, number>>(new Map())
  const pendingClearRef = useRef<Map<string, number>>(new Map())

  useEffect(() => {
    if (outletCtx?.activeStaffId || !normalizedCode) return
    let cancelled = false
    void getHospitalDb(normalizedCode)
      .local_staff_auth.toCollection()
      .first()
      .then((staff) => {
        if (!cancelled && staff) {
          setFallbackStaffId(staff.staff_id)
        }
      })
    return () => {
      cancelled = true
    }
  }, [outletCtx?.activeStaffId, normalizedCode])

  useEffect(() => {
    if (!staffId || draftLoadedForStaff === staffId || !normalizedCode) return
    let cancelled = false
    void readPersonDraft(normalizedCode, staffId, DRAFT_SCREEN).then((d) => {
      if (cancelled) return
      setDraftLoadedForStaff(staffId)
      const savedMap = d?.data?.rows as
        Record<string, ServiceRowDraft> | undefined
      if (savedMap && typeof savedMap === 'object') {
        const currentDrafts = latestRef.current.drafts
        const merged: Record<string, ServiceRowDraft> = { ...currentDrafts }
        let restoredBlankId: string | null = null
        let added = false
        for (const [k, row] of Object.entries(savedMap)) {
          if (k === '__new_service__') {
            if (Object.keys(currentDrafts).length > 0) continue
            const freshId = crypto.randomUUID()
            merged[freshId] = { ...row, id: freshId, isNew: true }
            restoredBlankId = freshId
            added = true
          } else if (
            !(k in merged) &&
            (rowVersionRef.current.get(k) ?? 0) === 0
          ) {
            merged[k] = row
            if (row.isNew) restoredBlankId = row.id
            added = true
          }
        }
        if (added) {
          latestRef.current.drafts = merged
          setDrafts(merged)
          if (restoredBlankId) setBlankRowId(restoredBlankId)
        }
      }
    })
    return () => {
      cancelled = true
    }
  }, [staffId, draftLoadedForStaff, normalizedCode])

  const persistDraftsMap = useCallback(
    (nextMap: Record<string, ServiceRowDraft>) => {
      if (!staffId || !normalizedCode) return
      const entries = Object.values(nextMap).filter(
        (r) =>
          !r.isNew ||
          r.name.trim() !== '' ||
          r.priceRaw.trim() !== '' ||
          r.category !== 'other',
      )
      if (entries.length === 0) {
        void clearPersonDraft(normalizedCode, staffId, DRAFT_SCREEN)
      } else {
        const cleanObj: Record<string, ServiceRowDraft> = {}
        for (const e of entries) cleanObj[e.id] = e
        void savePersonDraft(normalizedCode, staffId, DRAFT_SCREEN, {
          rows: cleanObj,
        })
      }
    },
    [staffId, normalizedCode],
  )

  const servicesList = useMemo(() => snapshot?.services ?? [], [snapshot])
  const pendingIds = useMemo(
    () => snapshot?.pendingIds ?? new Set<string>(),
    [snapshot],
  )
  const rejectedIds = useMemo(
    () => snapshot?.rejectedIds ?? new Set<string>(),
    [snapshot],
  )

  const servicesById = useMemo(() => {
    const map = new Map<string, ServiceRecord>()
    for (const s of servicesList) {
      map.set(s.id, s)
    }
    return map
  }, [servicesList])

  const latestRef = useRef({
    drafts,
    servicesById,
    waitingPrices,
    clinic,
    staffId,
    normalizedCode,
    blankRowId,
    t,
    persistDraftsMap,
  })
  useEffect(() => {
    latestRef.current = {
      drafts: latestRef.current.drafts,
      servicesById,
      waitingPrices,
      clinic,
      staffId,
      normalizedCode,
      blankRowId,
      t,
      persistDraftsMap,
    }
  })

  useEffect(() => {
    if (pendingClearRef.current.size === 0) return
    const curDrafts = latestRef.current.drafts
    let changed = false
    const next = { ...curDrafts }
    for (const [rowId, committedVersion] of pendingClearRef.current.entries()) {
      if (!servicesById.has(rowId)) continue
      pendingClearRef.current.delete(rowId)
      if ((rowVersionRef.current.get(rowId) ?? 0) !== committedVersion) {
        continue
      }
      if (rowId in next) {
        delete next[rowId]
        changed = true
      }
    }
    if (changed) {
      latestRef.current.drafts = next
      setDrafts(next)
    }
  }, [servicesById])

  const updateRowDraft = useCallback(
    (rowId: string, patch: Partial<ServiceRowDraft>) => {
      lastCommittedSigRef.current.delete(rowId)
      rowVersionRef.current.set(
        rowId,
        (rowVersionRef.current.get(rowId) ?? 0) + 1,
      )
      const prev = latestRef.current.drafts
      const curSaved = latestRef.current.servicesById.get(rowId)
      const base: ServiceRowDraft = prev[rowId] ?? {
        id: rowId,
        name: curSaved?.name ?? '',
        category: toCategory(curSaved?.category ?? 'other'),
        priceRaw: String(
          latestRef.current.waitingPrices.get(rowId) ?? curSaved?.price ?? '',
        ),
        isNew: !curSaved,
      }
      const nextRow: ServiceRowDraft = {
        ...base,
        ...patch,
      }
      const nextMap = { ...prev, [rowId]: nextRow }
      latestRef.current.drafts = nextMap
      latestRef.current.persistDraftsMap(nextMap)
      setDrafts(nextMap)
    },
    [],
  )

  const onNameChange = useCallback(
    (rowId: string, nextValue: string) => {
      updateRowDraft(rowId, { name: nextValue, nameError: undefined })
    },
    [updateRowDraft],
  )

  const onCategoryChange = useCallback(
    (rowId: string, nextValue: string) => {
      updateRowDraft(rowId, { category: toCategory(nextValue) })
    },
    [updateRowDraft],
  )

  const onPriceChange = useCallback(
    (rowId: string, nextValue: string) => {
      updateRowDraft(rowId, { priceRaw: nextValue, priceError: undefined })
    },
    [updateRowDraft],
  )

  const commitRow = useCallback(
    (rowId: string): void | string | 'error' => {
      const {
        drafts: curDrafts,
        servicesById: curById,
        clinic: curClinic,
        staffId: curStaffId,
        normalizedCode: curCode,
        blankRowId: curBlankId,
        persistDraftsMap: persistFn,
      } = latestRef.current

      if (!curClinic) return
      const saved = curById.get(rowId)
      const draft = curDrafts[rowId]
      if (!draft && !saved) return

      const name = (draft?.name ?? saved?.name ?? '').trim()
      const category = draft?.category ?? toCategory(saved?.category ?? 'other')
      const rawPrice = (
        draft?.priceRaw ??
        (saved && saved.price !== null ? String(saved.price) : '')
      )
        .replace(/\s+/g, '')
        .replace(/,/g, '')
        .trim()

      const isBlankBottomRow = !saved && name === '' && rawPrice === ''
      if (isBlankBottomRow) return

      if (!name) {
        updateRowDraft(rowId, {
          nameError: 'settings:services.nameRequiredError',
        })
        return 'error'
      }

      let parsedPrice: number | null = null
      if (rawPrice !== '') {
        if (!/^\d+$/.test(rawPrice)) {
          updateRowDraft(rowId, {
            priceError: 'settings:services.invalidPriceError',
          })
          return 'error'
        }
        parsedPrice = Number(rawPrice)
        if (!Number.isSafeInteger(parsedPrice) || parsedPrice > MAX_PRICE) {
          updateRowDraft(rowId, {
            priceError: 'settings:services.priceTooLargeError',
          })
          return 'error'
        }
      }

      // The price that already waits for a second yes is not asked for again.
      if (
        saved &&
        parsedPrice !== null &&
        parsedPrice === latestRef.current.waitingPrices.get(rowId)
      ) {
        parsedPrice = saved.price
      }

      if (
        saved &&
        saved.name === name &&
        toCategory(saved.category) === category &&
        saved.price === parsedPrice
      ) {
        if (draft) {
          const next = { ...latestRef.current.drafts }
          delete next[rowId]
          latestRef.current.drafts = next
          persistFn(next)
          setDrafts(next)
        }
        return
      }

      const sig = `${name}|${category}|${parsedPrice ?? 'null'}`
      if (lastCommittedSigRef.current.get(rowId) === sig) {
        return rowId === curBlankId ? curBlankId : undefined
      }
      lastCommittedSigRef.current.set(rowId, sig)

      let nextBlankId: string | undefined
      if (rowId === curBlankId) {
        nextBlankId = crypto.randomUUID()
        setBlankRowId(nextBlankId)
      }

      const targetId = saved ? saved.id : rowId
      const committedVersion = rowVersionRef.current.get(rowId) ?? 0
      void saveServiceOp({
        hospitalCode: curCode,
        clinicId: curClinic.id,
        staffId: curStaffId,
        clearDraftRow: curStaffId ? { screen: DRAFT_SCREEN, rowId } : undefined,
        payload: {
          id: targetId,
          name,
          category,
          price: parsedPrice,
          active: saved ? saved.active : true,
        },
      })
        .then(() => {
          const curVer = rowVersionRef.current.get(rowId) ?? 0
          if (curVer !== committedVersion) {
            return
          }
          // Wait until liveQuery reflects newly created row before dropping its draft
          if (!latestRef.current.servicesById.has(rowId)) {
            pendingClearRef.current.set(rowId, committedVersion)
            return
          }
          const curDrafts = latestRef.current.drafts
          if (!(rowId in curDrafts)) return
          const next = { ...curDrafts }
          delete next[rowId]
          latestRef.current.drafts = next
          setDrafts(next)
        })
        .catch(() => {
          lastCommittedSigRef.current.delete(rowId)
        })

      return nextBlankId
    },
    [updateRowDraft],
  )

  const handleToggleActive = useCallback((rowId: string) => {
    const {
      servicesById: curById,
      clinic: curClinic,
      staffId: curStaffId,
      normalizedCode: curCode,
      t: translate,
    } = latestRef.current
    const saved = curById.get(rowId)
    if (!saved || !curClinic) return
    const nextActive = !saved.active
    void saveServiceOp({
      hospitalCode: curCode,
      clinicId: curClinic.id,
      staffId: curStaffId,
      payload: {
        id: saved.id,
        name: saved.name,
        category: toCategory(saved.category),
        price: saved.price,
        active: nextActive,
      },
    }).then(() => {
      if (!nextActive) {
        appFeedback.showToast({
          message: translate('settings:services.stoppedToast', {
            name: saved.name,
          }),
          undoLabel: translate('common:actions.undo'),
          onUndo: () => {
            void saveServiceOp({
              hospitalCode: curCode,
              clinicId: curClinic.id,
              staffId: curStaffId,
              payload: {
                id: saved.id,
                name: saved.name,
                category: toCategory(saved.category),
                price: saved.price,
                active: true,
              },
            })
          },
        })
      } else {
        appFeedback.showToast({
          message: translate('settings:services.reusedToast', {
            name: saved.name,
          }),
        })
      }
    })
  }, [])

  const categoryOptions = useMemo(
    () => [
      {
        value: 'consultation',
        label: t('settings:services.categories.consultation'),
      },
      { value: 'lab', label: t('settings:services.categories.lab') },
      {
        value: 'procedure',
        label: t('settings:services.categories.procedure'),
      },
      { value: 'room', label: t('settings:services.categories.room') },
      { value: 'other', label: t('settings:services.categories.other') },
    ],
    [t],
  )

  const getNameValue = useCallback((r: ServiceEntryRow) => r.name, [])
  const getNameError = useCallback(
    (r: ServiceEntryRow) =>
      r.nameError ? t(r.nameError, { defaultValue: r.nameError }) : undefined,
    [t],
  )
  const getCatValue = useCallback((r: ServiceEntryRow) => r.category, [])
  const getPriceValue = useCallback((r: ServiceEntryRow) => r.priceRaw, [])
  const formatPriceDisplay = useCallback(
    (raw: string) => {
      const clean = raw.replace(/\s+/g, '').replace(/,/g, '').trim()
      if (!/^\d+$/.test(clean) || clean.length > 8) return raw
      return formatInteger(Number(clean), i18n.language)
    },
    [i18n.language],
  )
  const getPriceError = useCallback(
    (r: ServiceEntryRow) =>
      r.priceError
        ? t(r.priceError, { defaultValue: r.priceError })
        : undefined,
    [t],
  )

  const columns: EntryTableColumn<ServiceEntryRow>[] = useMemo(
    () => [
      {
        key: 'name',
        header: t('settings:services.colName'),
        getValue: getNameValue,
        getError: getNameError,
        onChange: onNameChange,
        onCommitRow: commitRow,
      },
      {
        key: 'category',
        header: t('settings:services.colCategory'),
        kind: 'select',
        options: categoryOptions,
        getValue: getCatValue,
        onChange: onCategoryChange,
        onCommitRow: commitRow,
      },
      {
        key: 'price',
        header: t('settings:services.colPrice'),
        align: 'right',
        inputMode: 'numeric',
        getValue: getPriceValue,
        displayValue: formatPriceDisplay,
        getError: getPriceError,
        onChange: onPriceChange,
        onCommitRow: commitRow,
      },
    ],
    [
      t,
      getNameValue,
      getNameError,
      onNameChange,
      commitRow,
      categoryOptions,
      getCatValue,
      onCategoryChange,
      getPriceValue,
      formatPriceDisplay,
      getPriceError,
      onPriceChange,
    ],
  )

  const getRowState = useCallback(
    (row: ServiceEntryRow): EntryTableRowState => {
      if (row.isNew) return { status: 'new' }
      if (row.nameError || row.priceError || row.isDirty) {
        return { status: 'new' }
      }
      if (row.isRejected) {
        return {
          status: 'rejected',
          statusLabel: t('common:shell.needsAttentionTitle'),
        }
      }
      if (row.isWaitingSecondYes) {
        return {
          status: 'pending',
          statusLabel: t('settings:priceLists.waitingSecondYes'),
        }
      }
      if (row.hasNullSavedPrice) {
        return {
          status: 'warn',
          statusLabel: t('settings:services.statusPriceNeeded'),
        }
      }
      if (row.isPending && !syncSnap.online) {
        return {
          status: 'pending',
          statusLabel: t('settings:services.statusWaiting'),
        }
      }
      return {
        status: 'saved',
        statusLabel: t('settings:services.statusSaved'),
      }
    },
    [syncSnap.online, t],
  )

  const renderRowAction = useCallback(
    (row: ServiceEntryRow) => {
      if (row.isNew || !row.isPersisted) return null
      return (
        <Button
          type="button"
          variant="other"
          size="sm"
          onClick={() => handleToggleActive(row.id)}
        >
          {row.active
            ? t('settings:services.stopUsing')
            : t('settings:services.useAgain')}
        </Button>
      )
    },
    [handleToggleActive, t],
  )

  const activeServices = useMemo(
    () => servicesList.filter((s) => s.active),
    [servicesList],
  )
  const stoppedServices = useMemo(
    () => servicesList.filter((s) => !s.active),
    [servicesList],
  )
  const priceNeededCount = useMemo(
    () => activeServices.filter((s) => s.price === null).length,
    [activeServices],
  )

  const rows: ServiceEntryRow[] = useMemo(() => {
    const query = normalizeSearchText(search)
    const pool =
      filter === 'stopped'
        ? stoppedServices
        : filter === 'price_needed'
          ? activeServices.filter((s) => s.price === null)
          : activeServices

    const mapped = pool
      .filter((s) => {
        if (!query) return true
        const draftName = drafts[s.id]?.name ?? s.name
        return normalizeSearchText(draftName).includes(query)
      })
      .map((s): ServiceEntryRow => {
        const d = drafts[s.id]
        const pending = pendingIds.has(s.id)
        const waitingPrice = waitingPrices.get(s.id)
        return {
          id: s.id,
          name: d?.name ?? s.name,
          category: d?.category ?? toCategory(s.category),
          priceRaw: d?.priceRaw ?? String(waitingPrice ?? s.price ?? ''),
          nameError: d?.nameError,
          priceError: d?.priceError,
          active: s.active,
          isNew: false,
          isPersisted: true,
          isDirty: Boolean(d),
          isPending: pending,
          isRejected: rejectedIds.has(s.id),
          hasNullSavedPrice: s.price === null,
          isWaitingSecondYes: waitingPrice !== undefined,
        }
      })

    if (filter === 'all' && !query) {
      const savedIds = new Set(mapped.map((m) => m.id))
      for (const [dId, d] of Object.entries(drafts)) {
        if (!d.isNew || savedIds.has(dId) || dId === blankRowId) continue
        mapped.push({
          id: dId,
          name: d.name,
          category: d.category,
          priceRaw: d.priceRaw,
          nameError: d.nameError,
          priceError: d.priceError,
          active: true,
          isNew: false,
          isPersisted: false,
          isDirty: false,
          isPending: true,
          isRejected: rejectedIds.has(dId),
          hasNullSavedPrice: false,
          isWaitingSecondYes: false,
        })
      }

      const blank = drafts[blankRowId]
      mapped.push({
        id: blankRowId,
        name: blank?.name ?? '',
        category: blank?.category ?? 'other',
        priceRaw: blank?.priceRaw ?? '',
        nameError: blank?.nameError,
        priceError: blank?.priceError,
        active: true,
        isNew: true,
        isPersisted: false,
        isDirty: Boolean(blank),
        isPending: false,
        isRejected: false,
        hasNullSavedPrice: false,
        isWaitingSecondYes: false,
      })
    }

    return mapped
  }, [
    search,
    filter,
    stoppedServices,
    activeServices,
    drafts,
    pendingIds,
    rejectedIds,
    blankRowId,
    waitingPrices,
  ])

  if (!clinic || !snapshot) {
    return <LoadingRows rows={6} />
  }

  const addService = () => {
    if (!newName.trim()) {
      setAddError(t('settings:services.nameRequiredError'))
      return
    }
    const raw = newPrice.replace(/[\s,]/g, '')
    const price = raw === '' ? null : Number(raw)
    if (
      price !== null &&
      (!/^\d+$/.test(raw) || !Number.isSafeInteger(price) || price > MAX_PRICE)
    ) {
      setAddError(t('settings:services.invalidPriceError'))
      return
    }
    void runAddLocked(async () => {
      try {
        await saveServiceOp({
          hospitalCode: normalizedCode,
          clinicId: clinic.id,
          staffId,
          payload: {
            id: crypto.randomUUID(),
            name: newName.trim(),
            category: newCategory,
            price,
            active: true,
          },
        })
        setAddOpen(false)
      } catch {
        setAddError(t('settings:accountant.saveFailed'))
      }
    })
  }
  const filterOptions: ChoiceOption<ServiceFilter>[] = [
    {
      value: 'all',
      label: t('settings:services.filterAll', { count: activeServices.length }),
    },
    {
      value: 'price_needed',
      label: t('settings:services.filterPriceNeeded', {
        count: priceNeededCount,
      }),
    },
    {
      value: 'stopped',
      label: t('settings:services.filterStopped', {
        count: stoppedServices.length,
      }),
    },
  ]

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
      {!clinic.modules.includes('pharmacy') &&
      outletCtx?.activeStaffRoles?.includes('admin') ? (
        <PriceListsPanel
          hospitalCode={normalizedCode}
          clinicId={clinic.id}
          currency={clinic.currency}
          timeZone={clinic.time_zone}
          activeStaffId={staffId}
          activeRoles={outletCtx.activeStaffRoles}
          includeProducts={false}
        />
      ) : null}
      <OfficeSection card>
        <div className="flex shrink-0 flex-wrap items-end justify-between gap-3">
          <div className="min-w-0 flex-1">
            <Field
              label={t('settings:services.searchLabel')}
              placeholder={t('settings:services.searchPlaceholder')}
              value={search}
              onChange={setSearch}
            />
          </div>
          <Choice<ServiceFilter>
            ariaLabel={t('settings:services.colStatus')}
            options={filterOptions}
            value={filter}
            onChange={setFilter}
          />
        </div>

        <div className="flex shrink-0 flex-col gap-0.5">
          {priceNeededCount > 0 ? (
            <BodyText weight="bold">
              {t('settings:services.priceNeededSummary', {
                count: priceNeededCount,
              })}
            </BodyText>
          ) : null}
          <HelpText>
            {t('settings:services.tableHelp', { currency: clinic.currency })}
          </HelpText>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {filter === 'stopped' && rows.length === 0 ? (
            <EmptyState
              title={t('settings:services.emptyStoppedTitle')}
              body={t('settings:services.emptyStoppedBody')}
            />
          ) : (
            <EntryTable
              office
              columns={columns}
              rows={rows}
              getRowState={getRowState}
              statusHeader={t('settings:services.colStatus')}
              renderRowAction={renderRowAction}
              showMoreLabel={t('common:actions.showMore')}
              pinLastRow={filter === 'all' && !search.trim()}
            />
          )}
        </div>
        {addOpen ? (
          <Popup
            open
            size="edit"
            title={t('settings:accountant.addService')}
            closeLabel={t('common:actions.closeDialog')}
            onClose={() => setAddOpen(false)}
            footer={
              <>
                <Button variant="other" onClick={() => setAddOpen(false)}>
                  {t('common:actions.cancel')}
                </Button>
                <Button variant="main" loading={adding} onClick={addService}>
                  {t('settings:accountant.addService')}
                </Button>
              </>
            }
          >
            <div className="flex flex-col gap-4">
              <Field
                label={t('settings:services.colName')}
                autoFocus
                value={newName}
                onChange={(value) => {
                  setNewName(value)
                  setAddError('')
                }}
                maxLength={200}
                error={addError || undefined}
              />
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <FieldGroup label={t('settings:services.colCategory')}>
                  <InlineSelect
                    ariaLabel={t('settings:services.colCategory')}
                    value={newCategory}
                    onChange={(value) => setNewCategory(toCategory(value))}
                    options={categoryOptions}
                  />
                </FieldGroup>
                <Field
                  label={t('settings:services.colPrice')}
                  type="number-formatted"
                  locale={i18n.language}
                  value={newPrice}
                  onChange={(value) => {
                    setNewPrice(value)
                    setAddError('')
                  }}
                />
              </div>
            </div>
          </Popup>
        ) : null}
      </OfficeSection>
    </div>
  )
}
