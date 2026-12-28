import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DataTable } from '@/components/shared/DataTable'
import { Field } from '@/components/shared/Field'
import { InlineSelect } from '@/components/shared/InlineControls'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { OfficeFigures } from '@/components/shared/OfficeFigures'
import { OfficeSection } from '@/components/shared/OfficeSection'
import { Notice } from '@/components/shared/Notice'
import { Popup } from '@/components/shared/Popup'
import { Segment } from '@/components/shared/Segment'
import { Status } from '@/components/shared/Status'
import { BodyText, HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import { useStockChecksData } from '@/db/reports'
import type { ClinicRecord } from '@/db/types'
import { useReportsLayoutContext } from '@/features/reports/reportsContext'
import { formatDateTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { roleAllowsAction } from '@/rules/permissions'
import { dateKeyFromIso } from '@/rules/reports'
import { recordStockCheckOp } from '@/sync/stockApply'

export function StockChecksSection({
  hospitalCode,
  clinic,
  staffId,
  staffRoles,
}: {
  hospitalCode: string
  clinic: ClinicRecord
  staffId: string
  staffRoles: readonly string[]
}) {
  const { t, i18n } = useTranslation(['reports', 'common'])
  const { setHeading, setExportSpec } = useReportsLayoutContext()
  const { data, loading } = useStockChecksData(hospitalCode, clinic.id)
  const [tab, setTab] = useState('pending')
  const [kind, setKind] = useState('')
  const [query, setQuery] = useState('')
  const [month, setMonth] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [remark, setRemark] = useState('')
  const [problem, setProblem] = useState(false)
  const [error, setError] = useState('')
  const { submitting, runLocked } = useSubmitLock()
  const canCheck = roleAllowsAction(staffRoles, 'stock.check')
  const reasonLabel = (row: { reasonKey?: string | null; reason: string }) =>
    row.reasonKey
      ? t(`reports:stockChecks.countReasons.${row.reasonKey}`, {
          defaultValue: t(`reports:stock.reasons.${row.reasonKey}`, {
            defaultValue: row.reason,
          }),
        })
      : row.reason
  const selected = [...data.toCheck, ...data.checked].find(
    (row) => row.id === selectedId,
  )
  useEffect(() => {
    setHeading(t('reports:stockChecks.title'))
    setExportSpec(null)
  }, [setHeading, setExportSpec, t])
  const select = (id: string) => {
    setSelectedId(id)
    setRemark('')
    setProblem(false)
    setError('')
  }
  const save = (verdict: 'ok' | 'problem') => {
    if (
      !selected ||
      !canCheck ||
      selected.authorId === staffId ||
      selected.latestCheck ||
      submitting
    )
      return
    if (verdict === 'problem' && !remark.trim()) {
      setProblem(true)
      setError(t('reports:stockChecks.remarkRequired'))
      return
    }
    void runLocked(async () => {
      try {
        await recordStockCheckOp({
          hospitalCode,
          clinicId: clinic.id,
          staffId,
          targetKind: selected.targetKind,
          targetId: selected.targetId,
          verdict,
          remark: remark.trim() || null,
        })
        setSelectedId(null)
      } catch {
        setError(t('reports:office.saveFailed'))
      }
    })
  }
  if (loading) return <LoadingRows rows={5} />
  const rows = (tab === 'pending' ? data.toCheck : data.checked).filter(
    (row) =>
      (!kind || row.targetKind === kind) &&
      (!query ||
        `${row.summary} ${row.authorName} ${row.reason}`
          .toLocaleLowerCase()
          .includes(query.trim().toLocaleLowerCase())) &&
      (tab !== 'checked' ||
        !month ||
        dateKeyFromIso(
          row.latestCheck?.checkedAt ?? row.when,
          clinic.time_zone,
        )?.startsWith(month)),
  )
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segment
          className="w-auto"
          appearance="underline"
          ariaLabel={t('reports:stockChecks.title')}
          value={tab}
          onChange={setTab}
          options={[
            {
              value: 'pending',
              label: t('reports:accountant.pendingCount', {
                count: data.toCheck.length,
              }),
            },
            { value: 'checked', label: t('reports:stockChecks.checked') },
          ]}
        />
        <InlineSelect
          ariaLabel={t('reports:accountant.movementType')}
          value={kind}
          onChange={setKind}
          options={[
            { value: '', label: t('reports:accountant.allMovementTypes') },
            ...[
              'delivery',
              'fix_delivery',
              'transfer',
              'count',
              'remove',
              'return',
            ].map((value) => ({
              value,
              label: t(`reports:stockChecks.kinds.${value}`),
            })),
          ]}
        />
      </div>
      <OfficeSection
        card
        title={t(
          tab === 'pending'
            ? 'reports:accountant.pendingVerification'
            : 'reports:accountant.verificationHistory',
        )}
      >
        <div className="flex flex-wrap items-end gap-4">
          <div className="w-full max-w-sm">
            <Field
              label={t('reports:accountant.findOperation')}
              value={query}
              onChange={setQuery}
            />
          </div>
          {tab === 'checked' ? (
            <Field
              label={t('reports:accountant.month')}
              type="month"
              value={month}
              onChange={setMonth}
            />
          ) : null}
        </div>
        <DataTable
          office
          rows={rows}
          onRowOpen={(row) => select(row.id)}
          empty={<HelpText>{t('reports:stockChecks.empty')}</HelpText>}
          columns={[
            {
              key: 'kind',
              header: t('reports:stockChecks.colWhat'),
              render: (row) => (
                <div>
                  <BodyText weight="semibold">
                    {t(`reports:stockChecks.kinds.${row.targetKind}`)}
                  </BodyText>
                  <HelpText>{row.summary}</HelpText>
                </div>
              ),
            },
            {
              key: 'quantity',
              header: t('reports:stockChecks.colQty'),
              render: (row) => row.quantity,
            },
            {
              key: 'value',
              header: t('reports:stockChecks.colValue'),
              render: (row) =>
                formatMoney(row.value, clinic.currency, i18n.language, true),
            },
            {
              key: 'reason',
              header: t('reports:stockChecks.colReason'),
              render: (row) => (
                <HelpText>{reasonLabel(row) || '\u2014'}</HelpText>
              ),
            },
            {
              key: 'staff',
              header: t('reports:accountant.recordedBy'),
              render: (row) => row.authorName,
            },
            {
              key: 'date',
              header: t(
                tab === 'checked'
                  ? 'reports:accountant.dateChecked'
                  : 'reports:stockChecks.colWhen',
              ),
              render: (row) =>
                formatDateTime(
                  row.latestCheck?.checkedAt ?? row.when,
                  i18n.language,
                  clinic.time_zone,
                ),
            },
            ...(tab === 'checked'
              ? [
                  {
                    key: 'checkedBy',
                    header: t('reports:accountant.checkedBy'),
                    render: (row: (typeof rows)[number]) =>
                      row.latestCheck?.checkedByName,
                  },
                  {
                    key: 'verdict',
                    header: t('reports:accountant.verdict'),
                    render: (row: (typeof rows)[number]) => (
                      <Status
                        tone={row.latestCheck?.verdict === 'ok' ? 'ok' : 'bad'}
                        label={t(
                          row.latestCheck?.verdict === 'ok'
                            ? 'reports:stockChecks.itIsRight'
                            : 'reports:stockChecks.somethingWrong',
                        )}
                      />
                    ),
                  },
                ]
              : []),
            {
              key: 'review',
              header: '',
              render: (row) => (
                <Button
                  variant="link"
                  onClick={(event) => {
                    event.stopPropagation()
                    select(row.id)
                  }}
                >
                  {t(
                    tab === 'checked'
                      ? 'reports:accountant.view'
                      : 'reports:accountant.review',
                  )}
                </Button>
              ),
            },
          ]}
        />
      </OfficeSection>
      {selected ? (
        <Popup
          open
          size="edit"
          title={t('reports:accountant.reviewOperation', {
            operation: t(`reports:stockChecks.kinds.${selected.targetKind}`),
          })}
          subtitle={formatDateTime(
            selected.when,
            i18n.language,
            clinic.time_zone,
          )}
          closeLabel={t('common:actions.closeDialog')}
          onClose={() => setSelectedId(null)}
          footerStart={
            !selected.latestCheck &&
            canCheck &&
            selected.authorId !== staffId ? (
              <Button
                variant="other"
                onClick={() => {
                  setProblem(true)
                  setError('')
                }}
              >
                {t('reports:stockChecks.somethingWrong')}
              </Button>
            ) : undefined
          }
          footer={
            <>
              <Button variant="other" onClick={() => setSelectedId(null)}>
                {t(
                  selected.latestCheck
                    ? 'common:actions.close'
                    : 'common:actions.cancel',
                )}
              </Button>
              {!selected.latestCheck &&
              canCheck &&
              selected.authorId !== staffId ? (
                <Button
                  variant="main"
                  loading={submitting}
                  onClick={() => save(problem ? 'problem' : 'ok')}
                >
                  {t(
                    problem
                      ? 'reports:stockChecks.saveProblem'
                      : 'reports:stockChecks.itIsRight',
                  )}
                </Button>
              ) : null}
            </>
          }
        >
          <div className="flex flex-col gap-5">
            <BodyText weight="bold">
              {selected.products || selected.summary}
            </BodyText>
            {selected.products && selected.products !== selected.summary ? (
              <HelpText>{selected.summary}</HelpText>
            ) : null}
            <HelpText>
              {t('reports:accountant.recordedByName', {
                name: selected.authorName,
              })}
            </HelpText>
            <OfficeFigures
              items={
                selected.sentQuantity !== undefined
                  ? [
                      {
                        id: 'sent',
                        label: t('reports:accountant.sent'),
                        value: selected.sentQuantity,
                      },
                      {
                        id: 'received',
                        label: t('reports:accountant.received'),
                        value: selected.arrivedQuantity ?? '—',
                      },
                      {
                        id: 'difference',
                        label: t('reports:closings.difference'),
                        value: selected.diffQuantity ?? 0,
                      },
                    ]
                  : [
                      {
                        id: 'quantity',
                        label: t('reports:stockChecks.colQty'),
                        value: selected.quantity,
                      },
                      {
                        id: 'value',
                        label: t('reports:stockChecks.colValue'),
                        value: formatMoney(
                          selected.value,
                          clinic.currency,
                          i18n.language,
                          true,
                        ),
                      },
                    ]
              }
            />
            {selected.countLines.length ? (
              <DataTable
                office
                rows={selected.countLines}
                columns={[
                  {
                    key: 'product',
                    header: t('reports:stock.colProduct'),
                    render: (line) => line.product,
                  },
                  {
                    key: 'expected',
                    header: t('reports:accountant.expected'),
                    render: (line) => line.expected,
                  },
                  {
                    key: 'counted',
                    header: t('reports:accountant.counted'),
                    render: (line) => line.counted,
                  },
                ]}
              />
            ) : null}
            {selected.reason ? (
              <HelpText>{reasonLabel(selected)}</HelpText>
            ) : null}
            {selected.latestCheck ? (
              <>
                <Status
                  tone={selected.latestCheck.verdict === 'ok' ? 'ok' : 'bad'}
                  label={t(
                    selected.latestCheck.verdict === 'ok'
                      ? 'reports:stockChecks.itIsRight'
                      : 'reports:stockChecks.somethingWrong',
                  )}
                />
                <HelpText>
                  {selected.latestCheck.checkedByName} ·{' '}
                  {formatDateTime(
                    selected.latestCheck.checkedAt,
                    i18n.language,
                    clinic.time_zone,
                  )}
                </HelpText>
                <BodyText>{selected.latestCheck.remark}</BodyText>
              </>
            ) : selected.authorId === staffId ? (
              <Notice
                tone="info"
                title={t('reports:stockChecks.ownWorkNotice')}
              />
            ) : canCheck ? (
              <>
                <Field
                  label={t(
                    problem
                      ? 'reports:accountant.requiredRemark'
                      : 'reports:accountant.optionalRemark',
                  )}
                  type="textarea"
                  value={remark}
                  onChange={(value) => {
                    setRemark(value)
                    setError('')
                  }}
                  error={error || undefined}
                  maxLength={500}
                />
              </>
            ) : null}
            {error && !canCheck ? <Notice tone="bad" title={error} /> : null}
          </div>
        </Popup>
      ) : null}
    </div>
  )
}
