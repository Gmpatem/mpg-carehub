import { appFeedback } from '@/components/shared/FeedbackHost'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DataTable } from '@/components/shared/DataTable'
import { OfficeSection } from '@/components/shared/OfficeSection'
import { OfficeNote } from '@/components/shared/OfficeNote'
import { OfficeDecisionPopup } from '@/components/shared/OfficeDecisionPopup'
import { BodyText, HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import { useStaffRequestsPanelData } from '@/db/officeDecisions'
import type { StaffRequestRecord } from '@/db/types'
import { formatDateTime } from '@/lib/format'
import {
  staffRequestText,
  staffRolesText,
  staffDecisionWords,
  staffDecisionToast,
} from '@/lib/staffRequestText'
import { useStaffDecision } from '@/sync/useStaffDecision'

export interface StaffRequestsPanelProps {
  hospitalCode: string
  clinicId: string
  timeZone?: string | null
  activeStaffId: string
  activeRoles: readonly string[]
  onFulfillApprovedRequest: (req: StaffRequestRecord) => void
}

export function StaffRequestsPanel({
  hospitalCode,
  clinicId,
  timeZone,
  activeStaffId,
  activeRoles,
  onFulfillApprovedRequest,
}: StaffRequestsPanelProps) {
  const { t, i18n } = useTranslation(['settings', 'auth', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const data = useStaffRequestsPanelData(hospitalCode, clinicId, activeStaffId)
  const [reviewId, setReviewId] = useState<string | null>(null)
  const decision = useStaffDecision(
    hospitalCode,
    clinicId,
    activeStaffId,
    (request, positive) => {
      appFeedback.showToast({
        tone: 'ok',
        message: staffDecisionToast(t, request, positive),
      })
      setReviewId(null)
    },
  )
  if (!data) return null
  const director = activeRoles.includes('admin')
  const selected = [...data.waiting, ...data.away].find(
    (row) => row.id === reviewId,
  )
  const table = (rows: StaffRequestRecord[], away: boolean) => (
    <OfficeSection
      card
      title={t(
        away
          ? 'settings:staffRequests.awayHeading'
          : 'settings:staffRequests.waitingHeading',
      )}
    >
      <DataTable
        office
        rows={rows}
        onRowOpen={(row) => setReviewId(row.id)}
        empty={<HelpText>{t('settings:staffRequests.empty')}</HelpText>}
        columns={[
          {
            key: 'name',
            header: t('settings:staff.colName'),
            render: (row) => (
              <div>
                <BodyText weight="bold">{row.full_name}</BodyText>
                <HelpText>
                  {staffRequestText(t, row, away ? 'awayTitle' : 'askTitle')}
                </HelpText>
              </div>
            ),
          },
          {
            key: 'role',
            header: t('settings:staff.colRoles'),
            render: (row) => staffRolesText(t, row),
          },
          {
            key: 'by',
            header: t('settings:director.requestedBy'),
            render: (row) =>
              data.staffById.get(
                away ? (row.decided_by ?? row.asked_by) : row.asked_by,
              ) ?? 'â€”',
          },
          {
            key: 'at',
            header: t('settings:director.date'),
            render: (row) =>
              formatDateTime(
                away ? (row.decided_at ?? row.asked_at) : row.asked_at,
                lang,
                timeZone,
              ),
          },
          {
            key: 'action',
            header: '',
            align: 'right',
            render: (row) => (
              <Button variant="link" onClick={() => setReviewId(row.id)}>
                {t(
                  away
                    ? 'settings:director.reviewDecision'
                    : 'settings:director.reviewRequest',
                )}
              </Button>
            ),
          },
        ]}
      />
      <OfficeNote>
        {t(
          away
            ? 'settings:director.awayHelp'
            : 'settings:director.provisioningHelp',
        )}
      </OfficeNote>
    </OfficeSection>
  )
  return (
    <div className="flex flex-col gap-4">
      {director ? (
        <>
          {table(data.waiting, false)}
          {table(data.away, true)}
        </>
      ) : null}
      {data.approvedForMe.length ? (
        <OfficeSection card title={t('settings:staffRequests.approvedHeading')}>
          {data.approvedForMe.map((req) => (
            <div
              key={req.id}
              className="flex flex-wrap items-center justify-between gap-2"
            >
              <div>
                <BodyText weight="semibold">{req.full_name}</BodyText>
                <HelpText>{staffRolesText(t, req)}</HelpText>
              </div>
              <Button
                variant="main"
                size="sm"
                onClick={() => onFulfillApprovedRequest(req)}
              >
                {t('settings:staffRequests.givePassword')}
              </Button>
            </div>
          ))}
        </OfficeSection>
      ) : null}
      {selected ? (
        <OfficeDecisionPopup
          key={selected.id}
          {...staffDecisionWords(
            t,
            selected,
            data.staffById.get(
              selected.status === 'approved_away'
                ? (selected.decided_by ?? selected.asked_by)
                : selected.asked_by,
            ) ?? 'â€”',
            formatDateTime(
              selected.status === 'approved_away'
                ? (selected.decided_at ?? selected.asked_at)
                : selected.asked_at,
              lang,
              timeZone,
            ),
          )}
          busy={decision.submitting}
          error={decision.failed ? t('settings:office.saveFailed') : undefined}
          onClose={() => {
            if (!decision.submitting) {
              decision.clearFailure()
              setReviewId(null)
            }
          }}
          onPositive={() => decision.decide(selected, true)}
          onNegative={() => decision.decide(selected, false)}
        />
      ) : null}
    </div>
  )
}
