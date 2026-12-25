import { useTranslation } from 'react-i18next'
import { Choice } from '@/components/shared/Choice'
import { Notice } from '@/components/shared/Notice'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { setAppLanguage, type AppLanguage } from '@/i18n'
import { signOutStaffFromComputer } from '@/sync/auth'

export interface PersonMenuDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  hospitalCode: string
  staff: {
    staffId: string
    username: string
    fullName: string
    roles: string[]
  }
  deviceName: string
  unsentCount: number
  online: boolean
  onChangePin: () => void
  onChangePassword: () => void
  onLock: () => void
  onSignedOut: () => void
}

export function PersonMenuDialog({
  open,
  onOpenChange,
  hospitalCode,
  staff,
  deviceName,
  unsentCount,
  onChangePin,
  onChangePassword,
  onLock,
  onSignedOut,
}: PersonMenuDialogProps) {
  const { t, i18n } = useTranslation(['auth', 'common'])
  const currentLang: AppLanguage = i18n.language.startsWith('fr') ? 'fr' : 'en'

  const rolesLabel = staff.roles
    .map((r) => t(`auth:roles.${r}`, { defaultValue: r }))
    .join(', ')

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{staff.fullName}</DialogTitle>
          <DialogDescription>
            {t('auth:personWorkingOn', {
              roles: rolesLabel,
              device: deviceName,
            })}
          </DialogDescription>
        </DialogHeader>

        {unsentCount > 0 ? (
          <Notice
            tone="warn"
            title={t('auth:unsentChangesWarn', { count: unsentCount })}
            body={t('auth:unsentChangesBody')}
          />
        ) : null}

        <div className="flex flex-col gap-2">
          <Button
            type="button"
            variant="other"
            onClick={() => {
              onOpenChange(false)
              onChangePin()
            }}
          >
            {t('auth:changePin')}
          </Button>

          <Button
            type="button"
            variant="other"
            onClick={() => {
              onOpenChange(false)
              onChangePassword()
            }}
          >
            {t('auth:changePassword')}
          </Button>

          <Button
            type="button"
            variant="other"
            disabled={unsentCount > 0}
            onClick={async () => {
              const res = await signOutStaffFromComputer(
                hospitalCode,
                staff.staffId,
              )
              if (res.status === 'ok') {
                onOpenChange(false)
                onSignedOut()
              }
            }}
          >
            {t('auth:signOutComputer')}
          </Button>
        </div>

        <Choice<AppLanguage>
          ariaLabel={t('common:shell.languageLabel')}
          value={currentLang}
          equalWidth
          onChange={(lang) => {
            void setAppLanguage(lang)
          }}
          options={[
            { value: 'en', label: t('common:shell.english') },
            { value: 'fr', label: t('common:shell.french') },
          ]}
        />

        <DialogFooter>
          <Button
            type="button"
            variant="other"
            shortcut="Esc"
            onClick={() => onOpenChange(false)}
          >
            {t('common:actions.close')}
          </Button>
          <Button
            type="button"
            variant={unsentCount > 0 ? 'main' : 'other'}
            onClick={() => {
              onOpenChange(false)
              onLock()
            }}
          >
            {t('common:shell.lock')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
