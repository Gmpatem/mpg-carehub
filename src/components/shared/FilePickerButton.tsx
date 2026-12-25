import { useRef } from 'react'
import { Button } from '@/components/ui/button'

export interface FilePickerButtonProps {
  label: string
  accept?: string
  disabled?: boolean
  onFileSelected: (file: File) => void
}

export function FilePickerButton({
  label,
  accept,
  disabled = false,
  onFileSelected,
}: FilePickerButtonProps) {
  const inputRef = useRef<HTMLInputElement>(null)

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) {
            onFileSelected(file)
          }
        }}
      />
      <Button
        type="button"
        variant="other"
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
      >
        {label}
      </Button>
    </>
  )
}
