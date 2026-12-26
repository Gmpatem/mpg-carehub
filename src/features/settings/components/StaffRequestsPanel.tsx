import { useTranslation } from 'react-i18next'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { SectionCard } from '@/components/shared/SectionCard'
import { YesCard } from '@/components/shared/YesCard'
import { Button } from '@/components/ui/button'
import { BodyText, HelpText } from '@/components/shared/Text'
import { useStaffRequestsPanelData } from '@/db/officeDecisions'
import type { StaffRequestRecord } from '@/db/types'
import { formatDateTime } from '@/lib/format'
import { staffRequestText, staffRolesText } from '@/lib/staffRequestText'
import { useSubmitLock } from '@/lib/useSubmitLock'
import {
  approveStaffRequestOp,
  keepStaffRequestOp,
  refuseStaffRequestOp,
  undoStaffRequestOp,
} from '@/sync/officeDecisionsOps'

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
  const { t, i18n } = useTranslation(['settings', 'auth'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const { submitting, runLocked } = useSubmitLock()
  const isDirector = activeRoles.includes('admin')

  const data = useStaffRequestsPanelData(hospitalCode, clinicId, activeStaffId)

  if (!data) return null
  const showWaiting = isDirector && data.waiting.length > 0
  const showAway = isDirector && data.away.length > 0
  const showApproved = data.approvedForMe.length > 0
  if (!showWaiting && !showAway && !showApproved) return null

  return (
    <div className="flex flex-col gap-4">
      {showWaiting ? (
        <SectionCard title={t('settings:staffRequests.waitingHeading')}>
          <div className="flex flex-col gap-2">
            {data.waiting.map((req) => (
              <YesCard
                key={req.id}
                title={staffRequestText(t, req, 'askTitle')}
                meta={t('settings:staffRequests.askedBy', {
                  name: data.staffById.get(req.asked_by) ?? '—',
                  when: formatDateTime(req.asked_at, lang, timeZone),
                })}
                yesLabel={t('settings:staffRequests.yes')}
                noLabel={t('settings:staffRequests.no')}
                disabled={submitting}
                onYes={() => {
                  void runLocked(async () => {
                    await approveStaffRequestOp({
                      hospitalCode,
                      clinicId,
                      requestId: req.id,
                      staffId: activeStaffId,
                    })
                    appFeedback.showToast({
                      tone: 'ok',
                      message:
                        req.action === 'set_roles' ||
                        req.action === 'deactivate'
                          ? t('settings:staffRequests.approvedDoneToast')
                          : t('settings:staffRequests.approvedToast', {
                              name: req.full_name,
                            }),
                    })
                  })
                }}
                onNo={() => {
                  void runLocked(async () => {
                    await refuseStaffRequestOp({
                      hospitalCode,
                      clinicId,
                      requestId: req.id,
                      staffId: activeStaffId,
                    })
                    appFeedback.showToast({
                      tone: 'info',
                      message: t('settings:staffRequests.refusedToast'),
                    })
                  })
                }}
              />
            ))}
          </div>
        </SectionCard>
      ) : null}

      {showAway ? (
        <SectionCard title={t('settings:staffRequests.awayHeading')}>
          <div className="flex flex-col gap-2">
            {data.away.map((req) => (
              <YesCard
                key={req.id}
                title={staffRequestText(t, req, 'awayTitle')}
                meta={t('settings:staffRequests.addedAwayBy', {
                  name: data.staffById.get(req.asked_by) ?? '—',
                  when: formatDateTime(req.asked_at, lang, timeZone),
                })}
                yesLabel={t('settings:staffRequests.keep')}
                noLabel={t('settings:staffRequests.undo')}
                disabled={submitting}
                onYes={() => {
                  void runLocked(async () => {
                    await keepStaffRequestOp({
                      hospitalCode,
                      clinicId,
                      requestId: req.id,
                      staffId: activeStaffId,
                    })
                    appFeedback.showToast({
                      tone: 'ok',
                      message: t('settings:staffRequests.keptToast'),
                    })
                  })
                }}
                onNo={() => {
                  void runLocked(async () => {
                    await undoStaffRequestOp({
                      hospitalCode,
                      clinicId,
                      requestId: req.id,
                      staffId: activeStaffId,
                    })
                    appFeedback.showToast({
                      tone: 'info',
                      message: t(
                        `settings:staffRequests.undoneToastFor.${req.action}`,
                        { name: req.full_name },
                      ),
                    })
                  })
                }}
              />
            ))}
          </div>
        </SectionCard>
      ) : null}

      {showApproved ? (
        <SectionCard title={t('settings:staffRequests.approvedHeading')}>
          <div className="flex flex-col gap-2">
            {data.approvedForMe.map((req) => (
              <div
                key={req.id}
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <div className="flex flex-col gap-0.5">
                  <BodyText weight="semibold">{req.full_name}</BodyText>
                  <HelpText>{staffRolesText(t, req)}</HelpText>
                </div>
                <Button
                  type="button"
                  variant="main"
                  size="sm"
                  onClick={() => onFulfillApprovedRequest(req)}
                >
                  {t('settings:staffRequests.givePassword')}
                </Button>
              </div>
            ))}
          </div>
        </SectionCard>
      ) : null}
    </div>
  )
}
