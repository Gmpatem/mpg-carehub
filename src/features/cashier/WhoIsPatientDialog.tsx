import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Choice, type ChoiceOption } from '@/components/shared/Choice'
import { Field } from '@/components/shared/Field'
import { FieldGroup } from '@/components/shared/FieldGroup'
import { BodyText, HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Separator } from '@/components/ui/separator'
import { searchPatients } from '@/db/patients'
import type { PatientRecord } from '@/db/types'
import { useSubmitLock } from '@/lib/useSubmitLock'

export function WhoIsPatientDialog({
  open,
  onOpenChange,
  hospitalCode,
  excludePatientId,
  onPickExisting,
  onRegisterNew,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  hospitalCode: string
  excludePatientId?: string | null
  onPickExisting: (patientId: string) => Promise<void>
  onRegisterNew: (input: {
    fullName: string
    phone: string | null
    sex: 'female' | 'male' | 'unknown'
  }) => Promise<void>
}) {
  const { t } = useTranslation(['cashier', 'common'])
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<PatientRecord[]>([])
  const [newName, setNewName] = useState('')
  const [newPhone, setNewPhone] = useState('')
  const [newSex, setNewSex] = useState<'female' | 'male' | 'unknown'>('female')
  const { submitting, runLocked } = useSubmitLock()

  useEffect(() => {
    if (!open || !query.trim()) {
      setHits([])
      return
    }
    let cancelled = false
    const timer = window.setTimeout(() => {
      void searchPatients(hospitalCode, query, 8).then((rows) => {
        if (!cancelled) {
          setHits(
            rows.filter(
              (r) => !r.is_unknown_patient && r.id !== excludePatientId,
            ),
          )
        }
      })
    }, 80)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [open, hospitalCode, query, excludePatientId])

  const sexOptions = useMemo<ChoiceOption<'female' | 'male' | 'unknown'>[]>(
    () => [
      { value: 'female', label: t('cashier:bill.sexFemale') },
      { value: 'male', label: t('cashier:bill.sexMale') },
      { value: 'unknown', label: t('cashier:bill.sexUnknown') },
    ],
    [t],
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('cashier:bill.whoIsPatientTitle')}</DialogTitle>
          <DialogDescription>
            {t('cashier:bill.whoIsPatientBody')}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <Field
            label={t('cashier:columns.patient')}
            placeholder={t('cashier:bill.searchPatientPlaceholder')}
            autoFocus
            value={query}
            onChange={setQuery}
          />

          {hits.length > 0 ? (
            <div className="flex flex-col gap-2">
              {hits.map((pt) => (
                <div
                  key={pt.id}
                  className="flex items-center justify-between gap-2"
                >
                  <div>
                    <BodyText weight="bold">{pt.full_name}</BodyText>
                    <HelpText>
                      {[pt.patient_number, pt.phone]
                        .filter(Boolean)
                        .join(' · ')}
                    </HelpText>
                  </div>
                  <Button
                    type="button"
                    variant="other"
                    size="sm"
                    disabled={submitting}
                    onClick={() => {
                      void runLocked(async () => {
                        await onPickExisting(pt.id)
                      })
                    }}
                  >
                    {t('cashier:bill.moveToPatient')}
                  </Button>
                </div>
              ))}
            </div>
          ) : null}

          <Separator />

          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault()
              if (!newName.trim()) return
              void runLocked(async () => {
                await onRegisterNew({
                  fullName: newName.trim(),
                  phone: newPhone.trim() || null,
                  sex: newSex,
                })
              })
            }}
          >
            <Field
              label={t('cashier:bill.registerNewNameLabel')}
              maxLength={200}
              value={newName}
              onChange={setNewName}
            />
            <Field
              label={t('cashier:bill.registerNewPhoneLabel')}
              type="tel"
              maxLength={40}
              value={newPhone}
              onChange={setNewPhone}
            />
            <FieldGroup label={t('cashier:bill.registerNewSexLabel')}>
              <Choice
                ariaLabel={t('cashier:bill.registerNewSexLabel')}
                options={sexOptions}
                value={newSex}
                onChange={setNewSex}
              />
            </FieldGroup>
            <DialogFooter>
              <Button
                type="button"
                variant="other"
                onClick={() => onOpenChange(false)}
              >
                {t('common:actions.cancel')}
              </Button>
              <Button
                type="submit"
                variant="main"
                disabled={!newName.trim()}
                loading={submitting}
              >
                {t('cashier:bill.registerNewAndMove')}
              </Button>
            </DialogFooter>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  )
}
