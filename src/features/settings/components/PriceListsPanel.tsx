import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import { OfficeSection } from '@/components/shared/OfficeSection'
import { OfficeNote } from '@/components/shared/OfficeNote'
import { Popup } from '@/components/shared/Popup'
import { Notice } from '@/components/shared/Notice'
import { Segment } from '@/components/shared/Segment'
import { DataTable } from '@/components/shared/DataTable'
import { cashReceiverText } from '@/lib/cashReceiverText'
import { parseOfficePrice, canLetOwnPriceListCount } from '@/rules/officePrices'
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

export interface PriceListsPanelProps {
  hospitalCode: string
  clinicId: string
  currency: string
  timeZone?: string | null
  activeStaffId: string
  activeRoles: readonly string[]
  includeProducts?: boolean
  entryOpen?: boolean
  onEntryClose?: () => void
}

export function PriceListsPanel({
  hospitalCode,
  clinicId,
  currency,
  timeZone,
  activeStaffId,
  activeRoles,
  includeProducts = true,
  entryOpen,
  onEntryClose,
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
  const [tab, setTab] = useState<'waiting' | 'history'>('waiting')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [reviewAt, setReviewAt] = useState(() => Date.now())
  const openReview = (id: string) => {
    setReviewAt(Date.now())
    setError('')
    setSelectedId(id)
  }
  const [error, setError] = useState('')
  const [refuseId, setRefuseId] = useState<string | null>(null)
  const refuseTarget = data?.lists.find((list) => list.id === refuseId) ?? null
  const setRefuseTarget = (list: PriceListRecord | null) =>
    setRefuseId(list?.id ?? null)
  const [refuseReason, setRefuseReason] = useState('')
  const [refuseError, setRefuseError] = useState('')

  const [pinId, setPinId] = useState<string | null>(null)
  const pinTarget = data?.lists.find((list) => list.id === pinId) ?? null
  const setPinTarget = (list: PriceListRecord | null) =>
    setPinId(list?.id ?? null)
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
    for (const u of includeProducts ? data.units : []) {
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
  }, [data, includeProducts])

  const catalogByKey = useMemo(
    () => new Map(catalogChoices.map((c) => [c.key, c])),
    [catalogChoices],
  )

  if (!data || !canDecide) return null

  const closeEntry = () => {
    setEnterOpen(false)
    onEntryClose?.()
    setError('')
  }
  const runTask = (task: () => Promise<void>) =>
    runLocked(async () => {
      setError('')
      try {
        await task()
      } catch {
        setError(t('settings:office.saveFailed'))
      }
    })
  const selected = data.lists.find((list) => list.id === selectedId)
  const own = selected?.entered_by === activeStaffId
  const canLetCount = selected
    ? canLetOwnPriceListCount(selected, activeStaffId, reviewAt)
    : false
  const act = (action: 'confirm' | 'takeBack' | 'fallback') => {
    if (!selected || selected.status !== 'waiting') return
    const op =
      action === 'confirm'
        ? confirmPriceListOp
        : action === 'takeBack'
          ? takeBackPriceListOp
          : letPriceListCountOp
    void runTask(async () => {
      await op({
        hospitalCode,
        clinicId,
        priceListId: selected.id,
        staffId: activeStaffId,
      })
      setSelectedId(null)
      appFeedback.showToast({
        tone: 'ok',
        message: t(
          action === 'takeBack'
            ? 'settings:priceLists.savedTakenBack'
            : 'settings:priceLists.savedApplied',
        ),
      })
    })
  }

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
      const num = parseOfficePrice(l.newPrice)
      if (
        !choice ||
        num === null ||
        items.some(
          (item) =>
            item.target_type === choice.targetType &&
            item.target_id === choice.targetId,
        )
      ) {
        setError(t('settings:director.invalidPriceLines'))
        return
      }
      items.push({
        target_type: choice.targetType,
        target_id: choice.targetId,
        name: choice.label,
        old_price: choice.oldPrice,
        new_price: num,
      })
    }
    if (items.length === 0) return
    void runTask(async () => {
      await enterPriceListOp({
        hospitalCode,
        clinicId,
        staffId: activeStaffId,
        items,
        note,
        isSoloOffice: data.isSoloOffice,
      })
      closeEntry()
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
    void runTask(async () => {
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
      setSelectedId(null)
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
      <OfficeSection
        card
        title={t('settings:priceLists.heading')}
        action={
          entryOpen === undefined ? (
            <Button
              variant="main"
              onClick={() => {
                setError('')
                setEnterOpen(true)
              }}
            >
              {t('settings:priceLists.enterNew')}
            </Button>
          ) : undefined
        }
      >
        <Segment
          appearance="underline"
          ariaLabel={t('settings:priceLists.heading')}
          value={tab}
          onChange={setTab}
          options={[
            {
              value: 'waiting',
              label: t('settings:director.waiting', {
                count: data.lists.filter((list) => list.status === 'waiting')
                  .length,
              }),
            },
            { value: 'history', label: t('settings:director.history') },
          ]}
        />
        <DataTable
          office
          rows={data.lists.filter((list) =>
            tab === 'waiting'
              ? list.status === 'waiting'
              : list.status !== 'waiting',
          )}
          showMoreLabel={t('common:actions.showMore')}
          pageSize={20}
          empty={<HelpText>{t('settings:priceLists.empty')}</HelpText>}
          onRowOpen={(list) => {
            openReview(list.id)
          }}
          columns={[
            {
              key: 'list',
              header: t('settings:director.list'),
              render: (list) => (
                <BodyText weight="bold">
                  {list.kind === 'cash_receiver'
                    ? t('settings:priceLists.cashReceiverTitle')
                    : formatPriceListNote(list.note)}
                </BodyText>
              ),
            },
            {
              key: 'by',
              header: t('settings:director.enteredBy'),
              render: (list) => data.staffById.get(list.entered_by) ?? '—',
            },
            {
              key: 'at',
              header: t('settings:director.date'),
              render: (list) => formatDateTime(list.entered_at, lang, timeZone),
            },
            {
              key: 'items',
              header: t('settings:director.items'),
              render: (list) => list.items.length,
            },
            {
              key: 'status',
              header: t('settings:staff.colStatus'),
              render: (list) => (
                <Status
                  tone={statusTone(list.status)}
                  label={statusLabel(list.status)}
                />
              ),
            },
            {
              key: 'action',
              header: '',
              align: 'right',
              render: (list) => (
                <Button
                  variant="link"
                  onClick={() => {
                    openReview(list.id)
                  }}
                >
                  {t(
                    list.status !== 'waiting'
                      ? 'settings:director.viewDetails'
                      : list.entered_by === activeStaffId
                        ? 'settings:director.viewList'
                        : 'settings:director.review',
                  )}
                </Button>
              ),
            },
          ]}
        />
        <HelpText>{t('settings:director.secondPersonHelp')}</HelpText>
      </OfficeSection>
      {selected && !refuseTarget && !pinTarget ? (
        <Popup
          open
          size="report"
          title={
            selected.kind === 'cash_receiver'
              ? t('settings:priceLists.cashReceiverTitle')
              : formatPriceListNote(selected.note)
          }
          subtitle={t('settings:priceLists.enteredBy', {
            name: data.staffById.get(selected.entered_by) ?? '—',
            when: formatDateTime(selected.entered_at, lang, timeZone),
          })}
          closeLabel={t('common:actions.closeDialog')}
          onClose={() => {
            if (!submitting) setSelectedId(null)
          }}
          footerStart={
            own && selected.status === 'waiting' ? (
              <Button
                variant="other"
                disabled={submitting}
                onClick={() => act('takeBack')}
              >
                {t('settings:priceLists.takeBack')}
              </Button>
            ) : undefined
          }
          footer={
            selected.status === 'waiting' ? (
              own ? (
                <>
                  <Button
                    variant={canLetCount ? 'other' : 'main'}
                    disabled={submitting}
                    onClick={() => {
                      setPinTarget(selected)
                      setPinStaffId(data.localAuth[0]?.staff_id ?? '')
                      setPinCode('')
                      setPinError('')
                    }}
                  >
                    {t('settings:priceLists.confirmHerePin')}
                  </Button>
                  {canLetCount ? (
                    <Button
                      variant="main"
                      loading={submitting}
                      onClick={() => act('fallback')}
                    >
                      {t('settings:priceLists.letCount')}
                    </Button>
                  ) : null}
                </>
              ) : (
                <>
                  <Button
                    variant="other"
                    disabled={submitting}
                    onClick={() => {
                      setRefuseTarget(selected)
                      setRefuseReason('')
                      setRefuseError('')
                    }}
                  >
                    {t('settings:priceLists.refuse')}
                  </Button>
                  <Button
                    variant="main"
                    loading={submitting}
                    onClick={() => act('confirm')}
                  >
                    {t('settings:priceLists.confirm')}
                  </Button>
                </>
              )
            ) : (
              <Button variant="main" onClick={() => setSelectedId(null)}>
                {t('common:actions.close')}
              </Button>
            )
          }
        >
          <div className="flex flex-col gap-4">
            <DataTable
              office
              rows={selected.items.map((item, index) => ({
                ...item,
                id: `${selected.id}:${index}`,
              }))}
              columns={[
                {
                  key: 'item',
                  header: t('settings:priceLists.itemLabel'),
                  render: (item) => (
                    <div>
                      <BodyText weight="bold">
                        {item.target_type === 'cash_receiver'
                          ? t('settings:priceLists.cashReceiverTitle')
                          : (item.name ?? '—')}
                      </BodyText>
                      {item.old_size && item.new_size ? (
                        <HelpText>
                          {t('settings:priceLists.sizeChange', {
                            before: item.old_size,
                            after: item.new_size,
                          })}
                        </HelpText>
                      ) : null}
                    </div>
                  ),
                },
                {
                  key: 'old',
                  header: t(
                    selected.kind === 'cash_receiver'
                      ? 'settings:director.current'
                      : 'settings:director.currentPrice',
                  ),
                  render: (item) =>
                    item.target_type === 'cash_receiver'
                      ? cashReceiverText(t, item.old_value)
                      : item.old_price == null
                        ? '—'
                        : formatMoney(item.old_price, currency, lang, true),
                },
                {
                  key: 'new',
                  header: t(
                    selected.kind === 'cash_receiver'
                      ? 'settings:director.proposed'
                      : 'settings:director.proposedPrice',
                  ),
                  render: (item) =>
                    item.target_type === 'cash_receiver'
                      ? cashReceiverText(t, item.new_value)
                      : item.new_price == null
                        ? '—'
                        : formatMoney(item.new_price, currency, lang, true),
                },
              ]}
            />
            {selected.status === 'waiting' ? (
              <Notice
                tone="warn"
                title={t(
                  own
                    ? canLetCount
                      ? 'settings:director.threeDays'
                      : 'settings:director.secondPersonHelp'
                    : 'settings:director.reviewHelp',
                )}
              />
            ) : (
              <>
                <Status
                  tone={statusTone(selected.status)}
                  label={statusLabel(selected.status)}
                />
                <HelpText>
                  {t('settings:priceLists.decidedBy', {
                    status: statusLabel(selected.status),
                    name: data.staffById.get(selected.decided_by ?? '') ?? '—',
                    when: selected.decided_at
                      ? formatDateTime(selected.decided_at, lang, timeZone)
                      : '—',
                  })}
                </HelpText>
                {selected.decision_reason ? (
                  <BodyText>{selected.decision_reason}</BodyText>
                ) : null}
              </>
            )}
            {error ? <Notice tone="bad" title={error} /> : null}
          </div>
        </Popup>
      ) : null}

      <Dialog
        open={entryOpen ?? enterOpen}
        onOpenChange={(open) => {
          if (!open) closeEntry()
          else setEnterOpen(true)
        }}
      >
        <DialogContent office closeLabel={t('common:actions.closeDialog')}>
          <DialogHeader>
            <DialogTitle>{t('settings:priceLists.enterNew')}</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            {lines.map((line, idx) => (
              <div
                key={line.id}
                className="grid grid-cols-1 items-end gap-3 md:grid-cols-4"
              >
                <div className="flex flex-col gap-1 md:col-span-2">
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
                          {c.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <HelpText>{t('settings:director.currentPrice')}</HelpText>
                  <BodyText>
                    {catalogByKey.get(line.key)?.oldPrice == null
                      ? '—'
                      : formatMoney(
                          catalogByKey.get(line.key)!.oldPrice!,
                          currency,
                          lang,
                          true,
                        )}
                  </BodyText>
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
            <OfficeNote>
              {t(
                data.isSoloOffice
                  ? 'settings:director.soloHelp'
                  : 'settings:director.entryHelp',
              )}
            </OfficeNote>
            <Field
              label={t('settings:priceLists.noteLabel')}
              placeholder={t('settings:priceLists.notePlaceholder')}
              value={note}
              onChange={setNote}
              maxLength={300}
            />
          </div>
          {error ? <Notice tone="bad" title={error} /> : null}
          <DialogFooter>
            <Button type="button" variant="other" onClick={closeEntry}>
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
        <DialogContent office closeLabel={t('common:actions.closeDialog')}>
          <DialogHeader>
            <DialogTitle>{t('settings:director.refuseTitle')}</DialogTitle>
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
          {error ? <Notice tone="bad" title={error} /> : null}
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
                void runTask(async () => {
                  await refusePriceListOp({
                    hospitalCode,
                    clinicId,
                    priceListId: refuseTarget.id,
                    reason: refuseReason,
                    staffId: activeStaffId,
                  })
                  setRefuseTarget(null)
                  setSelectedId(null)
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
        <DialogContent office closeLabel={t('common:actions.closeDialog')}>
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
          {error ? <Notice tone="bad" title={error} /> : null}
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
