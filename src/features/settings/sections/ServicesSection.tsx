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
import { Button } from '@/components/ui/button'
import { normalizeHospitalCode } from '@/config/hospital'
import { useHospitalServices } from '@/db/catalog'
import { getHospitalDb } from '@/db/database'
import { clearPersonDraft, readPersonDraft, savePersonDraft } from '@/db/drafts'
import { useHospitalRecord } from '@/db/hospital'
import type { ServiceRecord } from '@/db/types'
import { saveServiceOp } from '@/features/settings/catalogHelpers'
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
  isDirty: boolean
  isPending: boolean
  hasNullSavedPrice: boolean
}

const DRAFT_SCREEN = 'settings.services'
const NEW_ROW_ID = '__new_service__'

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
  const { t } = useTranslation(['settings', 'common'])
  const outletCtx = useOutletContext<{ activeStaffId?: string } | undefined>()
  const clinic = useHospitalRecord(normalizedCode)
  const snapshot = useHospitalServices(normalizedCode)
  const syncSnap = useSyncSnapshot(normalizedCode)

  const [fallbackStaffId, setFallbackStaffId] = useState('')
  const staffId = outletCtx?.activeStaffId || fallbackStaffId
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<ServiceFilter>('all')
  const [drafts, setDrafts] = useState<Record<string, ServiceRowDraft>>({})
  const [draftLoadedForStaff, setDraftLoadedForStaff] = useState('')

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
        setDrafts(savedMap)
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
    clinic,
    staffId,
    normalizedCode,
    t,
    persistDraftsMap,
  })
  useEffect(() => {
    latestRef.current = {
      drafts,
      servicesById,
      clinic,
      staffId,
      normalizedCode,
      t,
      persistDraftsMap,
    }
  })

  const updateRowDraft = useCallback(
    (rowId: string, patch: Partial<ServiceRowDraft>) => {
      setDrafts((prev) => {
        const curSaved = latestRef.current.servicesById.get(rowId)
        const base: ServiceRowDraft = prev[rowId] ?? {
          id: rowId,
          name: curSaved?.name ?? '',
          category: toCategory(curSaved?.category ?? 'other'),
          priceRaw:
            curSaved && curSaved.price !== null ? String(curSaved.price) : '',
          isNew: !curSaved,
        }
        const nextRow: ServiceRowDraft = {
          ...base,
          ...patch,
        }
        const nextMap = { ...prev, [rowId]: nextRow }
        latestRef.current.persistDraftsMap(nextMap)
        return nextMap
      })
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
    (rowId: string) => {
      const {
        drafts: curDrafts,
        servicesById: curById,
        clinic: curClinic,
        staffId: curStaffId,
        normalizedCode: curCode,
        t: translate,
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
          nameError: translate('settings:services.nameRequiredError'),
        })
        return
      }

      let parsedPrice: number | null = null
      if (rawPrice !== '') {
        if (!/^\d+$/.test(rawPrice)) {
          updateRowDraft(rowId, {
            priceError: translate('settings:services.invalidPriceError'),
          })
          return
        }
        parsedPrice = Number(rawPrice)
      }

      if (
        saved &&
        saved.name === name &&
        toCategory(saved.category) === category &&
        saved.price === parsedPrice
      ) {
        if (draft) {
          setDrafts((prev) => {
            const next = { ...prev }
            delete next[rowId]
            persistFn(next)
            return next
          })
        }
        return
      }

      const targetId = saved ? saved.id : crypto.randomUUID()
      void saveServiceOp({
        hospitalCode: curCode,
        clinicId: curClinic.id,
        staffId: curStaffId,
        payload: {
          id: targetId,
          name,
          category,
          price: parsedPrice,
          active: saved ? saved.active : true,
        },
      }).then(() => {
        setDrafts((prev) => {
          const next = { ...prev }
          delete next[rowId]
          persistFn(next)
          return next
        })
      })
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
  const getNameError = useCallback((r: ServiceEntryRow) => r.nameError, [])
  const getCatValue = useCallback((r: ServiceEntryRow) => r.category, [])
  const getPriceValue = useCallback((r: ServiceEntryRow) => r.priceRaw, [])
  const getPriceError = useCallback((r: ServiceEntryRow) => r.priceError, [])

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
      if (row.isNew) return null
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
        return {
          id: s.id,
          name: d?.name ?? s.name,
          category: d?.category ?? toCategory(s.category),
          priceRaw: d?.priceRaw ?? (s.price !== null ? String(s.price) : ''),
          nameError: d?.nameError,
          priceError: d?.priceError,
          active: s.active,
          isNew: false,
          isDirty: Boolean(d),
          isPending: pending,
          hasNullSavedPrice: s.price === null,
        }
      })

    if (filter === 'all' && !query) {
      const blank = drafts[NEW_ROW_ID]
      mapped.push({
        id: NEW_ROW_ID,
        name: blank?.name ?? '',
        category: blank?.category ?? 'other',
        priceRaw: blank?.priceRaw ?? '',
        nameError: blank?.nameError,
        priceError: blank?.priceError,
        active: true,
        isNew: true,
        isDirty: Boolean(blank),
        isPending: false,
        hasNullSavedPrice: false,
      })
    }

    return mapped
  }, [search, filter, stoppedServices, activeServices, drafts, pendingIds])

  if (!clinic || !snapshot) {
    return <LoadingRows rows={6} />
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
    <div className="flex min-h-0 flex-1 flex-col gap-3">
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
            columns={columns}
            rows={rows}
            getRowState={getRowState}
            statusHeader={t('settings:services.colStatus')}
            renderRowAction={renderRowAction}
            showMoreLabel={t('common:actions.showMore')}
          />
        )}
      </div>
    </div>
  )
}
