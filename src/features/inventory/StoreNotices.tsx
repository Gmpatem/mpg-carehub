import { useTranslation } from 'react-i18next'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { ActionLink } from '@/components/shared/WorkspaceParts'
import { WsNoteBar } from '@/components/shared/WorkRowParts'
import { clearPersonDraft, savePersonDraft } from '@/db/drafts'
import { useStockList } from '@/db/stock'
import { useStockDrafts, type StockDraftSummary } from '@/db/stockDesk'
import type { Store } from '@/features/inventory/useStore'

const DRAFT_PLACE = {
  'stock.receive': { path: 'stock/receive', word: 'receive' },
  'stock.send_out': { path: 'stock/send-out', word: 'sendOut' },
  'stock.count': { path: 'stock/count', word: 'count' },
} as const

/** Work that was started and not saved, and products without a first count. */
export function StoreNotices({
  store,
  onOpen,
}: {
  store: Store
  onOpen: (path: string) => void
}) {
  const { t } = useTranslation(['inventory', 'common'])
  const { hospitalCode, staffId } = store
  const drafts = useStockDrafts(hospitalCode, staffId)
  const { needsFirstCountCount } = useStockList(
    hospitalCode,
    store.timeZone,
    store.expiryWarningDays,
  )

  const discard = (draft: StockDraftSummary) =>
    void clearPersonDraft(hospitalCode, staffId, draft.screen).then(() =>
      appFeedback.showToast({
        message: t('inventory:drafts.discarded'),
        undoLabel: t('common:actions.undo'),
        onUndo: () =>
          void savePersonDraft(hospitalCode, staffId, draft.screen, draft.data),
      }),
    )

  return (
    <>
      {drafts.map((draft) => {
        const { path, word } = DRAFT_PLACE[draft.screen]
        return (
          <WsNoteBar
            key={draft.screen}
            tone="warn"
            icon="clock"
            plain
            action={
              <span className="flex items-center gap-4">
                <ActionLink onClick={() => onOpen(path)}>
                  {t('inventory:drafts.open')}
                </ActionLink>
                <ActionLink tone="quiet" onClick={() => discard(draft)}>
                  {t('inventory:drafts.discard')}
                </ActionLink>
              </span>
            }
          >
            {t(`inventory:drafts.${word}`, { count: draft.count })}
          </WsNoteBar>
        )
      })}
      {needsFirstCountCount > 0 && store.may('stock.opening') ? (
        <WsNoteBar
          tone="main"
          icon="package"
          plain
          action={
            <ActionLink onClick={() => onOpen('stock/prices')}>
              {t('inventory:enterCounts')}
            </ActionLink>
          }
        >
          {t('inventory:opening.needed', { count: needsFirstCountCount })}
        </WsNoteBar>
      ) : null}
    </>
  )
}
