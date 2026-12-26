import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import { SectionCard } from '@/components/shared/SectionCard'
import { Status } from '@/components/shared/Status'
import { BodyText, HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { usePriceListsPanelData } from '@/db/officeDecisions'
import type { PriceListItem, PriceListRecord } from '@/db/types'
import { formatDateTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { FIRST_PRICE_NOTE } from '@/rules/notifications'
import { formatCountdownMmSs } from '@/rules/pinLockout'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { attemptPinUnlock } from '@/sync/auth'
import {
  confirmPriceListOp,
  enterPriceListOp,
  letPriceListCountOp,
  refusePriceListOp,
  takeBackPriceListOp,
} from '@/sync/officeDecisionsOps'

const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000

export interface PriceListsPanelProps {
  hospitalCode: string
  clinicId: string
  currency: string
  timeZone?: string | null
  activeStaffId: string
  activeRoles: readonly string[]
}

export function PriceListsPanel({
  hospitalCode,
  clinicId,
  currency,
  timeZone,
  activeStaffId,
  activeRoles,
}: PriceListsPanelProps) {
  const { t, i18n } = useTranslation(['settings', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const { submitting, runLocked } = useSubmitLock()

  const canDecide =
    activeRoles.includes('admin') ||
    activeRoles.includes('accountant') ||
    activeRoles.includes('treasurer')

  const data = usePriceListsPanelData(hospitalCode, clinicId, activeStaffId)

  const [enterOpen, setEnterOpen] = useState(false)
  const [note, setNote] = useState('')
  const [lines, setLines] = useState<
    Array<{ id: string; key: string; newPrice: string }>
  >([{ id: crypto.randomUUID(), key: '', newPrice: '' }])
  const [refuseTarget, setRefuseTarget] = useState<PriceListRecord | null>(null)
  const [refuseReason, setRefuseReason] = useState('')
  const [refuseError, setRefuseError] = useState('')

  const [pinTarget, setPinTarget] = useState<PriceListRecord | null>(null)
  const [pinStaffId, setPinStaffId] = useState('')
  const [pinCode, setPinCode] = useState('')
  const [pinError, setPinError] = useState('')

  const catalogChoices = useMemo(() => {
    if (!data) return []
    const prodById = new Map(data.products.map((p) => [p.id, p]))
    const out: Array<{
      key: string
      label: string
      targetType: 'service' | 'product_unit'
      targetId: string
      oldPrice: number | null
    }> = []
    for (const s of data.services) {
      out.push({
        key: `service:${s.id}`,
        label: s.name,
        targetType: 'service',
        targetId: s.id,
        oldPrice: s.price,
      })
    }
    for (const u of data.units) {
      const p = prodById.get(u.product_id)
      if (!p) continue
      const label = `${[p.name, p.strength].filter(Boolean).join(' ')} (${u.name})`
      out.push({
        key: `product_unit:${u.id}`,
        label,
        targetType: 'product_unit',
        targetId: u.id,
        oldPrice: u.selling_price,
      })
    }
    return out.sort((a, b) => a.label.localeCompare(b.label))
  }, [data])

  const catalogByKey = useMemo(
    () => new Map(catalogChoices.map((c) => [c.key, c])),
    [catalogChoices],
  )

  if (!data || !canDecide) return null

  const statusTone = (status: PriceListRecord['status']) =>
    status === 'confirmed' || status === 'one_person'
      ? 'ok'
      : status === 'refused'
        ? 'bad'
        : 'warn'

  const statusLabel = (status: PriceListRecord['status']) => {
    if (status === 'waiting') return t('settings:priceLists.waitingLabel')
    if (status === 'confirmed') return t('settings:priceLists.confirmedLabel')
    if (status === 'refused') return t('settings:priceLists.refusedLabel')
    if (status === 'taken_back') return t('settings:priceLists.takenBackLabel')
    if (status === 'unconfirmed')
      return t('settings:priceLists.unconfirmedLabel')
    return t('settings:priceLists.onePersonLabel')
  }

  const handleSaveList = () => {
    const items: PriceListItem[] = []
    for (const l of lines) {
      const choice = catalogByKey.get(l.key)
      const cleaned = l.newPrice.replace(/\D+/g, '')
      if (!choice || cleaned.length === 0) continue
      const num = Number(cleaned)
      if (!Number.isFinite(num) || num < 0 || num > 99_999_999) continue
      items.push({
        target_type: choice.targetType,
        target_id: choice.targetId,
        name: choice.label,
        old_price: choice.oldPrice,
        new_price: num,
      })
    }
    if (items.length === 0) return
    void runLocked(async () => {
      await enterPriceListOp({
        hospitalCode,
        clinicId,
        staffId: activeStaffId,
        items,
        note,
        isSoloOffice: data.isSoloOffice,
      })
      setEnterOpen(false)
      setNote('')
      setLines([{ id: crypto.randomUUID(), key: '', newPrice: '' }])
      const firstOnly = items.every((i) => i.old_price == null)
      appFeedback.showToast({
        tone: 'ok',
        message:
          firstOnly || data.isSoloOffice
            ? t('settings:priceLists.savedApplied')
            : t('settings:priceLists.savedWaiting'),
      })
    })
  }

  const formatPriceListNote = (rawNote: string | null) => {
    if (!rawNote) return t('settings:priceLists.heading')
    if (rawNote === 'Queued from product edit')
      return t('settings:priceLists.noteFromProductEdit')
    if (rawNote === 'Queued from service edit')
      return t('settings:priceLists.noteFromServiceEdit')
    if (rawNote === FIRST_PRICE_NOTE)
      return t('settings:priceLists.noteFirstPrice')
    if (rawNote === 'Cash handover setting change')
      return t('settings:priceLists.noteCashReceiverChange')
    return rawNote
  }

  const handleConfirmPin = () => {
    if (!pinTarget) return
    const candidate = data.localAuth.find((a) => a.staff_id === pinStaffId)
    if (!candidate) {
      setPinError(t('settings:priceLists.pinSamePerson'))
      return
    }
    if (candidate.staff_id === pinTarget.entered_by) {
      setPinError(t('settings:priceLists.pinSamePerson'))
      return
    }
    void runLocked(async () => {
      const outcome = await attemptPinUnlock(
        hospitalCode,
        candidate.staff_id,
        pinCode,
      )
      if (outcome.status === 'locked_out') {
        const remainingMs = Math.max(
          0,
          Date.parse(outcome.lockoutUntil) - Date.now(),
        )
        setPinError(
          t('settings:priceLists.pinLockedOut', {
            time: formatCountdownMmSs(remainingMs),
          }),
        )
        setPinCode('')
        return
      }
      if (outcome.status === 'wrong_pin') {
        setPinError(
          t('settings:priceLists.pinWrongTries', { count: outcome.triesLeft }),
        )
        setPinCode('')
        return
      }
      if (outcome.status !== 'ok') {
        setPinError(t('settings:priceLists.pinWrong'))
        setPinCode('')
        return
      }
      await confirmPriceListOp({
        hospitalCode,
        clinicId,
        priceListId: pinTarget.id,
        staffId: candidate.staff_id,
        maker: {
          staffId: candidate.staff_id,
          username: candidate.username,
          fullName: candidate.full_name,
        },
      })
      setPinTarget(null)
      setPinCode('')
      setPinError('')
      appFeedback.showToast({
        tone: 'ok',
        message: t('settings:priceLists.savedApplied'),
      })
    })
  }

  return (
    <>
      <SectionCard title={t('settings:priceLists.heading')}>
        <div className="flex flex-col gap-3">
          <div>
            <Button
              type="button"
              variant="main"
              onClick={() => setEnterOpen(true)}
            >
              {t('settings:priceLists.enterNew')}
            </Button>
          </div>

          {data.lists.length === 0 ? (
            <HelpText>{t('settings:priceLists.empty')}</HelpText>
          ) : (
            <div className="flex flex-col gap-3">
              {data.lists.slice(0, 12).map((pl) => {
                const isOwner = pl.entered_by === activeStaffId
                const enteredTimeIso = pl.server_entered_at ?? pl.entered_at
                const ageMs = Date.now() - Date.parse(enteredTimeIso)
                const canLetCount =
                  isOwner && pl.status === 'waiting' && ageMs >= THREE_DAYS_MS
                return (
                  <div key={pl.id} className="flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-col gap-0.5">
                        <BodyText weight="semibold">
                          {pl.kind === 'cash_receiver'
                            ? t('settings:priceLists.cashReceiverTitle')
                            : formatPriceListNote(pl.note)}
                        </BodyText>
                        <HelpText>
                          {t('settings:priceLists.enteredBy', {
                            name: data.staffById.get(pl.entered_by) ?? '—',
                            when: formatDateTime(pl.entered_at, lang, timeZone),
                          })}
                        </HelpText>
                      </div>
                      <Status
                        tone={statusTone(pl.status)}
                        label={statusLabel(pl.status)}
                      />
                    </div>

                    <div className="flex flex-col gap-1">
                      {pl.items.map((item, idx) => (
                        <HelpText key={`${pl.id}:${idx}`}>
                          {item.name ?? item.target_type}
                          {item.target_type !== 'cash_receiver'
                            ? `: ${
                                item.old_price != null
                                  ? formatMoney(item.old_price, currency, lang)
                                  : '—'
                              } → ${
                                item.new_price != null
                                  ? formatMoney(
                                      item.new_price,
                                      currency,
                                      lang,
                                      true,
                                    )
                                  : '—'
                              }${
                                item.old_size && item.new_size
                                  ? `, ${t('settings:priceLists.sizeChange', {
                                      before: item.old_size,
                                      after: item.new_size,
                                    })}`
                                  : ''
                              }`
                            : ''}
                        </HelpText>
                      ))}
                    </div>

                    {pl.decided_by && pl.status !== 'waiting' ? (
                      <HelpText>
                        {t('settings:priceLists.decidedBy', {
                          status: statusLabel(pl.status),
                          name: data.staffById.get(pl.decided_by) ?? '—',
                          when: pl.decided_at
                            ? formatDateTime(pl.decided_at, lang, timeZone)
                            : '—',
                        })}
                        {pl.decision_reason ? ` · ${pl.decision_reason}` : ''}
                      </HelpText>
                    ) : null}

                    {pl.status === 'waiting' ? (
                      <div className="flex flex-wrap items-center gap-2">
                        {!isOwner ? (
                          <>
                            <Button
                              type="button"
                              variant="main"
                              size="sm"
                              disabled={submitting}
                              onClick={() => {
                                void runLocked(async () => {
                                  await confirmPriceListOp({
                                    hospitalCode,
                                    clinicId,
                                    priceListId: pl.id,
                                    staffId: activeStaffId,
                                  })
                                  appFeedback.showToast({
                                    tone: 'ok',
                                    message: t(
                                      'settings:priceLists.savedApplied',
                                    ),
                                  })
                                })
                              }}
                            >
                              {t('settings:priceLists.confirm')}
                            </Button>
                            <Button
                              type="button"
                              variant="other"
                              size="sm"
                              onClick={() => {
                                setRefuseTarget(pl)
                                setRefuseReason('')
                                setRefuseError('')
                              }}
                            >
                              {t('settings:priceLists.refuse')}
                            </Button>
                          </>
                        ) : (
                          <>
                            <Button
                              type="button"
                              variant="other"
                              size="sm"
                              onClick={() => {
                                setPinTarget(pl)
                                setPinStaffId(data.localAuth[0]?.staff_id ?? '')
                                setPinCode('')
                                setPinError('')
                              }}
                            >
                              {t('settings:priceLists.confirmHerePin')}
                            </Button>
                            <Button
                              type="button"
                              variant="other"
                              size="sm"
                              disabled={submitting}
                              onClick={() => {
                                void runLocked(async () => {
                                  await takeBackPriceListOp({
                                    hospitalCode,
                                    clinicId,
                                    priceListId: pl.id,
                                    staffId: activeStaffId,
                                  })
                                  appFeedback.showToast({
                                    tone: 'info',
                                    message: t(
                                      'settings:priceLists.savedTakenBack',
                                    ),
                                  })
                                })
                              }}
                            >
                              {t('settings:priceLists.takeBack')}
                            </Button>
                            {canLetCount ? (
                              <Button
                                type="button"
                                variant="main"
                                size="sm"
                                disabled={submitting}
                                onClick={() => {
                                  void runLocked(async () => {
                                    await letPriceListCountOp({
                                      hospitalCode,
                                      clinicId,
                                      priceListId: pl.id,
                                      staffId: activeStaffId,
                                    })
                                    appFeedback.showToast({
                                      tone: 'ok',
                                      message: t(
                                        'settings:priceLists.savedApplied',
                                      ),
                                    })
                                  })
                                }}
                              >
                                {t('settings:priceLists.letCount')}
                              </Button>
                            ) : (
                              <HelpText>
                                {t('settings:priceLists.letCountHint')}
                              </HelpText>
                            )}
                          </>
                        )}
                      </div>
                    ) : null}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </SectionCard>

      <Dialog open={enterOpen} onOpenChange={setEnterOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{t('settings:priceLists.enterNew')}</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            {lines.map((line, idx) => (
              <div key={line.id} className="grid grid-cols-2 gap-2">
                <div className="flex flex-col gap-1">
                  <HelpText>{t('settings:priceLists.itemLabel')}</HelpText>
                  <Select
                    value={line.key}
                    onValueChange={(val) =>
                      setLines((prev) =>
                        prev.map((x, i) =>
                          i === idx ? { ...x, key: val } : x,
                        ),
                      )
                    }
                  >
                    <SelectTrigger>
                      <SelectValue
                        placeholder={t('settings:priceLists.itemLabel')}
                      />
                    </SelectTrigger>
                    <SelectContent>
                      {catalogChoices.map((c) => (
                        <SelectItem key={c.key} value={c.key}>
                          {c.label} (
                          {c.oldPrice != null
                            ? formatMoney(c.oldPrice, currency, lang)
                            : '—'}
                          )
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Field
                  label={t('settings:priceLists.newPriceLabel')}
                  type="number-formatted"
                  value={line.newPrice}
                  onChange={(val) =>
                    setLines((prev) =>
                      prev.map((x, i) =>
                        i === idx ? { ...x, newPrice: val } : x,
                      ),
                    )
                  }
                />
              </div>
            ))}
            <div>
              <Button
                type="button"
                variant="other"
                size="sm"
                onClick={() =>
                  setLines((prev) => [
                    ...prev,
                    { id: crypto.randomUUID(), key: '', newPrice: '' },
                  ])
                }
              >
                {t('settings:priceLists.addLine')}
              </Button>
            </div>
            <Field
              label={t('settings:priceLists.noteLabel')}
              placeholder={t('settings:priceLists.notePlaceholder')}
              value={note}
              onChange={setNote}
              maxLength={300}
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="other"
              onClick={() => setEnterOpen(false)}
            >
              {t('common:actions.cancel')}
            </Button>
            <Button
              type="button"
              variant="main"
              disabled={submitting}
              onClick={handleSaveList}
            >
              {data.isSoloOffice
                ? t('settings:priceLists.sendSolo')
                : t('settings:priceLists.sendForYes')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={refuseTarget !== null}
        onOpenChange={(o) => {
          if (!o) setRefuseTarget(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('settings:priceLists.refuse')}</DialogTitle>
          </DialogHeader>
          <Field
            label={t('settings:priceLists.refuseReasonLabel')}
            value={refuseReason}
            onChange={(val) => {
              setRefuseReason(val)
              setRefuseError('')
            }}
            error={refuseError}
            maxLength={240}
          />
          <DialogFooter>
            <Button
              type="button"
              variant="other"
              onClick={() => setRefuseTarget(null)}
            >
              {t('common:actions.cancel')}
            </Button>
            <Button
              type="button"
              variant="main"
              disabled={submitting}
              onClick={() => {
                if (!refuseTarget) return
                if (!refuseReason.trim()) {
                  setRefuseError(t('settings:priceLists.refuseReasonRequired'))
                  return
                }
                void runLocked(async () => {
                  await refusePriceListOp({
                    hospitalCode,
                    clinicId,
                    priceListId: refuseTarget.id,
                    reason: refuseReason,
                    staffId: activeStaffId,
                  })
                  setRefuseTarget(null)
                  appFeedback.showToast({
                    tone: 'info',
                    message: t('settings:priceLists.savedRefused'),
                  })
                })
              }}
            >
              {t('settings:priceLists.refuse')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={pinTarget !== null}
        onOpenChange={(o) => {
          if (!o) setPinTarget(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('settings:priceLists.pinTitle')}</DialogTitle>
          </DialogHeader>
          {data.localAuth.length === 0 ? (
            <HelpText>{t('settings:priceLists.pinNoSaved')}</HelpText>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1">
                <HelpText>{t('settings:priceLists.pinPerson')}</HelpText>
                <Select
                  value={pinStaffId}
                  onValueChange={(v) => {
                    setPinStaffId(v)
                    setPinError('')
                  }}
                >
                  <SelectTrigger>
                    <SelectValue
                      placeholder={t('settings:priceLists.pinPerson')}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {data.localAuth.map((a) => (
                      <SelectItem key={a.staff_id} value={a.staff_id}>
                        {a.full_name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Field
                label={t('settings:priceLists.pinLabel')}
                type="password"
                value={pinCode}
                onChange={(v) => {
                  setPinCode(v)
                  setPinError('')
                }}
                error={pinError}
              />
            </div>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="other"
              onClick={() => setPinTarget(null)}
            >
              {t('common:actions.cancel')}
            </Button>
            {data.localAuth.length > 0 ? (
              <Button
                type="button"
                variant="main"
                disabled={submitting || !pinCode}
                onClick={handleConfirmPin}
              >
                {t('settings:priceLists.confirm')}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
