import { useTranslation } from 'react-i18next'
import {
  SharedIcon,
  SubHeading,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import type { PharmacyHandover } from '@/db/pharmacy'
import { usePharmacyShiftLines } from '@/i18n/usePharmacyShiftLines'

/** Over the list until the person who starts has seen it. */
export function HandoverCard({
  handover,
  timeZone,
  onView,
}: {
  handover: PharmacyHandover
  timeZone: string | null
  onView: () => void
}) {
  const { t } = useTranslation(['pharmacy'])
  const lines = usePharmacyShiftLines(timeZone)
  const { shift } = handover
  return (
    <section className="flex flex-wrap items-center justify-between gap-4 p-5">
      <div className="flex min-w-0 flex-1 items-start gap-4">
        <SharedIcon name="users" tone="main" className="mt-0.5 h-5 w-5" />
        <div className="flex min-w-0 flex-col gap-2">
          <SubHeading size="section">{t('pharmacy:handover.title')}</SubHeading>
          <WsText size="item" tone="quiet" numeric>
            {[
              handover.pharmacistName,
              lines.dayOf(shift.closed_at),
              lines.timeOf(shift.closed_at),
            ].join(' · ')}
          </WsText>
          {shift.note ? (
            <WsText size="item" truncate>
              {shift.note
                .split(/\n+/)
                .map((line) => line.trim().replace(/\.$/, ''))
                .filter(Boolean)
                .join(' · ')}
            </WsText>
          ) : null}
        </div>
      </div>
      <Button type="button" variant="other" onClick={onView}>
        <SharedIcon name="file" />
        <span>{t('pharmacy:handover.view')}</span>
      </Button>
    </section>
  )
}
