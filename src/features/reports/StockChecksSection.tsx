import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Choice } from '@/components/shared/Choice'
import { DataTable } from '@/components/shared/DataTable'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Money } from '@/components/shared/Money'
import { Notice } from '@/components/shared/Notice'
import { SectionCard } from '@/components/shared/SectionCard'
import { Status } from '@/components/shared/Status'
import { BodyText, HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useStockChecksData, type StockCheckCandidateRow } from '@/db/reports'
import type { ClinicRecord } from '@/db/types'
import { useReportsLayoutContext } from '@/features/reports/reportsContext'
import { formatDateTime, formatInteger } from '@/lib/format'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { roleAllowsAction } from '@/rules/permissions'
import { recordStockCheckOp } from '@/sync/stockApply'

type ChecksTab = 'to_check' | 'checked'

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
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const { setHeading, setExportSpec } = useReportsLayoutContext()
  const [tab, setTab] = useState<ChecksTab>('to_check')
  const [problemTarget, setProblemTarget] =
    useState<StockCheckCandidateRow | null>(null)
  const [remark, setRemark] = useState('')
  const [dialogError, setDialogError] = useState('')
  const { submitting, runLocked } = useSubmitLock()

  const canCheck = roleAllowsAction(staffRoles, 'stock.check')
  const { data, loading } = useStockChecksData(hospitalCode, clinic.id)

  useEffect(() => {
    setHeading(t('reports:stockChecks.title'))
    setExportSpec(null)
  }, [setHeading, setExportSpec, t])

  if (loading) {
    return <LoadingRows rows={5} />
  }

  const activeRows = tab === 'to_check' ? data.toCheck : data.checked

  const handleOk = (row: StockCheckCandidateRow) => {
    if (!canCheck || submitting) return
    void runLocked(async () => {
      try {
        await recordStockCheckOp({
          hospitalCode,
          clinicId: clinic.id,
          staffId,
          targetKind: row.targetKind,
          targetId: row.targetId,
          verdict: 'ok',
        })
        appFeedback.showToast({ message: t('reports:stockChecks.savedToast') })
      } catch {
        appFeedback.showToast({
          message: t('reports:stockChecks.ownWorkNotice'),
        })
      }
    })
  }

  const handleProblemConfirm = () => {
    if (!problemTarget || !canCheck || submitting) return
    if (!remark.trim()) {
      setDialogError(t('reports:stockChecks.remarkRequired'))
      return
    }
    setDialogError('')
    void runLocked(async () => {
      try {
        await recordStockCheckOp({
          hospitalCode,
          clinicId: clinic.id,
          staffId,
          targetKind: problemTarget.targetKind,
          targetId: problemTarget.targetId,
          verdict: 'problem',
          remark: remark.trim(),
        })
        setProblemTarget(null)
        setRemark('')
        appFeedback.showToast({ message: t('reports:stockChecks.savedToast') })
      } catch {
        setDialogError(t('reports:stockChecks.ownWorkNotice'))
      }
    })
  }

  return (
    <div className="flex flex-col gap-4">
      <Choice<ChecksTab>
        ariaLabel={t('reports:stockChecks.title')}
        value={tab}
        onChange={setTab}
        options={[
          {
            value: 'to_check',
            label: `${t('reports:stockChecks.toCheck')} (${data.toCheck.length})`,
          },
          {
            value: 'checked',
            label: `${t('reports:stockChecks.checked')} (${data.checked.length})`,
          },
        ]}
      />

      <SectionCard>
        {activeRows.length === 0 ? (
          <HelpText>{t('reports:stockChecks.empty')}</HelpText>
        ) : (
          <DataTable
            mobileCards
            rows={activeRows}
            columns={[
              {
                key: 'kind',
                header: t('reports:stockChecks.colWhat'),
                render: (row) => (
                  <div className="flex flex-col gap-0.5">
                    <BodyText weight="semibold">
                      {t(`reports:stockChecks.kinds.${row.targetKind}`)}
                    </BodyText>
                    <HelpText>{row.summary}</HelpText>
                  </div>
                ),
              },
              {
                key: 'when',
                header: t('reports:stockChecks.colWhen'),
                render: (row) => (
                  <div className="flex flex-col gap-0.5">
                    <BodyText>
                      {formatDateTime(row.when, lang, clinic.time_zone)}
                    </BodyText>
                    <HelpText>{row.authorName}</HelpText>
                  </div>
                ),
              },
              {
                key: 'qty',
                header: t('reports:stockChecks.colQty'),
                align: 'right',
                render: (row) => {
                  if (
                    row.targetKind === 'transfer' &&
                    row.sentQuantity !== undefined &&
                    row.arrivedQuantity !== undefined
                  ) {
                    const diff = row.diffQuantity ?? 0
                    const detail =
                      diff < 0
                        ? t('reports:stockChecks.transferShort', {
                            sent: formatInteger(row.sentQuantity, lang),
                            arrived: formatInteger(row.arrivedQuantity, lang),
                            missing: formatInteger(Math.abs(diff), lang),
                          })
                        : diff > 0
                          ? t('reports:stockChecks.transferExtra', {
                              sent: formatInteger(row.sentQuantity, lang),
                              arrived: formatInteger(row.arrivedQuantity, lang),
                              extra: formatInteger(diff, lang),
                            })
                          : t('reports:stockChecks.transferUnconfirmed', {
                              sent: formatInteger(row.sentQuantity, lang),
                            })
                    return <BodyText numeric>{detail}</BodyText>
                  }
                  if (row.targetKind === 'count') {
                    const sign =
                      row.quantity > 0 ? '+' : row.quantity < 0 ? '−' : ''
                    return (
                      <BodyText numeric>
                        {sign}
                        {formatInteger(Math.abs(row.quantity), lang)}
                      </BodyText>
                    )
                  }
                  return (
                    <BodyText numeric>
                      {formatInteger(row.quantity, lang)}
                    </BodyText>
                  )
                },
              },
              {
                key: 'value',
                header: t('reports:stockChecks.colValue'),
                align: 'right',
                render: (row) => (
                  <Money
                    amount={row.value}
                    currency={clinic.currency}
                    locale={lang}
                  />
                ),
              },
              {
                key: 'reason',
                header: t('reports:stockChecks.colReason'),
                render: (row) =>
                  row.latestCheck ? (
                    <div className="flex flex-col gap-0.5">
                      <Status
                        tone={row.latestCheck.verdict === 'ok' ? 'ok' : 'bad'}
                        label={
                          row.latestCheck.verdict === 'ok'
                            ? t('reports:stockChecks.itIsRight')
                            : t('reports:stockChecks.somethingWrong')
                        }
                      />
                      <HelpText>
                        {row.latestCheck.checkedByName}
                        {row.latestCheck.remark
                          ? ` · ${row.latestCheck.remark}`
                          : ''}
                      </HelpText>
                    </div>
                  ) : (
                    <HelpText>
                      {row.reasonKey
                        ? t(
                            `reports:stockChecks.countReasons.${row.reasonKey}`,
                            {
                              defaultValue: t(
                                `reports:stock.reasons.${row.reasonKey}`,
                                {
                                  defaultValue: row.reason,
                                },
                              ),
                            },
                          )
                        : row.reason || '—'}
                    </HelpText>
                  ),
              },
              {
                key: 'actions',
                header: '',
                align: 'right',
                render: (row) => {
                  if (!canCheck) return null
                  if (row.authorId === staffId) {
                    return (
                      <HelpText>
                        {t('reports:stockChecks.ownWorkNotice')}
                      </HelpText>
                    )
                  }
                  return (
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button
                        type="button"
                        variant="other"
                        size="sm"
                        disabled={submitting}
                        onClick={() => handleOk(row)}
                      >
                        {t('reports:stockChecks.itIsRight')}
                      </Button>
                      <Button
                        type="button"
                        variant="other"
                        size="sm"
                        disabled={submitting}
                        onClick={() => {
                          setProblemTarget(row)
                          setRemark('')
                          setDialogError('')
                        }}
                      >
                        {t('reports:stockChecks.somethingWrong')}
                      </Button>
                    </div>
                  )
                },
              },
            ]}
          />
        )}
      </SectionCard>

      <Dialog
        open={problemTarget !== null}
        onOpenChange={(open) => {
          if (!open) setProblemTarget(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('reports:stockChecks.somethingWrong')}</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            {dialogError ? <Notice tone="bad" title={dialogError} /> : null}
            <Field
              label={t('reports:stockChecks.remarkLabel')}
              maxLength={500}
              value={remark}
              onChange={(val) => {
                setRemark(val)
                if (dialogError) setDialogError('')
              }}
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="other"
              onClick={() => setProblemTarget(null)}
            >
              {t('common:actions.cancel')}
            </Button>
            <Button
              type="button"
              variant="main"
              disabled={submitting}
              onClick={handleProblemConfirm}
            >
              {t('reports:stockChecks.saveProblem')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
