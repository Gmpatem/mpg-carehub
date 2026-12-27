import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { ToneArea } from '@/components/shared/ToneArea'
import {
  SharedIcon,
  SubHeading,
  WsQuietBox,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { useClosedPharmacyShift, type PharmacyHandover } from '@/db/pharmacy'
import type { ClinicRecord } from '@/db/types'
import { ShiftReportPopup } from '@/features/pharmacy/ShiftReportPopup'
import { usePharmacyShiftLines } from '@/i18n/usePharmacyShiftLines'

/** What the last pharmacist left for the one who starts now. */
export function HandoverPopup({
  hospitalCode,
  clinic,
  handover,
  onContinue,
  onClose,
}: {
  hospitalCode: string
  clinic: ClinicRecord
  handover: PharmacyHandover
  /** Seen: the card goes away as well. */
  onContinue: () => void
  onClose: () => void
}) {
  const { t } = useTranslation(['pharmacy', 'common'])
  const lines = usePharmacyShiftLines(clinic.time_zone ?? null)
  const [reportOpen, setReportOpen] = useState(false)
  const { shift, pharmacistName, deviceLabel } = handover
  const closed = useClosedPharmacyShift(hospitalCode, shift.id)

  return (
    <>
      <Popup
        open
        size="handover"
        title={t('pharmacy:handover.title')}
        subtitle={[
          pharmacistName,
          deviceLabel,
          `${lines.dayOf(shift.closed_at)}, ${lines.timeOf(shift.closed_at)}`,
        ]
          .filter(Boolean)
          .join(' · ')}
        closeLabel={t('common:actions.close')}
        onClose={onClose}
        footerStart={
          <Button
            type="button"
            variant="other"
            className="min-w-46 justify-start"
            onClick={() => setReportOpen(true)}
          >
            <SharedIcon name="file" />
            <span>{t('pharmacy:shift.viewReport')}</span>
          </Button>
        }
        footer={
          <Button type="button" variant="main" onClick={onContinue}>
            {t('pharmacy:handover.continue')}
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <SubHeading>{t('pharmacy:shift.handoverNote')}</SubHeading>
          <WsQuietBox>
            <WsText
              size="item"
              tone={shift.note ? 'ink' : 'quiet'}
              className="block min-h-24 whitespace-pre-line"
            >
              {shift.note || t('pharmacy:shift.noNote')}
            </WsText>
          </WsQuietBox>
          <ToneArea tone="ok" compact>
            <div className="flex items-start gap-3">
              <SharedIcon name="check" tone="ok" className="mt-0.5" />
              <div className="flex flex-col gap-0.5">
                <WsText size="item" weight="bold" tone="ok">
                  {t('pharmacy:handover.reportAvailable')}
                </WsText>
                <WsText tone="ok">
                  {t('pharmacy:handover.reviewIfNeeded')}
                </WsText>
              </div>
            </div>
          </ToneArea>
        </div>
      </Popup>
      {reportOpen && closed ? (
        <ShiftReportPopup
          clinic={clinic}
          report={{
            pharmacistName,
            deviceLabel,
            periodFrom: shift.period_from,
            closedAt: shift.closed_at,
            rows: closed.rows,
            note: shift.note ?? '',
          }}
          onClose={() => setReportOpen(false)}
        />
      ) : null}
    </>
  )
}
