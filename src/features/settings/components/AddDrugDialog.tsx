import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type ChoiceOption } from '@/components/shared/Choice'
import { Field } from '@/components/shared/Field'
import { InlineSelect } from '@/components/shared/InlineControls'
import { FieldGroup } from '@/components/shared/FieldGroup'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { saveProductOp } from '@/features/settings/catalogHelpers'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { smallestUnitForForm } from '@/rules/drugs'

type AddDrugFormCode =
  'tablet' | 'capsule' | 'syrup' | 'injection' | 'cream' | 'other'

export interface AddDrugDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  hospitalCode: string
  clinicId: string
  staffId?: string
  onAdded?: (productId: string) => void
}

export function AddDrugDialog({
  open,
  onOpenChange,
  hospitalCode,
  clinicId,
  staffId,
  onAdded,
}: AddDrugDialogProps) {
  const { t } = useTranslation(['settings', 'common'])
  const [name, setName] = useState('')
  const [strength, setStrength] = useState('')
  const [form, setForm] = useState<AddDrugFormCode>('tablet')
  const [nameError, setNameError] = useState<string | undefined>()
  const nameRef = useRef<HTMLInputElement>(null)
  const { submitting, runLocked } = useSubmitLock()

  const resetForm = () => {
    setName('')
    setStrength('')
    setForm('tablet')
    setNameError(undefined)
  }

  const formOptions: ChoiceOption<AddDrugFormCode>[] = [
    { value: 'tablet', label: t('settings:forms.tablet') },
    { value: 'capsule', label: t('settings:forms.capsule') },
    { value: 'syrup', label: t('settings:forms.syrup') },
    { value: 'injection', label: t('settings:forms.injection') },
    { value: 'cream', label: t('settings:forms.cream') },
    { value: 'other', label: t('settings:forms.other') },
  ]

  const handleSubmit = () => {
    const trimmedName = name.trim()
    if (!trimmedName) {
      setNameError(t('settings:drugs.nameRequired'))
      nameRef.current?.focus()
      return
    }
    setNameError(undefined)
    void runLocked(async () => {
      const productId = crypto.randomUUID()
      const unitId = crypto.randomUUID()
      const unitCode = smallestUnitForForm(form === 'other' ? 'piece' : form)
      await saveProductOp({
        hospitalCode,
        clinicId,
        staffId,
        payload: {
          id: productId,
          name: trimmedName,
          strength: strength.trim() || null,
          form: form === 'other' ? 'piece' : form,
          category: 'medicine',
          smallest_unit_name: unitCode,
          low_stock_level: 0,
          active: true,
          units: [
            {
              id: unitId,
              name: unitCode,
              size: 1,
              selling_price: null,
              active: true,
            },
          ],
        },
      })
      resetForm()
      onOpenChange(false)
      onAdded?.(productId)
    })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) resetForm()
        onOpenChange(nextOpen)
      }}
    >
      <DialogContent office closeLabel={t('common:actions.closeDialog')}>
        <DialogHeader>
          <DialogTitle>{t('settings:drugs.dialogAddTitle')}</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            handleSubmit()
          }}
        >
          <Field
            label={t('settings:drugs.nameLabel')}
            inputRef={nameRef}
            autoFocus
            maxLength={200}
            value={name}
            error={nameError}
            onChange={(val) => {
              setName(val)
              setNameError(undefined)
            }}
          />
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field
              label={t('settings:drugs.strengthLabel')}
              maxLength={80}
              value={strength}
              onChange={setStrength}
            />
            <FieldGroup label={t('settings:drugs.formLabel')}>
              <InlineSelect
                ariaLabel={t('settings:drugs.formLabel')}
                options={formOptions}
                value={form}
                onChange={(value) => setForm(value as AddDrugFormCode)}
              />
            </FieldGroup>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="other"
              onClick={() => onOpenChange(false)}
            >
              {t('common:actions.cancel')}
            </Button>
            <Button type="submit" variant="main" loading={submitting}>
              {t('settings:drugs.addDrug')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
