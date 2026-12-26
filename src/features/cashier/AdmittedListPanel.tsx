import { useTranslation } from 'react-i18next'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { WorkspacePanel } from '@/components/shared/Workspace'
import {
  WsEmptyState,
  WsRowButton,
  WsTable,
  WsTableCell,
  WsTableRow,
  WsText,
  RowArrow,
} from '@/components/shared/WorkspaceParts'
import type { AdmittedListRow } from '@/db/admission'
import { formatDayMonthYear } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { usePatientLines } from '@/i18n/usePatientLines'

export interface AdmittedListPanelProps {
  rows: readonly AdmittedListRow[]
  loading: boolean
  searching: boolean
  showsDischarged: boolean
  activeCount: number
  dischargedCount: number
  currency: string
  timeZone: string | null
  perDay: boolean
  /** The pharmacy sees rooms and drugs to give, never money. */
  pharmacy: boolean
  /** Narrow form with three columns, while a record is open beside it. */
  narrow: boolean
  selectedId: string
  onOpen: (visitId: string) => void
}

export function AdmittedListPanel({
  rows,
  loading,
  searching,
  showsDischarged,
  activeCount,
  dischargedCount,
  currency,
  timeZone,
  perDay,
  pharmacy,
  narrow,
  selectedId,
  onOpen,
}: AdmittedListPanelProps) {
  const { t, i18n } = useTranslation(['patients', 'cashier'])
  const lang = i18n.language
  const { nameOf } = usePatientLines(timeZone)
  const plain = (amount: number) => formatMoney(amount, currency, lang, false)
  const col = (key: string, label: string, right = false) => ({
    key,
    label,
    align: right ? ('right' as const) : undefined,
  })

  const columns = [
    col('patient', t('patients:admission.columns.patient')),
    col('room', t('patients:admission.columns.roomAndBed')),
    ...(narrow ? [] : [col('since', t('patients:admission.columns.since'))]),
    ...(pharmacy
      ? [col('drugs', t('patients:admission.columns.drugsToGive'), true)]
      : narrow
        ? [col('balance', t('patients:ws.colBalanceIn', { currency }), true)]
        : [
            col(
              'units',
              perDay
                ? t('patients:admission.columns.days')
                : t('patients:admission.columns.nights'),
              true,
            ),
            col(
              'total',
              t('patients:admittedWs.colTotalIn', { currency }),
              true,
            ),
            col('paid', t('patients:admission.columns.paid'), true),
            col('balance', t('patients:admission.columns.balance'), true),
          ]),
    col('open', ''),
  ]

  return (
    <WorkspacePanel
      dividerRight={narrow}
      ariaLabel={t('patients:admittedTitle')}
      className={
        narrow ? 'w-full shrink-0 lg:w-ws-patients-narrow' : 'min-w-0 flex-1'
      }
      bodyClassName="px-4"
      footClassName="flex items-center justify-between gap-2 px-5 py-3"
      foot={
        <>
          <WsText tone="quiet" numeric>
            {showsDischarged
              ? t('patients:admittedWs.dischargedCount', {
                  count: dischargedCount,
                })
              : t('patients:admittedWs.admittedCount', { count: activeCount })}
          </WsText>
          {pharmacy ? null : (
            <WsText tone="quiet">
              {showsDischarged
                ? t('patients:admittedWs.finalBalances', { currency })
                : t('patients:admittedWs.roomChargesToDate')}
            </WsText>
          )}
        </>
      }
    >
      {loading ? (
        <LoadingRows rows={8} />
      ) : rows.length === 0 ? (
        <WsEmptyState
          icon="bed"
          title={
            searching
              ? t('patients:nobodyMatches')
              : showsDischarged
                ? t('patients:admittedWs.nobodyDischarged')
                : t('patients:admittedEmptyTitle')
          }
          body={
            searching || showsDischarged
              ? undefined
              : t('patients:admittedEmptyBody')
          }
        />
      ) : (
        <WsTable variant="list" columns={columns}>
          {rows.map((row) => (
            <WsTableRow
              key={row.id}
              roomy
              striped={!narrow}
              selected={selectedId === row.id}
              onClick={() => onOpen(row.id)}
            >
              <WsTableCell first>
                <WsRowButton
                  current={selectedId === row.id}
                  onClick={() => onOpen(row.id)}
                >
                  <WsText size="item" weight="bold">
                    {row.patient ? nameOf(row.patient) : row.visit.visit_number}
                  </WsText>
                </WsRowButton>
                <WsText tone="quiet" numeric className="block">
                  {[row.patient?.patient_number, row.visit.visit_number]
                    .filter(Boolean)
                    .join(' · ')}
                </WsText>
              </WsTableCell>
              <WsTableCell>
                <WsText size="item" className="block">
                  {row.roomName}
                </WsText>
                <WsText tone="quiet">{row.bedLabel}</WsText>
              </WsTableCell>
              {narrow ? null : (
                <WsTableCell>
                  <WsText size="item" numeric>
                    {formatDayMonthYear(row.visit.admitted_at, lang, timeZone)}
                  </WsText>
                </WsTableCell>
              )}
              {pharmacy ? (
                <WsTableCell align="right">
                  <WsText size="item" weight="bold" numeric>
                    {row.drugsToGive}
                  </WsText>
                </WsTableCell>
              ) : (
                <>
                  {narrow ? null : (
                    <>
                      <WsTableCell align="right">
                        <WsText size="item" numeric>
                          {row.roomSoFar?.totalUnits ?? '—'}
                        </WsText>
                      </WsTableCell>
                      <WsTableCell align="right">
                        <WsText size="item" numeric>
                          {plain(row.liveTotal)}
                        </WsText>
                      </WsTableCell>
                      <WsTableCell align="right">
                        <WsText
                          size="item"
                          tone={row.paid === 0 ? 'quiet' : 'ink'}
                          numeric
                        >
                          {plain(row.paid)}
                        </WsText>
                      </WsTableCell>
                    </>
                  )}
                  <WsTableCell align="right">
                    <WsText
                      size="item"
                      weight="bold"
                      tone={
                        row.liveBalance > 0
                          ? 'debt'
                          : row.liveBalance < 0
                            ? 'ok'
                            : 'quiet'
                      }
                      numeric
                    >
                      {row.liveBalance < 0
                        ? t('patients:admittedWs.creditAmount', {
                            amount: plain(-row.liveBalance),
                          })
                        : plain(row.liveBalance)}
                    </WsText>
                  </WsTableCell>
                </>
              )}
              <WsTableCell align="right" last>
                <RowArrow />
              </WsTableCell>
            </WsTableRow>
          ))}
        </WsTable>
      )}
    </WorkspacePanel>
  )
}
