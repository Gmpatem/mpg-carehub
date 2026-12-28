import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { Segment } from '@/components/shared/Segment'
import { Popup } from '@/components/shared/Popup'
import { OfficeFigures } from '@/components/shared/OfficeFigures'
import { OfficeNote } from '@/components/shared/OfficeNote'
import { Notice } from '@/components/shared/Notice'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { OfficeSection as SectionCard } from '@/components/shared/OfficeSection'
import { BodyText, HelpText, FactRow } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import { hospitalPath } from '@/config/hospital'
import { useCashRecordData, useIssuesReportData } from '@/db/reports'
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
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const selected = [
    ...(data?.openIssues ?? []),
    ...(data?.checkedIssues ?? []),
  ].find((row) => row.id === selectedId)
  const cash = useCashRecordData(
    hospitalCode,
    selected?.kind === 'cash_confirmed_twice' ? selected.record_id : null,
  )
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
      return `reports/closings?closing=${encodeURIComponent(issue.record_id)}`
    }
    if (issue.kind === 'clock_wrong') return 'settings/computers'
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
      return [
        prod,
        loc === 'store' || loc === 'pharmacy'
          ? t(`director.locations.${loc}`)
          : loc,
        countPart,
      ]
        .filter(Boolean)
        .join(' ')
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
      try {
        await resolveIssueOp({
          hospitalCode,
          issueId: issue.id,
          resolved,
          staffId: activeStaffId,
        })
        setSelectedId(null)
      } catch {
        appFeedback.showToast({
          tone: 'bad',
          message: t('settings:office.saveFailed'),
        })
      }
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
            <div className="flex flex-col items-start gap-0.5">
              <BodyText weight="bold">
                {t(`issues.kinds.${row.kind}_title`, { subject })}
              </BodyText>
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
      ...(tab === 'checked'
        ? [
            {
              key: 'checkedBy',
              header: t('director.checkedBy'),
              render: (row: IssueRecord) =>
                data?.staffNameById.get(row.resolved_by ?? '') ?? '—',
            },
            {
              key: 'checkedAt',
              header: t('director.checkedAt'),
              render: (row: IssueRecord) =>
                row.resolved_at
                  ? formatDateTime(row.resolved_at, lang, clinic.time_zone)
                  : '—',
            },
          ]
        : []),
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
                    onClick={() => setSelectedId(row.id)}
                  >
                    {t('director.reviewIssue')}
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
        : [
            {
              key: 'review',
              header: '',
              align: 'right' as const,
              render: (row: IssueRecord) => (
                <Button
                  variant="other"
                  size="sm"
                  onClick={() => setSelectedId(row.id)}
                >
                  {t('office.openRecord')}
                </Button>
              ),
            },
          ]),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clinic.time_zone, data, isAdmin, lang, submitting, t, tab],
  )

  if (loading || !data) {
    return <LoadingRows rows={5} />
  }

  const activeRows = tab === 'open' ? data.openIssues : data.checkedIssues

  return (
    <div className="flex flex-col gap-4">
      <Segment<IssueTab>
        appearance="underline"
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

      {!isAdmin ? <OfficeNote>{t('issues.viewerNote')}</OfficeNote> : null}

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
        <SectionCard
          card
          title={t(
            tab === 'open' ? 'director.openIssues' : 'director.checkedIssues',
          )}
        >
          <DataTable
            office
            onRowOpen={(row) => setSelectedId(row.id)}
            columns={columns}
            rows={activeRows}
          />
          {tab === 'open' && isAdmin ? (
            <div className="pt-2">
              <HelpText>{t('issues.helpFooter')}</HelpText>
            </div>
          ) : null}
        </SectionCard>
      )}
      {selected ? (
        <Popup
          open
          size={isAdmin ? 'edit' : 'report'}
          title={
            isAdmin
              ? t(
                  selected.kind === 'stock_below_zero'
                    ? 'director.reviewStock'
                    : 'director.reviewIssue',
                )
              : selected.kind === 'cash_confirmed_twice'
                ? t('office.reviewCashConfirmation')
                : t(`issues.kinds.${selected.kind}_title`, {
                    subject: getSubject(selected),
                  })
          }
          subtitle={formatDateTime(selected.created_at, lang, clinic.time_zone)}
          closeLabel={t(
            isAdmin ? 'common:actions.closeDialog' : 'common:actions.close',
          )}
          onClose={() => setSelectedId(null)}
          footer={
            <>
              <Button variant="other" onClick={() => setSelectedId(null)}>
                {t('common:actions.close')}
              </Button>
              {getIssueTarget(selected) &&
              (getIssueTarget(selected)?.startsWith('reports/') || isAdmin) ? (
                <Button
                  variant="other"
                  onClick={() => {
                    const target = getIssueTarget(selected)
                    if (target)
                      void navigate(hospitalPath(hospitalCode, target))
                  }}
                >
                  {t('office.openRelatedRecord')}
                </Button>
              ) : null}
              {isAdmin ? (
                <Button
                  variant="main"
                  loading={submitting}
                  onClick={() => handleToggle(selected, !selected.resolved_at)}
                >
                  {t(
                    selected.resolved_at
                      ? 'issues.openAgain'
                      : 'director.markChecked',
                  )}
                </Button>
              ) : null}
            </>
          }
        >
          <div className="flex flex-col gap-5">
            {isAdmin ? (
              <>
                <BodyText weight="bold">{getSubject(selected)}</BodyText>
                <FactRow
                  label={t('accountant.recordedBy')}
                  value={data.staffNameById.get(selected.created_by) ?? '—'}
                />
              </>
            ) : (
              <Notice
                tone="warn"
                title={t(`issues.kinds.${selected.kind}_body`)}
              />
            )}
            {selected.kind === 'stock_below_zero' &&
            data.stockBelowZeroDetailById.has(selected.id) ? (
              <OfficeFigures
                items={[
                  {
                    id: 'had',
                    label: t('director.stockOnHand'),
                    value: data.stockBelowZeroDetailById.get(selected.id)!.had,
                  },
                  {
                    id: 'given',
                    label: t('director.givenOut'),
                    value: data.stockBelowZeroDetailById.get(selected.id)!
                      .given,
                  },
                  {
                    id: 'now',
                    label: t('director.balance'),
                    value: data.stockBelowZeroDetailById.get(selected.id)!.now,
                  },
                ]}
              />
            ) : null}
            {isAdmin ? (
              <OfficeNote>{t(`director.actions.${selected.kind}`)}</OfficeNote>
            ) : null}
            {cash ? (
              <DataTable
                office
                rows={cash.handovers}
                columns={[
                  {
                    key: 'receiver',
                    header: t('closings.receivedByLabel'),
                    render: (row) =>
                      cash.receiverNames.get(row.received_by) ?? '\u2014',
                  },
                  {
                    key: 'amount',
                    header: t('closings.colAmount'),
                    render: (row) =>
                      formatMoney(
                        row.amount_received,
                        clinic.currency,
                        lang,
                        true,
                      ),
                  },
                  {
                    key: 'time',
                    header: t('closings.receivedAtLabel'),
                    render: (row) =>
                      formatDateTime(row.received_at, lang, clinic.time_zone),
                  },
                  {
                    key: 'reason',
                    header: t('closings.reasonLabel'),
                    render: (row) => row.reason ?? '\u2014',
                  },
                ]}
              />
            ) : !isAdmin ? (
              <BodyText>{getSubject(selected)}</BodyText>
            ) : null}
            {isAdmin ? (
              <OfficeNote>{t('director.noMutation')}</OfficeNote>
            ) : null}
            {!isAdmin ? (
              <OfficeNote>{t('office.directorResolvesIssue')}</OfficeNote>
            ) : null}
          </div>
        </Popup>
      ) : null}
    </div>
  )
}
