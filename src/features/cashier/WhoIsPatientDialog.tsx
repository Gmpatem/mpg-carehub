import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { RowList, RowListItem } from '@/components/shared/RowList'
import { Segment } from '@/components/shared/Segment'
import {
  WsFieldLabel,
  WsSearchInput,
  WsText,
  WsTextInput,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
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
  const [tab, setTab] = useState<'existing' | 'new'>('existing')
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<PatientRecord[]>([])
  const [selectedId, setSelectedId] = useState('')
  const [newName, setNewName] = useState('')
  const [newPhone, setNewPhone] = useState('')
  const [newSex, setNewSex] = useState<'female' | 'male' | 'unknown' | ''>('')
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

  return (
    <Popup
      open={open}
      size="md"
      title={t('cashier:bill.whoIsPatientTitle')}
      subtitle={t('cashier:bill.whoIsPatientBody')}
      closeLabel={t('common:actions.close')}
      onClose={() => onOpenChange(false)}
      footer={
        <>
          <Button
            type="button"
            variant="other"
            onClick={() => onOpenChange(false)}
          >
            {t('common:actions.cancel')}
          </Button>
          {tab === 'existing' ? (
            <Button
              type="button"
              variant="main"
              disabled={!selectedId}
              loading={submitting}
              onClick={() => {
                if (!selectedId) return
                void runLocked(() => onPickExisting(selectedId))
              }}
            >
              {t('cashier:ws.linkPatient')}
            </Button>
          ) : (
            <Button
              type="button"
              variant="main"
              disabled={!newName.trim()}
              loading={submitting}
              onClick={() => {
                if (!newName.trim()) return
                void runLocked(() =>
                  onRegisterNew({
                    fullName: newName.trim(),
                    phone: newPhone.trim() || null,
                    sex: newSex || 'unknown',
                  }),
                )
              }}
            >
              {t('cashier:bill.registerNewAndMove')}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Segment<'existing' | 'new'>
          ariaLabel={t('cashier:bill.whoIsPatientTitle')}
          value={tab}
          onChange={setTab}
          options={[
            { value: 'existing', label: t('cashier:ws.findExisting') },
            { value: 'new', label: t('cashier:ws.registerNew') },
          ]}
        />

        {tab === 'existing' ? (
          <div className="flex flex-col gap-2">
            <WsSearchInput
              value={query}
              ariaLabel={t('cashier:bill.searchPatientPlaceholder')}
              placeholder={t('cashier:bill.searchPatientPlaceholder')}
              onChange={setQuery}
              onClear={() => setQuery('')}
              active
            />
            {hits.length > 0 ? (
              <RowList ariaLabel={t('cashier:columns.patient')}>
                {hits.map((pt) => (
                  <RowListItem
                    key={pt.id}
                    selected={selectedId === pt.id}
                    onClick={() => setSelectedId(pt.id)}
                  >
                    <div className="min-w-0 flex-1 flex flex-col">
                      <WsText size="item" weight="semibold" truncate>
                        {pt.full_name}
                      </WsText>
                      <WsText size="label" tone="quiet">
                        {[pt.patient_number, pt.phone]
                          .filter(Boolean)
                          .join(' · ')}
                      </WsText>
                    </div>
                  </RowListItem>
                ))}
              </RowList>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <WsFieldLabel>
                {t('cashier:bill.registerNewNameLabel')}
              </WsFieldLabel>
              <WsTextInput
                ariaLabel={t('cashier:bill.registerNewNameLabel')}
                maxLength={200}
                value={newName}
                onChange={setNewName}
              />
            </div>
            <div className="flex flex-col gap-1">
              <WsFieldLabel>
                {t('cashier:bill.registerNewPhoneLabel')}
              </WsFieldLabel>
              <WsTextInput
                type="tel"
                ariaLabel={t('cashier:bill.registerNewPhoneLabel')}
                maxLength={40}
                value={newPhone}
                onChange={setNewPhone}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <WsFieldLabel>
                {t('cashier:bill.registerNewSexLabel')}
              </WsFieldLabel>
              <Segment<'female' | 'male' | 'unknown'>
                ariaLabel={t('cashier:bill.registerNewSexLabel')}
                value={(newSex || 'unknown') as 'female' | 'male' | 'unknown'}
                onChange={setNewSex}
                options={[
                  { value: 'female', label: t('cashier:bill.sexFemale') },
                  { value: 'male', label: t('cashier:bill.sexMale') },
                  { value: 'unknown', label: t('cashier:bill.sexUnknown') },
                ]}
              />
            </div>
          </div>
        )}
      </div>
    </Popup>
  )
}
