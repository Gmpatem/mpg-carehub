import { Button } from '@/components/ui/button'
import { Popup } from '@/components/shared/Popup'
import { BodyText } from '@/components/shared/Text'

export function CountIsLowerDialog({
  open,
  onOpenChange,
  title,
  lines,
  body,
  goBackLabel,
  continueLabel,
  onContinue,
  danger = false,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  lines: readonly string[]
  body: string
  goBackLabel: string
  continueLabel: string
  onContinue: () => void
  danger?: boolean
}) {
  return (
    <Popup
      open={open}
      title={title}
      closeLabel={goBackLabel}
      onClose={() => onOpenChange(false)}
      footer={
        <>
          <Button
            type="button"
            variant="other"
            onClick={() => onOpenChange(false)}
          >
            {goBackLabel}
          </Button>
          <Button
            type="button"
            variant={danger ? 'danger' : 'main'}
            onClick={onContinue}
          >
            {continueLabel}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          {lines.map((line) => (
            <BodyText key={line} className="font-semibold">
              {line}
            </BodyText>
          ))}
        </div>
        <BodyText>{body}</BodyText>
      </div>
    </Popup>
  )
}
