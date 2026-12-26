import { useTranslation } from 'react-i18next'
import { WorkspacePanel } from '@/components/shared/Workspace'
import { ActionLink, PanelTitle } from '@/components/shared/WorkspaceParts'

export interface PaymentPanelFrameProps {
  /** Back to the step before, where the panels do not stand side by side. */
  back?: { label: string; onClick: () => void }
  className?: string
}

/** The third panel of the cashier page; what it shows depends on the bill. */
export function PaymentPanelFrame({
  back,
  className,
  title,
  foot,
  children,
}: PaymentPanelFrameProps & {
  title?: string
  foot?: React.ReactNode
  children: React.ReactNode
}) {
  const { t } = useTranslation('cashier')
  return (
    <WorkspacePanel
      slot="ws-pay"
      ariaLabel={t('cashier:ws.receivePayment')}
      className={className}
      headClassName="flex min-h-panel-head flex-col justify-center px-5 py-2"
      bodyClassName="flex flex-col gap-4 p-5"
      footClassName="flex flex-col items-center gap-2 px-5 py-4 [&>button.w-full]:max-w-full"
      head={
        <div className="flex items-center justify-between gap-2">
          <PanelTitle>{title ?? t('cashier:ws.receivePayment')}</PanelTitle>
          {back ? (
            <ActionLink onClick={back.onClick}>{back.label}</ActionLink>
          ) : null}
        </div>
      }
      foot={foot}
    >
      {children}
    </WorkspacePanel>
  )
}
