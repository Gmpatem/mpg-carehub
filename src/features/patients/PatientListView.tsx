import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext, useParams } from 'react-router'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { Field } from '@/components/shared/Field'
import { ListPage } from '@/components/shared/ListPage'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Money } from '@/components/shared/Money'
import { Status } from '@/components/shared/Status'
import { Button } from '@/components/ui/button'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { useHospitalRecord } from '@/db/hospital'
import { useAppHeader } from '@/lib/appHeaderContext'
import {
  PATIENTS_PAGE_SIZE,
  usePatientsPageList,
  type PatientListRow,
} from '@/db/patients'
import { formatDate, formatInteger } from '@/lib/format'
import { ageFromBirthDate } from '@/rules/patients'
import { roleAllowsAction } from '@/rules/permissions'

export function PatientListView() {
  const { code = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['patients', 'common'])
  const navigate = useNavigate()
  const { hasAppHeader, setHeader } = useAppHeader()
  const outletCtx = useOutletContext<
    { activeStaffRoles?: readonly string[] } | undefined
  >()

  const clinic = useHospitalRecord(normalizedCode)
  const currency = clinic?.currency ?? 'XAF'
  const timeZone = clinic?.time_zone ?? null
  const canCreate = outletCtx?.activeStaffRoles
    ? roleAllowsAction(outletCtx.activeStaffRoles, 'patient.update')
    : true

  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(PATIENTS_PAGE_SIZE)
  const snapshot = usePatientsPageList(normalizedCode, query, limit)
  const bodyRef = useRef<HTMLDivElement>(null)
  const tableWrapRef = useRef<HTMLDivElement>(null)
  const [isScrolled, setIsScrolled] = useState(false)
  const [isTableFocused, setIsTableFocused] = useState(false)
  const [pinnedAnchorId, setPinnedAnchorId] = useState<string | null>(null)
  const [highlightedIds, setHighlightedIds] = useState<Set<string> | undefined>(
    undefined,
  )

  const openNewPatient = useCallback(
    (initialName?: string) => {
      void navigate(hospitalPath(normalizedCode, 'patients/new'), {
        state: initialName ? { initialName } : undefined,
      })
    },
    [navigate, normalizedCode],
  )

  const handleRowOpen = useCallback(
    (row: PatientListRow) => {
      void navigate(hospitalPath(normalizedCode, `patients/${row.id}`))
    },
    [navigate, normalizedCode],
  )

  useEffect(() => {
    if (!canCreate) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'F2' &&
        !e.repeat &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        e.preventDefault()
        openNewPatient()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [canCreate, openNewPatient])

  const formatAge = useCallback(
    (birthDate: string | null) => {
      const age = ageFromBirthDate(birthDate, new Date(), timeZone)
      if (!age) return ''
      return age.unit === 'months'
        ? t('patients:ageMonths', { count: age.value })
        : t('patients:ageYears', { count: age.value })
    },
    [t, timeZone],
  )

  const columns: DataTableColumn<PatientListRow>[] = useMemo(() => {
    const unknownLabel = t('patients:unknownPatient')
    const waitingLabel = t('patients:statusWaiting')
    const notSavedLabel = t('patients:statusNotSaved')
    const femaleLabel = t('patients:sexFemale')
    const maleLabel = t('patients:sexMale')

    return [
      {
        key: 'name',
        header: t('patients:colPatient'),
        render: (row) => (
          <div className="flex flex-wrap items-center gap-2">
            <span>
              {row.patient.is_unknown_patient
                ? unknownLabel
                : row.patient.full_name}
            </span>
            {row.isPending ? (
              <Status tone="warn" label={waitingLabel} />
            ) : row.isRejected ? (
              <Status tone="bad" label={notSavedLabel} />
            ) : null}
          </div>
        ),
      },
      {
        key: 'number',
        header: t('patients:colNumber'),
        render: (row) => row.patient.patient_number,
      },
      {
        key: 'sex',
        header: t('patients:colSex'),
        render: (row) => {
          if (row.patient.is_unknown_patient || row.patient.sex === 'unknown') {
            return ''
          }
          return row.patient.sex === 'female' ? femaleLabel : maleLabel
        },
      },
      {
        key: 'age',
        header: t('patients:colAge'),
        render: (row) => formatAge(row.patient.birth_date),
      },
      {
        key: 'phone',
        header: t('patients:colPhone'),
        render: (row) => row.patient.phone ?? '',
      },
      {
        key: 'lastVisit',
        header: t('patients:colLastVisit'),
        render: (row) =>
          row.lastVisitAt
            ? formatDate(row.lastVisitAt, i18n.language, timeZone)
            : '',
      },
      {
        key: 'balance',
        header: t('patients:colBalance'),
        align: 'right',
        render: (row) =>
          row.balance === null ? null : (
            <Money
              amount={row.balance}
              currency={currency}
              locale={i18n.language}
            />
          ),
      },
    ]
  }, [t, formatAge, i18n.language, timeZone, currency])

  const cleanQuery = query.trim()

  const anchorIndex = useMemo(() => {
    if (cleanQuery || !pinnedAnchorId || !snapshot) return -1
    return snapshot.rows.findIndex((r) => r.id === pinnedAnchorId)
  }, [cleanQuery, pinnedAnchorId, snapshot])

  const heldNewCount = anchorIndex > 0 ? anchorIndex : 0
  const displayedRows = useMemo(() => {
    if (!snapshot) return []
    return heldNewCount > 0 ? snapshot.rows.slice(heldNewCount) : snapshot.rows
  }, [snapshot, heldNewCount])

  useEffect(() => {
    if (!highlightedIds || highlightedIds.size === 0) return
    const timer = window.setTimeout(() => setHighlightedIds(undefined), 2000)
    return () => window.clearTimeout(timer)
  }, [highlightedIds])

  const handleRevealNewPatients = () => {
    if (snapshot && heldNewCount > 0) {
      setHighlightedIds(
        new Set(snapshot.rows.slice(0, heldNewCount).map((r) => r.id)),
      )
    }
    setPinnedAnchorId(null)
    if (bodyRef.current) {
      bodyRef.current.scrollTop = 0
    }
    setIsScrolled(false)
  }

  const captureAnchorIfNeeded = () => {
    if (cleanQuery || pinnedAnchorId || !snapshot || snapshot.rows.length === 0)
      return
    setPinnedAnchorId(snapshot.rows[0].id)
  }

  const handleBodyScroll = (event: React.UIEvent<HTMLDivElement>) => {
    const scrolled = event.currentTarget.scrollTop > 0
    setIsScrolled(scrolled)
    if (scrolled) {
      captureAnchorIfNeeded()
    } else if (!isTableFocused) {
      setPinnedAnchorId(null)
    }
  }

  const searchControl = (
    <Field
      label={t('patients:findPatientLabel')}
      placeholder={t('patients:findPatientPlaceholder')}
      autoFocus
      value={query}
      onChange={(next) => {
        setQuery(next)
        setPinnedAnchorId(null)
        if (!next.trim()) setLimit(PATIENTS_PAGE_SIZE)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && query) {
          e.preventDefault()
          setQuery('')
          return
        }
        if (e.key === 'Enter' && snapshot && snapshot.rows.length === 1) {
          e.preventDefault()
          const only = snapshot.rows[0]
          void navigate(hospitalPath(normalizedCode, `patients/${only.id}`))
        }
      }}
    />
  )

  const emptyState = cleanQuery ? (
    <EmptyState
      title={t('patients:nobodyMatches', { query: cleanQuery })}
      body={t('patients:nobodyMatchesHint')}
      action={
        canCreate ? (
          <Button
            type="button"
            variant="main"
            onClick={() => openNewPatient(cleanQuery)}
          >
            {t('patients:registerNamed', { query: cleanQuery })}
          </Button>
        ) : undefined
      }
    />
  ) : (
    <EmptyState
      title={t('patients:emptyTitle')}
      body={t('patients:emptyBody')}
    />
  )

  const patientCountText = snapshot
    ? t('patients:patientCount', {
        count: snapshot.totalCount,
        formatParams: { count: {} },
      }).replace(
        String(snapshot.totalCount),
        formatInteger(snapshot.totalCount, i18n.language),
      )
    : undefined

  useEffect(() => {
    setHeader({
      title: t('patients:title'),
      detail: patientCountText,
      actions: canCreate ? (
        <Button
          type="button"
          variant="main"
          size="sm"
          shortcut="F2"
          onClick={() => openNewPatient()}
        >
          {t('patients:newPatient')}
        </Button>
      ) : undefined,
    })
  }, [setHeader, t, patientCountText, canCreate, openNewPatient])

  return (
    <ListPage
      title={t('patients:title')}
      subtitle={patientCountText}
      hideHeader={hasAppHeader}
      action={
        canCreate ? (
          <Button
            type="button"
            variant="main"
            shortcut="F2"
            onClick={() => openNewPatient()}
          >
            {t('patients:newPatient')}
          </Button>
        ) : undefined
      }
      controls={searchControl}
      bodyRef={bodyRef}
      onBodyScroll={handleBodyScroll}
    >
      {!snapshot ? (
        <LoadingRows rows={6} />
      ) : (
        <div
          ref={tableWrapRef}
          className="flex flex-col gap-3"
          onFocusCapture={() => {
            setIsTableFocused(true)
            captureAnchorIfNeeded()
          }}
          onBlurCapture={(event) => {
            const next = event.relatedTarget as Node | null
            if (!event.currentTarget.contains(next)) {
              setIsTableFocused(false)
              if (!isScrolled) {
                setPinnedAnchorId(null)
              }
            }
          }}
        >
          {heldNewCount > 0 ? (
            <div className="flex items-center">
              <Button
                type="button"
                variant="other"
                onClick={handleRevealNewPatients}
              >
                {t('patients:newPatientsShow', { count: heldNewCount })}
              </Button>
            </div>
          ) : null}
          <DataTable
            columns={columns}
            rows={displayedRows}
            highlightedIds={highlightedIds}
            pageSize={Math.max(PATIENTS_PAGE_SIZE, displayedRows.length)}
            empty={emptyState}
            onRowOpen={handleRowOpen}
          />
          {snapshot.hasMore ? (
            <div>
              <Button
                type="button"
                variant="other"
                onClick={() => setLimit((prev) => prev + PATIENTS_PAGE_SIZE)}
              >
                {t('common:actions.showMore')}
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </ListPage>
  )
}
