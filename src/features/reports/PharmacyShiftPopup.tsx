import { useTranslation } from 'react-i18next'
import { DataTable } from '@/components/shared/DataTable'
import { OfficeFigures } from '@/components/shared/OfficeFigures'
import { OfficeSection } from '@/components/shared/OfficeSection'
import { Popup } from '@/components/shared/Popup'
import { BodyText, HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import { usePharmacyShiftReportDetail } from '@/db/reports'
import type { ClinicRecord } from '@/db/types'
import { formatDateTime } from '@/lib/format'

export function PharmacyShiftPopup({
  hospitalCode,
  clinic,
  shiftId,
  onClose,
}: {
  hospitalCode: string
  clinic: ClinicRecord
  shiftId: string
  onClose: () => void
}) {
  const { t, i18n } = useTranslation(['reports', 'common'])
  const { data } = usePharmacyShiftReportDetail(
    hospitalCode,
    clinic.id,
    shiftId,
  )
  if (!data) return null
  return (
    <Popup
      open
      size="report"
      title={t('reports:toReceive.pharmacyShiftReportTitle', {
        name: data.pharmacistName,
      })}
      subtitle={`${data.computerLabel} · ${formatDateTime(data.closedAt, i18n.language, clinic.time_zone)}`}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      footerStart={<HelpText>{t('reports:office.pharmacyReadOnly')}</HelpText>}
      footer={
        <Button variant="main" onClick={onClose}>
          {t('common:actions.close')}
        </Button>
      }
    >
      <div className="flex flex-col gap-5">
        <OfficeFigures
          items={[
            {
              id: 'given',
              label: t('reports:toReceive.pharmacyShiftGiven'),
              value: data.totalGiven,
            },
            {
              id: 'returns',
              label: t('reports:toReceive.pharmacyShiftReturned'),
              value: data.totalReturned,
            },
            {
              id: 'waiting',
              label: t('reports:toReceive.pharmacyShiftWaiting'),
              value: data.waitingCount,
            },
          ]}
        />
        {data.note ? <BodyText>{data.note}</BodyText> : null}
        <OfficeSection title={t('reports:office.dispensingReturns')}>
          <DataTable
            office
            rows={data.products}
            columns={[
              {
                key: 'name',
                header: t('reports:toReceive.pharmacyShiftColProduct'),
                render: (row) => row.productName,
              },
              {
                key: 'given',
                header: t('reports:toReceive.pharmacyShiftGiven'),
                render: (row) =>
                  `${row.givenOut} ${t(`reports:toReceive.units.${row.unitName.toLowerCase()}`, { defaultValue: row.unitName })}`,
              },
              {
                key: 'returned',
                header: t('reports:toReceive.pharmacyShiftReturned'),
                render: (row) =>
                  `${row.takenBack} ${t(`reports:toReceive.units.${row.unitName.toLowerCase()}`, { defaultValue: row.unitName })}`,
              },
            ]}
            empty={
              <HelpText>
                {t('reports:toReceive.pharmacyShiftNoDispenses')}
              </HelpText>
            }
          />
        </OfficeSection>
        <OfficeSection title={t('reports:toReceive.pharmacyShiftWaiting')}>
          <DataTable
            office
            rows={data.waiting}
            columns={[
              {
                key: 'bill',
                header: t('reports:debts.detailVisit'),
                render: (row) => row.visitNumber,
              },
              {
                key: 'patient',
                header: t('reports:overview.colPatient'),
                render: (row) => row.patientName,
              },
              {
                key: 'waiting',
                header: t('reports:toReceive.pharmacyShiftWaiting'),
                render: (row) => row.drugsToGive,
              },
            ]}
            empty={
              <HelpText>
                {t('reports:toReceive.pharmacyShiftNoWaiting')}
              </HelpText>
            }
          />
        </OfficeSection>
      </div>
    </Popup>
  )
}
