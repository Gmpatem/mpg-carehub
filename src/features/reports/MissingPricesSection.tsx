import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { SectionCard } from '@/components/shared/SectionCard'
import { BodyText, HelpText, ToneText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { hospitalPath } from '@/config/hospital'
import { getHospitalDb } from '@/db/database'
import { useMissingPricesData, type MissingPriceItemRow } from '@/db/reports'
import type { ClinicRecord } from '@/db/types'
import { useReportsLayoutContext } from '@/features/reports/reportsContext'
import { formatDate, formatInteger } from '@/lib/format'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { resolveUnitSellingPrice } from '@/rules/stock'
import { enqueueAndApplyOp } from '@/sync/localApply'

export function MissingPricesSection({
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
  const { t, i18n } = useTranslation(['reports', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const { setHeading } = useReportsLayoutContext()
  const { rows, loading } = useMissingPricesData(hospitalCode, clinic.id)

  const [target, setTarget] = useState<MissingPriceItemRow | null>(null)
  const [priceStr, setPriceStr] = useState('')
  const [error, setError] = useState('')
  const { submitting, runLocked } = useSubmitLock()

  useEffect(() => {
    setHeading(t('reports:missingPrices.title'))
  }, [setHeading, t])

  const handleSave = () => {
    if (!target || submitting) return
    const digits = priceStr.replace(/\D+/g, '')
    const price = digits ? Math.trunc(Number(digits)) : NaN
    if (!Number.isFinite(price) || price < 0 || price > 99_999_999) {
      setError(t('reports:missingPrices.priceInvalid'))
      return
    }
    setError('')
    void runLocked(async () => {
      const db = getHospitalDb(hospitalCode)
      const staffRec = activeStaffId
        ? await db.local_staff_auth.get(activeStaffId)
        : await db.local_staff_auth.toCollection().first()
      await enqueueAndApplyOp(hospitalCode, {
        type: 'bill.set_price',
        clinicId: clinic.id,
        maker: {
          staffId: staffRec?.staff_id ?? activeStaffId ?? 'local-admin',
          fullName: staffRec?.full_name ?? 'Admin',
          username: staffRec?.username ?? 'admin',
        },
        payload: {
          bill_item_id: target.id,
          unit_price: price,
        },
      })
      appFeedback.showToast({
        message: t('reports:missingPrices.savedToast', {
          name: target.itemName,
        }),
      })
      setTarget(null)
    })
  }

  const columns = useMemo<readonly DataTableColumn<MissingPriceItemRow>[]>(
    () => [
      {
        key: 'patient',
        header: t('reports:missingPrices.colPatient'),
        render: (row) => (
          <BodyText weight="semibold">{row.patientName}</BodyText>
        ),
      },
      {
        key: 'bill',
        header: t('reports:missingPrices.colBill'),
        render: (row) => <BodyText numeric>{row.visitNumber}</BodyText>,
      },
      {
        key: 'item',
        header: t('reports:missingPrices.colItem'),
        render: (row) => <BodyText>{row.itemName}</BodyText>,
      },
      {
        key: 'qty',
        header: t('reports:missingPrices.colQuantity'),
        align: 'right',
        render: (row) => (
          <BodyText numeric>
            {formatInteger(row.quantity, lang)} {row.unitName}
          </BodyText>
        ),
      },
      {
        key: 'date',
        header: t('reports:missingPrices.colDate'),
        render: (row) => formatDate(row.dateIso, lang, clinic.time_zone),
      },
      ...(isAdmin
        ? ([
            {
              key: 'action',
              header: '',
              align: 'right',
              render: (row) => (
                <Button
                  type="button"
                  variant="main"
                  size="sm"
                  onClick={() => {
                    setTarget(row)
                    setPriceStr('')
                    setError('')
                    const db = getHospitalDb(hospitalCode)
                    void db.bill_items.get(row.id).then((bi) => {
                      if (!bi?.product_id) return
                      return db.product_units
                        .where('product_id')
                        .equals(bi.product_id)
                        .toArray()
                        .then((units) => {
                          const active = units.filter((u) => u.active)
                          const targetUnit =
                            active.find((u) => u.size === bi.unit_size) ??
                            active.find((u) => u.size === 1) ??
                            active[0]
                          if (!targetUnit) return
                          const resolved = resolveUnitSellingPrice(
                            active,
                            targetUnit.id,
                          )
                          if (resolved.price !== null) {
                            setPriceStr(String(resolved.price))
                          }
                        })
                    })
                  }}
                >
                  {t('reports:missingPrices.setPrice')}
                </Button>
              ),
            },
          ] satisfies DataTableColumn<MissingPriceItemRow>[])
        : []),
    ],
    [clinic.time_zone, isAdmin, lang, t],
  )

  if (loading) {
    return <LoadingRows rows={5} />
  }

  return (
    <>
      <div className="flex flex-col gap-3">
        <div>
          <Button
            type="button"
            variant="other"
            onClick={() =>
              void navigate(hospitalPath(hospitalCode, 'reports/overview'))
            }
          >
            {t('reports:missingPrices.backToOverview')}
          </Button>
        </div>

        <SectionCard title={t('reports:missingPrices.title')}>
          {rows.length === 0 ? (
            <EmptyState
              title={t('reports:missingPrices.emptyTitle')}
              body={t('reports:missingPrices.emptyBody')}
            />
          ) : (
            <div className="flex flex-col gap-2">
              {!isAdmin ? (
                <HelpText>{t('reports:missingPrices.viewerNote')}</HelpText>
              ) : null}
              <DataTable columns={columns} rows={rows} />
            </div>
          )}
        </SectionCard>
      </div>

      <Dialog
        open={target !== null}
        onOpenChange={(open) => {
          if (!open) setTarget(null)
        }}
      >
        <DialogContent>
          {target ? (
            <>
              <DialogHeader>
                <DialogTitle>
                  {t('reports:missingPrices.dialogTitle', {
                    name: target.itemName,
                  })}
                </DialogTitle>
              </DialogHeader>
              <div className="flex flex-col gap-3">
                <HelpText>
                  {target.patientName} · {target.visitNumber} ·{' '}
                  {formatInteger(target.quantity, lang)} {target.unitName}
                </HelpText>
                <Field
                  label={t('reports:missingPrices.priceLabel', {
                    currency: clinic.currency,
                  })}
                  type="number-formatted"
                  value={priceStr}
                  onChange={(v) => {
                    setPriceStr(v)
                    setError('')
                  }}
                  autoFocus
                />
                {error ? (
                  <ToneText tone="bad" size="base">
                    {error}
                  </ToneText>
                ) : null}
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="other"
                  onClick={() => setTarget(null)}
                >
                  {t('common:actions.cancel')}
                </Button>
                <Button
                  type="button"
                  variant="main"
                  disabled={submitting}
                  onClick={handleSave}
                >
                  {t('common:actions.save')}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  )
}
