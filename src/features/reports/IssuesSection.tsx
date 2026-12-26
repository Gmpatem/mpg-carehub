import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { Choice } from '@/components/shared/Choice'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { SectionCard } from '@/components/shared/SectionCard'
import { BodyText, HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import { hospitalPath } from '@/config/hospital'
import { useIssuesReportData } from '@/db/reports'
import type { ClinicRecord, IssueRecord } from '@/db/types'
import { useReportsLayoutContext } from '@/features/reports/reportsContext'
import { formatDateTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { resolveIssueOp } from '@/sync/reportsOps'

type IssueTab = 'open' | 'checked'

export function IssuesSection({
  hospitalCode,
  clinic,
  activeStaffId,
  isAdmin,
}: {
  hospitalCode: string
  clinic: ClinicRecord
  activeStaffId: string
  isAdmin: boolean
}) {
  const { t, i18n } = useTranslation('reports')
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const { setExportSpec, setHeading } = useReportsLayoutContext()
  const { data, loading } = useIssuesReportData(hospitalCode, clinic)
  const [tab, setTab] = useState<IssueTab>('open')
  const { submitting, runLocked } = useSubmitLock()

  useEffect(() => {
    setHeading(t('issues.title'))
    setExportSpec(null)
  }, [setExportSpec, setHeading, t])

  const getIssueTarget = (issue: IssueRecord): string | null => {
    if (issue.kind === 'stock_below_zero') {
      const pid =
        typeof issue.details?.product_id === 'string'
          ? issue.details.product_id
          : issue.record_id
      return pid ? `stock/product/${pid}` : null
    }
    if (issue.kind === 'cash_confirmed_twice') {
      return 'reports/closings'
    }
    if (issue.kind === 'dispensed_twice') {
      const vid =
        typeof issue.details?.visit_id === 'string'
          ? issue.details.visit_id
          : issue.record_id
      return vid ? `pharmacy/dispense/${vid}` : null
    }
    if (issue.kind === 'overpaid' || issue.kind === 'payment_changed_twice') {
      const vid =
        typeof issue.details?.visit_id === 'string'
          ? issue.details.visit_id
          : issue.record_id
      return vid ? `cashier/bill/${vid}` : null
    }
    return null
  }

  const getSubject = (issue: IssueRecord): string => {
    if (!data) return ''
    if (issue.kind === 'stock_below_zero') {
      const pid =
        typeof issue.details?.product_id === 'string'
          ? issue.details.product_id
          : issue.record_id
      const prod = pid ? data.productNameById.get(pid) : undefined
      const loc =
        typeof issue.details?.location === 'string'
          ? issue.details.location
          : ''
      const qty =
        typeof issue.details?.quantity === 'number'
          ? String(issue.details.quantity)
          : typeof issue.details?.balance === 'number'
            ? String(issue.details.balance)
            : ''
      const given =
        typeof issue.details?.given === 'number'
          ? String(issue.details.given)
          : ''
      const had =
        typeof issue.details?.had === 'number' ? String(issue.details.had) : ''
      const countPart =
        given && had ? `(${given} / ${had})` : qty ? `(${qty})` : ''
      return [prod, loc, countPart].filter(Boolean).join(' ')
    }
    if (issue.kind === 'clock_wrong') {
      return data.deviceLabelById.get(issue.record_id) ?? ''
    }
    if (issue.kind === 'cash_confirmed_twice') {
      const firstBy =
        typeof issue.details?.first_received_by === 'string'
          ? (data.staffNameById.get(issue.details.first_received_by) ?? '')
          : ''
      const secondBy =
        typeof issue.details?.second_received_by === 'string'
          ? (data.staffNameById.get(issue.details.second_received_by) ?? '')
          : ''
      const firstAmt =
        typeof issue.details?.first_amount === 'number'
          ? formatMoney(issue.details.first_amount, clinic.currency, lang)
          : ''
      const secondAmt =
        typeof issue.details?.second_amount === 'number'
          ? formatMoney(issue.details.second_amount, clinic.currency, lang)
          : ''
      return [
        [firstBy, firstAmt].filter(Boolean).join(' '),
        [secondBy, secondAmt].filter(Boolean).join(' '),
      ]
        .filter(Boolean)
        .join(' / ')
    }
    if (issue.kind === 'transfer_confirmed_twice') {
      const firstBy =
        typeof issue.details?.first_confirmed_by === 'string'
          ? (data.staffNameById.get(issue.details.first_confirmed_by) ?? '')
          : ''
      const secondBy =
        typeof issue.details?.second_confirmed_by === 'string'
          ? (data.staffNameById.get(issue.details.second_confirmed_by) ?? '')
          : ''
      return [firstBy, secondBy].filter(Boolean).join(' / ')
    }
    const vid =
      typeof issue.details?.visit_id === 'string'
        ? issue.details.visit_id
        : issue.record_id
    const visit = vid ? data.visitById.get(vid) : undefined
    const amountRaw =
      typeof issue.details?.amount === 'number'
        ? issue.details.amount
        : typeof issue.details?.overpaid_amount === 'number'
          ? issue.details.overpaid_amount
          : typeof issue.details?.balance === 'number'
            ? Math.abs(issue.details.balance)
            : null
    const amtPart =
      amountRaw !== null ? formatMoney(amountRaw, clinic.currency, lang) : ''
    if (visit) {
      const pt = visit.patient_id
        ? data.patientById.get(visit.patient_id)
        : undefined
      return [pt?.full_name, visit.visit_number, amtPart]
        .filter(Boolean)
        .join(', ')
    }
    return amtPart
  }

  const handleToggle = (issue: IssueRecord, resolved: boolean) => {
    if (!isAdmin) return
    void runLocked(async () => {
      await resolveIssueOp({
        hospitalCode,
        issueId: issue.id,
        resolved,
        staffId: activeStaffId,
      })
    })
  }

  const columns = useMemo<readonly DataTableColumn<IssueRecord>[]>(
    () => [
      {
        key: 'what',
        header: t('issues.colWhat'),
        render: (row) => {
          const subject = getSubject(row)
          const target = getIssueTarget(row)
          return (
            <div className="flex flex-col items-start gap-0.5">
              {target ? (
                <Button
                  type="button"
                  variant="link"
                  onClick={() =>
                    void navigate(hospitalPath(hospitalCode, target))
                  }
                >
                  {t(`issues.kinds.${row.kind}_title`, { subject })}
                </Button>
              ) : (
                <BodyText weight="bold">
                  {t(`issues.kinds.${row.kind}_title`, { subject })}
                </BodyText>
              )}
              <HelpText>
                {row.kind === 'overpaid' &&
                row.details?.cause === 'phone_late_after_timeout'
                  ? t('issues.kinds.overpaid_phone_late_body')
                  : row.kind === 'overpaid' &&
                      row.details?.cause === 'phone_after_cash'
                    ? t('issues.kinds.overpaid_phone_after_cash_body')
                    : row.kind === 'stock_below_zero' &&
                        data?.stockBelowZeroDetailById.has(row.id)
                      ? (() => {
                          const d = data.stockBelowZeroDetailById.get(row.id)!
                          return t(
                            'issues.kinds.stock_below_zero_detail_body',
                            {
                              given: d.given,
                              had: d.had,
                              now: d.now,
                            },
                          )
                        })()
                      : t(`issues.kinds.${row.kind}_body`)}
              </HelpText>
              {row.resolved_at ? (
                <HelpText>
                  {t('issues.checkedBy', {
                    name:
                      (row.resolved_by
                        ? data?.staffNameById.get(row.resolved_by)
                        : '') ?? '',
                    when: formatDateTime(
                      row.resolved_at,
                      lang,
                      clinic.time_zone,
                    ),
                  })}
                  {row.resolved_by && row.resolved_by === row.created_by
                    ? ` — ${t('issues.checkedBySamePerson')}`
                    : ''}
                </HelpText>
              ) : null}
            </div>
          )
        },
      },
      {
        key: 'when',
        header: t('issues.colWhen'),
        render: (row) => formatDateTime(row.created_at, lang, clinic.time_zone),
      },
      {
        key: 'who',
        header: t('issues.colWho'),
        render: (row) => data?.staffNameById.get(row.created_by) ?? '',
      },
      ...(isAdmin
        ? [
            {
              key: 'action',
              header: '',
              align: 'right' as const,
              render: (row: IssueRecord) =>
                row.resolved_at === null ? (
                  <Button
                    type="button"
                    variant="other"
                    disabled={submitting}
                    onClick={() => handleToggle(row, true)}
                  >
                    {t('issues.markChecked')}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="other"
                    disabled={submitting}
                    onClick={() => handleToggle(row, false)}
                  >
                    {t('issues.openAgain')}
                  </Button>
                ),
            },
          ]
        : []),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clinic.time_zone, data, isAdmin, lang, submitting, t],
  )

  if (loading || !data) {
    return <LoadingRows rows={5} />
  }

  const activeRows = tab === 'open' ? data.openIssues : data.checkedIssues

  return (
    <div className="flex flex-col gap-4">
      <Choice<IssueTab>
        ariaLabel={t('issues.title')}
        options={[
          {
            value: 'open',
            label: t('issues.toCheck', { count: data.openIssues.length }),
          },
          {
            value: 'checked',
            label: t('issues.checked', { count: data.checkedIssues.length }),
          },
        ]}
        value={tab}
        onChange={setTab}
      />

      {!isAdmin ? <HelpText>{t('issues.viewerNote')}</HelpText> : null}

      {activeRows.length === 0 ? (
        <EmptyState
          title={
            tab === 'open'
              ? t('issues.emptyTitle')
              : t('issues.emptyCheckedTitle')
          }
          body={
            tab === 'open'
              ? t('issues.emptyBody')
              : t('issues.emptyCheckedBody')
          }
        />
      ) : (
        <SectionCard>
          <DataTable columns={columns} rows={activeRows} />
          {tab === 'open' && isAdmin ? (
            <div className="pt-2">
              <HelpText>{t('issues.helpFooter')}</HelpText>
            </div>
          ) : null}
        </SectionCard>
      )}
    </div>
  )
}
