import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Choice } from '@/components/shared/Choice'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { SectionCard } from '@/components/shared/SectionCard'
import { BodyText, HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import { useIssuesReportData } from '@/db/reports'
import type { ClinicRecord, IssueRecord } from '@/db/types'
import { useReportsLayoutContext } from '@/features/reports/reportsContext'
import { formatDateTime } from '@/lib/format'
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
  const { setExportSpec, setHeading } = useReportsLayoutContext()
  const { data, loading } = useIssuesReportData(hospitalCode, clinic)
  const [tab, setTab] = useState<IssueTab>('open')
  const { submitting, runLocked } = useSubmitLock()

  useEffect(() => {
    setHeading(t('issues.title'))
    setExportSpec(null)
  }, [setExportSpec, setHeading, t])

  const getSubject = (issue: IssueRecord): string => {
    if (!data) return ''
    if (issue.kind === 'stock_below_zero') {
      const prod = data.productNameById.get(issue.record_id)
      const loc =
        typeof issue.details?.location === 'string'
          ? issue.details.location
          : ''
      return [prod, loc].filter(Boolean).join(', ')
    }
    if (issue.kind === 'clock_wrong') {
      return data.deviceLabelById.get(issue.record_id) ?? ''
    }
    const visit = data.visitById.get(issue.record_id)
    if (visit) {
      const pt = visit.patient_id
        ? data.patientById.get(visit.patient_id)
        : undefined
      return [pt?.full_name, visit.visit_number].filter(Boolean).join(', ')
    }
    return ''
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
          return (
            <div className="flex flex-col gap-0.5">
              <BodyText weight="bold">
                {t(`issues.kinds.${row.kind}_title`, { subject })}
              </BodyText>
              <HelpText>{t(`issues.kinds.${row.kind}_body`)}</HelpText>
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
