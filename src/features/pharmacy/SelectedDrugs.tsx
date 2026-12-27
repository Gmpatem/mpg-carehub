import { useTranslation } from 'react-i18next'
import {
  SharedIcon,
  SubHeading,
  WsDividerList,
  WsEmptyBox,
  WsIconButton,
  WsInlineQty,
  WsPlainSelect,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { packLabel, type DrugDraft } from '@/features/pharmacy/drugDrafts'
import { formatMoney } from '@/lib/money'
import { pickWithUnit } from '@/rules/dispense'

/** The drugs chosen so far, each with its pack, its number and its amount. */
export function SelectedDrugs({
  drugs,
  currency,
  noteOf,
  onChange,
}: {
  drugs: readonly DrugDraft[]
  currency: string
  /** A remark under one drug, such as more than the pharmacy holds. */
  noteOf?: (drug: DrugDraft) => { text: string; tone: 'quiet' | 'warn' } | null
  onChange: (drugs: DrugDraft[]) => void
}) {
  const { t, i18n } = useTranslation(['pharmacy'])
  const lang = i18n.language
  const replace = (next: DrugDraft) =>
    onChange(drugs.map((d) => (d.itemId === next.itemId ? next : d)))

  return (
    <>
      <div className="flex items-baseline justify-between gap-3">
        <SubHeading size="section">
          {t('pharmacy:addDrugs.selected')}
        </SubHeading>
        <WsText tone="quiet">
          {t('pharmacy:addDrugs.itemCount', { count: drugs.length })}
        </WsText>
      </div>
      {drugs.length === 0 ? (
        <WsEmptyBox>
          <div className="flex flex-col items-center gap-2 py-6">
            <SharedIcon name="package" className="mb-2 h-8 w-8" />
            <WsText size="item" weight="bold">
              {t('pharmacy:addDrugs.emptyTitle')}
            </WsText>
            <WsText tone="quiet">{t('pharmacy:addDrugs.emptyBody')}</WsText>
          </div>
        </WsEmptyBox>
      ) : (
        <WsDividerList>
          {drugs.map((drug) => {
            const units = drug.units ?? []
            const note = noteOf?.(drug)
            return (
              <div
                key={drug.itemId}
                className="flex flex-col gap-2 py-3.5 first:pt-0"
              >
                <div className="flex items-start justify-between gap-2">
                  <WsText size="item" weight="bold">
                    {drug.name}
                  </WsText>
                  <WsIconButton
                    icon="x"
                    size="xs"
                    bordered={false}
                    ariaLabel={t('pharmacy:addDrugs.remove', {
                      name: drug.name,
                    })}
                    onClick={() =>
                      onChange(drugs.filter((d) => d.itemId !== drug.itemId))
                    }
                  />
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="w-32">
                    {units.length > 1 ? (
                      <WsPlainSelect
                        boxed
                        compact
                        ariaLabel={t('pharmacy:addDrugs.unitOf', {
                          name: drug.name,
                        })}
                        value={drug.unitId ?? ''}
                        options={units.map((u) => ({
                          value: u.id,
                          label: packLabel(u),
                        }))}
                        onChange={(id) => replace(pickWithUnit(drug, id))}
                      />
                    ) : (
                      <WsText>{drug.unitName}</WsText>
                    )}
                  </div>
                  <WsInlineQty
                    wide
                    value={drug.quantity}
                    label={t('pharmacy:addDrugs.quantityOf', {
                      name: drug.name,
                    })}
                    decreaseLabel={t('pharmacy:dispense.fewer', {
                      name: drug.name,
                    })}
                    increaseLabel={t('pharmacy:dispense.more', {
                      name: drug.name,
                    })}
                    onChange={(quantity) => replace({ ...drug, quantity })}
                  />
                  <div className="ml-auto flex flex-col items-end gap-0.5">
                    {drug.unitPrice === null ? (
                      <WsText weight="bold" tone="warn">
                        {t('pharmacy:newList.priceNeeded')}
                      </WsText>
                    ) : (
                      <>
                        <WsText size="item" weight="bold" numeric>
                          {formatMoney(
                            drug.unitPrice * drug.quantity,
                            currency,
                            lang,
                            true,
                          )}
                        </WsText>
                        <WsText size="label" tone="quiet" numeric>
                          {t('pharmacy:addDrugs.pricePer', {
                            amount: formatMoney(
                              drug.unitPrice,
                              currency,
                              lang,
                              true,
                            ),
                            unit: drug.unitName,
                          })}
                        </WsText>
                      </>
                    )}
                  </div>
                </div>
                {note ? (
                  <WsText size="label" tone={note.tone}>
                    {note.text}
                  </WsText>
                ) : null}
              </div>
            )
          })}
        </WsDividerList>
      )}
    </>
  )
}
