import { Popup } from '@/components/shared/Popup'
import { Notice } from '@/components/shared/Notice'
import { BodyText, FactRow } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'

/** A focused office decision. Its caller supplies every word and action. */
export function OfficeDecisionPopup(props: {
  title: string
  subtitle: string
  name: string
  fields: readonly { label: string; value: string }[]
  notice: string
  error?: string
  positive: string
  negative: string
  cancel: string
  closeLabel: string
  busy: boolean
  onPositive: () => void
  onNegative: () => void
  onClose: () => void
}) {
  return (
    <Popup
      open
      size="edit"
      title={props.title}
      subtitle={props.subtitle}
      closeLabel={props.closeLabel}
      onClose={props.onClose}
      footerStart={
        <Button variant="other" disabled={props.busy} onClick={props.onClose}>
          {props.cancel}
        </Button>
      }
      footer={
        <>
          <Button
            variant="other"
            disabled={props.busy}
            onClick={props.onNegative}
          >
            {props.negative}
          </Button>
          <Button
            variant="main"
            loading={props.busy}
            onClick={props.onPositive}
          >
            {props.positive}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <BodyText weight="bold">{props.name}</BodyText>
        {props.fields.map((field) => (
          <FactRow key={field.label} label={field.label} value={field.value} />
        ))}
        <Notice tone="warn" title={props.notice} />
        {props.error ? <Notice tone="bad" title={props.error} /> : null}
      </div>
    </Popup>
  )
}
