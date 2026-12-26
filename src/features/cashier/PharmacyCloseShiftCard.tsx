import { useTranslation } from 'react-i18next'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { Field } from '@/components/shared/Field'
import { SectionCard } from '@/components/shared/SectionCard'
import { Button } from '@/components/ui/button'
import type { PharmacyShiftProductRow } from '@/db/stock'

export function PharmacyCloseShiftCard({
  rows,
  hasActivity,
  note,
  onNoteChange,
  onCloseShift,
  submitting,
  onBackToPharmacy,
}: {
  rows: readonly PharmacyShiftProductRow[]
  hasActivity: boolean
  note: string
  onNoteChange: (val: string) => void
  onCloseShift: () => void
  submitting: boolean
  onBackToPharmacy: () => void
}) {
  const { t } = useTranslation(['pharmacy'])
  const columns: readonly DataTableColumn<PharmacyShiftProductRow>[] = [
    {
      key: 'name',
      header: t('pharmacy:shift.colProduct'),
      render: (r) => r.name,
    },
    {
      key: 'given',
      header: t('pharmacy:shift.colGiven'),
      align: 'right',
      render: (r) => `${r.givenOut} ${r.unitName}`,
    },
    {
      key: 'returned',
      header: t('pharmacy:shift.colReturned'),
      align: 'right',
      render: (r) => `${r.takenBack} ${r.unitName}`,
    },
    {
      key: 'removed',
      header: t('pharmacy:shift.colRemoved'),
      align: 'right',
      render: (r) => `${r.removed} ${r.unitName}`,
    },
    {
      key: 'reason',
      header: t('pharmacy:shift.colReason'),
      render: (r) => r.reasons.join(', ') || '—',
    },
  ]

  if (!hasActivity) {
    return (
      <EmptyState
        title={t('pharmacy:shift.nothingToClose')}
        body={t('pharmacy:shift.nothingToCloseBody')}
        action={
          <Button type="button" variant="other" onClick={onBackToPharmacy}>
            {t('pharmacy:dispense.backToList')}
          </Button>
        }
      />
    )
  }

  return (
    <SectionCard title={t('pharmacy:shift.heading')}>
      <div className="flex flex-col gap-3">
        <DataTable compact columns={columns} rows={[...rows]} />
        <Field
          label={t('pharmacy:shift.noteLabel')}
          maxLength={500}
          value={note}
          onChange={onNoteChange}
        />
        <div>
          <Button
            type="button"
            variant="main"
            loading={submitting}
            onClick={onCloseShift}
          >
            {t('pharmacy:shift.confirm')}
          </Button>
        </div>
      </div>
    </SectionCard>
  )
}
