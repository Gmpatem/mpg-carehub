import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { OfficeNote } from '@/components/shared/OfficeNote'
import { Popup } from '@/components/shared/Popup'
import { BodyText, HelpText, ToneText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import {
  useMissingPricesData,
  useMissingPriceSuggestion,
  type MissingPriceItemRow,
} from '@/db/reports'
import type { ClinicRecord } from '@/db/types'
import { useReportsLayoutContext } from '@/features/reports/reportsContext'
import { formatDate, formatInteger } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { pricedLineTotal } from '@/rules/officeReports'
import { setMissingPriceOp } from '@/sync/reportsOps'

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
  const { setHeading } = useReportsLayoutContext()
  const { rows, loading } = useMissingPricesData(hospitalCode, clinic.id)
  const [targetId, setTargetId] = useState<string | null>(null)
  const target = rows.find((row) => row.id === targetId)
  useEffect(() => {
    setHeading(t('reports:missingPrices.title'))
  }, [setHeading, t])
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
        render: (row) => row.visitNumber,
      },
      {
        key: 'item',
        header: t('reports:missingPrices.colItem'),
        render: (row) => row.itemName,
      },
      {
        key: 'qty',
        header: t('reports:missingPrices.colQuantity'),
        render: (row) =>
          `${formatInteger(row.quantity, i18n.language)} ${row.unitName}`,
      },
      {
        key: 'date',
        header: t('reports:missingPrices.colDate'),
        render: (row) =>
          formatDate(row.dateIso, i18n.language, clinic.time_zone),
      },
      ...(isAdmin
        ? [
            {
              key: 'action',
              header: '',
              render: (row: MissingPriceItemRow) => (
                <Button
                  variant="other"
                  size="sm"
                  onClick={() => setTargetId(row.id)}
                >
                  {t('reports:missingPrices.setPrice')}
                </Button>
              ),
            },
          ]
        : []),
    ],
    [t, i18n.language, clinic.time_zone, isAdmin],
  )
  if (loading) return <LoadingRows rows={5} />
  return (
    <div className="flex flex-col gap-5">
      <OfficeNote>{t('reports:office.missingPricesHelp')}</OfficeNote>
      {!isAdmin ? (
        <HelpText>{t('reports:missingPrices.viewerNote')}</HelpText>
      ) : null}
      {rows.length ? (
        <DataTable office rows={rows} columns={columns} />
      ) : (
        <EmptyState
          title={t('reports:missingPrices.emptyTitle')}
          body={t('reports:missingPrices.emptyBody')}
        />
      )}
      {target && isAdmin ? (
        <SetPricePopup
          key={target.id}
          target={target}
          hospitalCode={hospitalCode}
          clinic={clinic}
          activeStaffId={activeStaffId}
          onClose={() => setTargetId(null)}
        />
      ) : null}
    </div>
  )
}

function SetPricePopup({
  target,
  hospitalCode,
  clinic,
  activeStaffId,
  onClose,
}: {
  target: MissingPriceItemRow
  hospitalCode: string
  clinic: ClinicRecord
  activeStaffId: string
  onClose: () => void
}) {
  const { t, i18n } = useTranslation(['reports', 'common'])
  const suggested = useMissingPriceSuggestion(hospitalCode, target.id)
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState('')
  const { submitting, runLocked } = useSubmitLock()
  const value = draft ?? (suggested == null ? '' : String(suggested))
  const price = value.trim() ? Number(value.replace(/[,\s]/g, '')) : NaN
  const total = pricedLineTotal(target.quantity, price)
  const save = () => {
    if (total === null) {
      setError(t('reports:missingPrices.priceInvalid'))
      return
    }
    void runLocked(async () => {
      try {
        await setMissingPriceOp({
          hospitalCode,
          clinicId: clinic.id,
          staffId: activeStaffId,
          itemId: target.id,
          price,
        })
        appFeedback.showToast({
          message: t('reports:missingPrices.savedToast', {
            name: target.itemName,
          }),
        })
        onClose()
      } catch {
        setError(t('common:errors.save'))
      }
    })
  }
  return (
    <Popup
      open
      size="edit"
      title={t('reports:missingPrices.dialogTitle', { name: target.itemName })}
      subtitle={`${target.patientName} · ${target.visitNumber} · ${target.quantity} ${target.unitName}`}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      footerStart={<HelpText>{t('reports:office.noPaymentCreated')}</HelpText>}
      footer={
        <>
          <Button variant="other" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button variant="main" loading={submitting} onClick={save}>
            {t('reports:office.savePrice')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <Field
          label={t('reports:missingPrices.priceLabel', {
            currency: clinic.currency,
          })}
          type="number-formatted"
          value={value}
          onChange={(next) => {
            setDraft(next)
            setError('')
          }}
          autoFocus
        />
        {total !== null ? (
          <OfficeNote>
            {t('reports:office.billLineTotal', {
              amount: formatMoney(total, clinic.currency, i18n.language, true),
            })}
          </OfficeNote>
        ) : null}
        {error ? <ToneText tone="bad">{error}</ToneText> : null}
      </div>
    </Popup>
  )
}
