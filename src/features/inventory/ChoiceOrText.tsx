import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  WsFieldBox,
  WsPlainSelect,
  WsTextInput,
} from '@/components/shared/WorkspaceParts'
import { capital } from '@/features/inventory/stockWords'

const OTHER = '__other__'
const NONE = '__none__'

/** A list of usual words; "Other" turns it into a field to type in. */
export function ChoiceOrText({
  label,
  value,
  options,
  error,
  maxLength,
  optional = false,
  onChange,
}: {
  label: string
  value: string
  options: readonly string[]
  error?: string
  maxLength: number
  /** Adds a line to choose nothing. */
  optional?: boolean
  onChange: (value: string) => void
}) {
  const { t } = useTranslation('inventory')
  const [typing, setTyping] = useState(false)
  // Usual words are shown in the language of the person, and saved as they are.
  const inWords = (word: string) =>
    capital(
      t(`newProduct.words.${word.toLowerCase()}` as 'newProduct.words.box', {
        defaultValue: word,
      }),
    )
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
  const known = options.find((o) => same(o, value))
  const all = known || !value ? options : [value, ...options]
  return (
    <WsFieldBox flat label={label} error={error}>
      {typing ? (
        <WsTextInput
          flat
          autoFocus
          ariaLabel={label}
          value={value}
          maxLength={maxLength}
          invalid={Boolean(error)}
          onChange={onChange}
        />
      ) : (
        <WsPlainSelect
          flat
          ariaLabel={label}
          placeholder={t('choose')}
          invalid={Boolean(error)}
          value={known ?? value}
          options={[
            ...(optional ? [{ value: NONE, label: t('none') }] : []),
            ...all.map((o) => ({ value: o, label: inWords(o) })),
            { value: OTHER, label: t('otherWord') },
          ]}
          onChange={(next) => {
            if (next === OTHER) {
              setTyping(true)
              onChange('')
            } else {
              onChange(next === NONE ? '' : next)
            }
          }}
        />
      )}
    </WsFieldBox>
  )
}
