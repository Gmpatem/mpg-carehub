import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext, useParams } from 'react-router'
import { Choice } from '@/components/shared/Choice'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { ListPage } from '@/components/shared/ListPage'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Money } from '@/components/shared/Money'
import { SearchBox, type SearchBoxResult } from '@/components/shared/SearchBox'
import { SectionCard } from '@/components/shared/SectionCard'
import { Status } from '@/components/shared/Status'
import { BodyText, HelpText } from '@/components/shared/Text'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import {
  useAdmittedList,
  useRoomServices,
  type AdmittedListRow,
} from '@/db/admission'
import { useHospitalRecord } from '@/db/hospital'
import { useAppHeader } from '@/lib/appHeaderContext'
import { useI18nNamespaces } from '@/i18n'
import { formatDate } from '@/lib/format'
import type { RoomChargeRule } from '@/rules/admission'

export function AdmittedPage() {
  const i18nReady = useI18nNamespaces(['patients', 'cashier'])
  if (!i18nReady) {
    return <LoadingRows rows={4} />
  }
  return <AdmittedPageContent />
}

function AdmittedPageContent() {
  const { code = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['patients'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const { hasAppHeader, setHeader } = useAppHeader()
  const outletCtx = useOutletContext<
    { activeStaffRoles?: readonly string[] } | undefined
  >()
  const clinic = useHospitalRecord(normalizedCode)
  const clinicId = clinic?.id ?? ''
  const currency = clinic?.currency ?? 'XAF'
  const timeZone = clinic?.time_zone ?? null
  const rule = (clinic?.room_charge_rule ?? 'per_night') as RoomChargeRule

  const roles = outletCtx?.activeStaffRoles ?? []
  const isCashier =
    roles.length === 0 || roles.includes('cashier') || roles.includes('admin')
  const isPharmacist = roles.includes('pharmacist')
  const pharmOnly = isPharmacist && !isCashier

  const rooms = useRoomServices(normalizedCode, clinicId)
  const { rows, dischargedTodayCount, loading } = useAdmittedList(
    normalizedCode,
    clinicId,
    rule,
    timeZone,
  )

  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<string>('all')

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rows.filter((r) => {
      if (filter === 'discharged') {
        if (!r.isDischargedToday) return false
      } else if (filter === 'all') {
        if (r.isDischargedToday) return false
      } else {
        if (r.isDischargedToday || r.roomServiceId !== filter) return false
      }
      if (q) {
        const hay = [
          r.patient?.full_name ?? '',
          r.patient?.patient_number ?? '',
          r.bedLabel,
          r.roomName,
        ]
          .join(' ')
          .toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [rows, filter, query])

  const activeCount = rows.filter((r) => !r.isDischargedToday).length

  const filterOptions = useMemo(() => {
    const opts = [
      {
        value: 'all',
        label: t('patients:admission.allFilter', { count: activeCount }),
      },
      ...rooms.map((rm) => {
        const cnt = rows.filter(
          (r) => !r.isDischargedToday && r.roomServiceId === rm.id,
        ).length
        return { value: rm.id, label: `${rm.name} ${cnt}` }
      }),
    ]
    if (!pharmOnly) {
      opts.push({
        value: 'discharged',
        label: t('patients:admission.dischargedToday', {
          count: dischargedTodayCount,
        }),
      })
    }
    return opts
  }, [t, activeCount, rooms, rows, pharmOnly, dischargedTodayCount])

  const columns = useMemo<readonly DataTableColumn<AdmittedListRow>[]>(() => {
    const base: DataTableColumn<AdmittedListRow>[] = [
      {
        key: 'patient',
        header: t('patients:admission.columns.patient'),
        render: (row) => (
          <div className="flex flex-wrap items-center gap-2">
            <BodyText weight="semibold">
              {row.patient?.full_name || row.visit.visit_number}
            </BodyText>
            {row.isDischargedToday && row.visit.discharged_at ? (
              <Status
                tone="info"
                label={t('patients:admission.dischargedBadge', {
                  date: formatDate(row.visit.discharged_at, lang, timeZone),
                })}
              />
            ) : null}
          </div>
        ),
      },
      {
        key: 'room',
        header: t('patients:admission.columns.roomAndBed'),
        render: (row) => (
          <BodyText tone="quiet">
            {[row.roomName, row.bedLabel].filter(Boolean).join(', ')}
          </BodyText>
        ),
      },
      {
        key: 'since',
        header: t('patients:admission.columns.since'),
        hideOnCompact: true,
        render: (row) => (
          <BodyText tone="quiet" numeric>
            {formatDate(row.visit.admitted_at, lang, timeZone)}
          </BodyText>
        ),
      },
    ]

    if (pharmOnly) {
      base.push({
        key: 'drugs',
        header: t('patients:admission.columns.drugsToGive'),
        align: 'right',
        render: (row) => (
          <BodyText weight="semibold" numeric>
            {row.drugsToGive}
          </BodyText>
        ),
      })
      return base
    }

    base.push({
      key: 'units',
      header:
        rule === 'per_day'
          ? t('patients:admission.columns.days')
          : t('patients:admission.columns.nights'),
      align: 'right',
      render: (row) => (
        <BodyText numeric>{row.roomSoFar?.totalUnits ?? '—'}</BodyText>
      ),
    })

    if (isPharmacist) {
      base.push({
        key: 'drugs',
        header: t('patients:admission.columns.drugsToGive'),
        align: 'right',
        render: (row) => <BodyText numeric>{row.drugsToGive}</BodyText>,
      })
    }

    base.push(
      {
        key: 'total',
        header: t('patients:admission.columns.total'),
        align: 'right',
        render: (row) => (
          <Money amount={row.liveTotal} currency={currency} locale={lang} />
        ),
      },
      {
        key: 'paid',
        header: t('patients:admission.columns.paid'),
        align: 'right',
        hideOnCompact: true,
        render: (row) => (
          <Money amount={row.paid} currency={currency} locale={lang} />
        ),
      },
      {
        key: 'balance',
        header: t('patients:admission.columns.balance'),
        align: 'right',
        render: (row) => (
          <Money amount={row.liveBalance} currency={currency} locale={lang} />
        ),
      },
    )
    return base
  }, [t, lang, timeZone, pharmOnly, isPharmacist, rule, currency])

  const searchResults = useMemo<SearchBoxResult[]>(() => {
    if (!query.trim()) return []
    return filtered.slice(0, 8).map((r) => ({
      id: r.id,
      name: r.patient?.full_name || r.visit.visit_number,
      meta: [r.roomName, r.bedLabel].filter(Boolean).join(', '),
    }))
  }, [query, filtered])

  const openRow = (visitId: string) => {
    navigate(
      hospitalPath(
        normalizedCode,
        pharmOnly ? `pharmacy/dispense/${visitId}` : `cashier/bill/${visitId}`,
      ),
    )
  }

  const activeCountDetail = t('patients:admission.countPatients', {
    count: activeCount,
  })
  useEffect(() => {
    setHeader({
      title: t('patients:admittedTitle'),
      detail: activeCountDetail,
    })
  }, [setHeader, t, activeCountDetail])

  return (
    <ListPage
      title={t('patients:admittedTitle')}
      subtitle={activeCountDetail}
      hideHeader={hasAppHeader}
      controls={
        <div className="flex flex-col gap-3">
          <SearchBox
            label={t('patients:admission.searchLabel')}
            placeholder={t('patients:admission.searchPlaceholder')}
            value={query}
            onChange={setQuery}
            results={searchResults}
            onSelect={(res) => openRow(res.id)}
            emptyText={t('patients:admittedEmptyTitle')}
            clearOnSelect={false}
          />
          <Choice
            ariaLabel={t('patients:admittedTitle')}
            value={filter}
            onChange={setFilter}
            options={filterOptions}
          />
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <SectionCard>
          {loading ? (
            <LoadingRows rows={4} />
          ) : filtered.length === 0 ? (
            <EmptyState
              title={t('patients:admittedEmptyTitle')}
              body={t('patients:admittedEmptyBody')}
            />
          ) : (
            <DataTable
              columns={columns}
              rows={filtered}
              onRowOpen={(row) => openRow(row.id)}
            />
          )}
        </SectionCard>
        <HelpText>
          {pharmOnly
            ? t('patients:admission.footnotePharm')
            : t('patients:admission.footnoteCashier')}
        </HelpText>
      </div>
    </ListPage>
  )
}
