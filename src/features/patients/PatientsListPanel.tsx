import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Status } from '@/components/shared/Status'
import { ToneArea } from '@/components/shared/ToneArea'
import { WorkspacePanel } from '@/components/shared/Workspace'
import {
  ActionLink,
  WsEmptyState,
  WsRowButton,
  WsSearchInput,
  WsTable,
  WsTableCell,
  WsTableRow,
  WsText,
  RowArrow,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { type PatientListRow, type PatientsListSnapshot } from '@/db/patients'
import { usePatientLines } from '@/i18n/usePatientLines'
import { formatDayMonth, formatDayMonthYear, formatInteger } from '@/lib/format'
import { formatMoney } from '@/lib/money'

const HIGHLIGHT_MS = 2000

export interface PatientsListPanelProps {
  snapshot: PatientsListSnapshot | undefined
  query: string
  currency: string
  timeZone: string | null
  /** Narrow form with three columns, while a record is open beside it. */
  narrow: boolean
  selectedId: string
  canCreate: boolean
  onQueryChange: (query: string) => void
  onShowMore: () => void
  onOpen: (patientId: string) => void
  onRegister: (name: string) => void
}

export const PatientsListPanel = memo(function PatientsListPanel({
  snapshot,
  query,
  currency,
  timeZone,
  narrow,
  selectedId,
  canCreate,
  onQueryChange,
  onShowMore,
  onOpen,
  onRegister,
}: PatientsListPanelProps) {
  const { t, i18n } = useTranslation(['patients', 'common'])
  const lang = i18n.language
  const { nameOf, sexAgeLine, numberSexAgeLine } = usePatientLines(timeZone)
  const bodyRef = useRef<HTMLDivElement>(null)
  const [pinnedAnchorId, setPinnedAnchorId] = useState<string | null>(null)
  const [tableFocused, setTableFocused] = useState(false)
  const [highlightedIds, setHighlightedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  )

  const cleanQuery = query.trim()
  const rows = snapshot?.rows
  // Patients who arrive while someone works in the list wait above it.
  const anchorIndex =
    cleanQuery || !pinnedAnchorId || !rows
      ? -1
      : rows.findIndex((r) => r.id === pinnedAnchorId)
  const heldNewCount = Math.max(0, anchorIndex)
  const shownRows = useMemo(
    () => (rows ?? []).slice(heldNewCount),
    [rows, heldNewCount],
  )

  useEffect(() => {
    if (highlightedIds.size === 0) return
    const timer = window.setTimeout(
      () => setHighlightedIds(new Set()),
      HIGHLIGHT_MS,
    )
    return () => window.clearTimeout(timer)
  }, [highlightedIds])

  const holdPosition = () => {
    if (cleanQuery || pinnedAnchorId || !rows?.[0]) return
    setPinnedAnchorId(rows[0].id)
  }

  const showNewPatients = () => {
    setHighlightedIds(
      new Set((rows ?? []).slice(0, heldNewCount).map((r) => r.id)),
    )
    setPinnedAnchorId(null)
    if (bodyRef.current) bodyRef.current.scrollTop = 0
  }

  const changeQuery = (next: string) => {
    setPinnedAnchorId(null)
    onQueryChange(next)
  }

  const totalCount = snapshot?.totalCount ?? 0
  const loaded = formatInteger(shownRows.length, lang)
  const total = formatInteger(totalCount, lang)

  const mark = (row: PatientListRow) =>
    row.isPending ? (
      <Status tone="warn" label={t('patients:statusWaiting')} />
    ) : row.isRejected ? (
      <Status tone="bad" label={t('patients:statusNotSaved')} />
    ) : null

  const balanceText = (row: PatientListRow) => (
    <WsText
      size="item"
      weight={row.balance ? 'bold' : 'normal'}
      tone={
        row.balance === null || row.balance === 0
          ? 'quiet'
          : row.balance > 0
            ? 'debt'
            : 'ok'
      }
      numeric
    >
      {row.balance === null
        ? ''
        : formatMoney(row.balance, currency, lang, false)}
    </WsText>
  )

  const nameText = (row: PatientListRow) => (
    <WsText
      size="item"
      weight={row.patient.is_unknown_patient && !narrow ? 'normal' : 'bold'}
    >
      {nameOf(row.patient)}
    </WsText>
  )

  const columns = [
    {
      key: 'patient',
      label: t('patients:colPatient'),
      share: narrow ? undefined : ('quarter' as const),
    },
    ...(narrow
      ? []
      : [
          {
            key: 'number',
            label: t('patients:ws.colPatientNumber'),
            share: 'eighth' as const,
          },
          {
            key: 'sexAge',
            label: t('patients:ws.colSexAge'),
            share: 'sixth' as const,
          },
          {
            key: 'phone',
            label: t('patients:colPhone'),
            share: 'sixth' as const,
          },
        ]),
    { key: 'lastVisit', label: t('patients:colLastVisit') },
    {
      key: 'balance',
      label: t('patients:ws.colBalanceIn', { currency }),
      align: 'right' as const,
    },
    { key: 'open', label: '', share: 'cross' as const },
  ]

  return (
    <WorkspacePanel
      dividerRight={narrow}
      ariaLabel={t('patients:title')}
      className={
        narrow ? 'w-full shrink-0 lg:w-ws-patients-narrow' : 'min-w-0 flex-1'
      }
      headClassName="flex flex-wrap items-center justify-between gap-3 px-4 py-4"
      bodyClassName="px-4"
      footClassName="flex items-center justify-between gap-2 px-5 py-3"
      bodyRef={bodyRef}
      onBodyScroll={(e) => {
        if (e.currentTarget.scrollTop > 0) holdPosition()
        else if (!tableFocused) setPinnedAnchorId(null)
      }}
      head={
        <>
          <WsSearchInput
            value={query}
            ariaLabel={t('patients:findPatientLabel')}
            placeholder={t('patients:findPatientPlaceholder')}
            clearLabel={t('common:actions.close')}
            autoFocus={!narrow}
            onChange={changeQuery}
            onClear={() => changeQuery('')}
            onEscape={() => changeQuery('')}
            resultsQuery={snapshot?.resolvedQuery}
            onEnter={() => {
              if (rows?.length === 1) onOpen(rows[0]!.id)
            }}
            className={narrow ? 'w-full' : 'w-full sm:w-ws-search'}
          />
          {!narrow && snapshot ? (
            <WsText tone="quiet" numeric>
              {t('patients:patientCount', {
                count: totalCount,
                formatParams: { count: {} },
              }).replace(String(totalCount), total)}
            </WsText>
          ) : null}
        </>
      }
      foot={
        <>
          <WsText tone="quiet">{t('patients:ws.newestRegisteredFirst')}</WsText>
          <WsText tone="quiet" numeric>
            {narrow && !cleanQuery
              ? t('patients:ws.loadedOfTotal', { loaded, total })
              : t('patients:ws.loadedCount', { loaded })}
          </WsText>
        </>
      }
    >
      {heldNewCount > 0 ? (
        <ToneArea tone="main" compact className="my-3">
          <div className="flex items-center justify-between gap-2">
            <WsText weight="bold" tone="main">
              {t('patients:ws.newPatientsArrived', { count: heldNewCount })}
            </WsText>
            <ActionLink onClick={showNewPatients}>
              {t('patients:ws.show')}
            </ActionLink>
          </div>
        </ToneArea>
      ) : null}

      {!snapshot ? (
        <LoadingRows rows={8} />
      ) : shownRows.length === 0 ? (
        cleanQuery ? (
          <WsEmptyState
            icon="users"
            title={t('patients:nobodyMatches')}
            body={t('patients:nobodyMatchesHint')}
            action={
              canCreate ? (
                <Button
                  type="button"
                  variant="main"
                  onClick={() => onRegister(cleanQuery)}
                >
                  {t('patients:registerNamed', { query: cleanQuery })}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <WsEmptyState
            icon="users"
            title={t('patients:emptyTitle')}
            body={t('patients:emptyBody')}
          />
        )
      ) : (
        <div
          onFocusCapture={() => {
            setTableFocused(true)
            holdPosition()
          }}
          onBlurCapture={(e) => {
            if (e.currentTarget.contains(e.relatedTarget)) return
            setTableFocused(false)
            if (!bodyRef.current?.scrollTop) setPinnedAnchorId(null)
          }}
        >
          <WsTable variant="list" columns={columns}>
            {shownRows.map((row) => (
              <WsTableRow
                key={row.id}
                tall
                striped={!narrow}
                selected={selectedId === row.id}
                highlighted={highlightedIds.has(row.id)}
                onClick={() => onOpen(row.id)}
              >
                <WsTableCell first>
                  <WsRowButton
                    current={selectedId === row.id}
                    onClick={() => onOpen(row.id)}
                  >
                    {nameText(row)}
                  </WsRowButton>
                  {narrow ? (
                    <WsText tone="quiet" numeric className="block">
                      {numberSexAgeLine(row.patient)}
                    </WsText>
                  ) : null}
                  {row.isPending || row.isRejected ? (
                    <span className="ml-2">{mark(row)}</span>
                  ) : null}
                </WsTableCell>
                {narrow ? null : (
                  <>
                    <WsTableCell>
                      <WsText tone="quiet" numeric>
                        {row.patient.patient_number}
                      </WsText>
                    </WsTableCell>
                    <WsTableCell>
                      <WsText>{sexAgeLine(row.patient) || '—'}</WsText>
                    </WsTableCell>
                    <WsTableCell>
                      <WsText tone="quiet" numeric>
                        {row.patient.phone || '—'}
                      </WsText>
                    </WsTableCell>
                  </>
                )}
                <WsTableCell>
                  <WsText tone={narrow ? 'quiet' : 'ink'} numeric>
                    {row.lastVisitAt
                      ? narrow
                        ? formatDayMonth(row.lastVisitAt, lang, timeZone)
                        : formatDayMonthYear(row.lastVisitAt, lang, timeZone)
                      : '—'}
                  </WsText>
                </WsTableCell>
                <WsTableCell align="right">{balanceText(row)}</WsTableCell>
                <WsTableCell align="right" last>
                  <RowArrow />
                </WsTableCell>
              </WsTableRow>
            ))}
          </WsTable>
        </div>
      )}

      {snapshot?.hasMore ? (
        <div className="py-4">
          <Button
            type="button"
            variant="other"
            className="w-full"
            onClick={onShowMore}
          >
            {t('common:actions.showMore')}
          </Button>
        </div>
      ) : null}
    </WorkspacePanel>
  )
})
