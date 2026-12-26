import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import {
  NotificationIcon,
  NotificationPanel,
  type NotificationIconName,
} from '@/components/shared/NotificationPanel'
import { hospitalPath } from '@/config/hospital'
import {
  markAllNotificationsRead,
  markNotificationRead,
  type NotificationItemView,
} from '@/db/notifications'
import { useI18nNamespaces } from '@/i18n'
import { formatTime } from '@/lib/format'
import {
  NOTIFICATION_KINDS,
  type NotificationKind,
} from '@/rules/notifications'
import { describeOpReason } from '@/sync/opReasonMessages'

function iconNameForKind(kind: NotificationKind): NotificationIconName {
  switch (kind) {
    case 'stock_sent':
    case 'stock_request_opened':
    case 'stock_request_closed':
    case 'transfer_confirm_diff':
      return 'package'
    case 'pharmacy_new_list':
    case 'pharmacy_drugs_to_give':
    case 'patient_admitted':
    case 'pharmacy_shift_closed':
      return 'pill'
    case 'emergency_visit':
    case 'issue_to_check':
    case 'own_op_refused':
      return 'alert'
    case 'payment_for_drugs':
    case 'payment_request_result':
    case 'cash_shift_closed':
    case 'cash_received_for_cashier':
    case 'cash_received_by_admin':
      return 'wallet'
    case 'price_missing':
    case 'price_first':
    case 'price_list_waiting':
    case 'price_list_decided':
      return 'tag'
    case 'staff_request_waiting':
    case 'staff_approved_away':
    case 'staff_request_answered':
      return 'user-plus'
    case 'day_report_ready':
      return 'file-check'
    default:
      return 'bell'
  }
}

export interface NotificationsDrawerProps {
  open: boolean
  hospitalCode: string
  staffId: string
  timeZone?: string | null
  offlineTitle?: string
  offlineBody?: string
  items: readonly NotificationItemView[]
  onClose: () => void
  onOpenConnection?: () => void
}

export function NotificationsDrawer({
  open,
  hospitalCode,
  staffId,
  timeZone,
  offlineTitle,
  offlineBody,
  items,
  onClose,
  onOpenConnection,
}: NotificationsDrawerProps) {
  const ready = useI18nNamespaces(['notifications'])
  const { t, i18n } = useTranslation(['notifications', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()

  if (!open || !ready) return null
  const hasRawKey = items.some((i) => /^(kinds|groups)\./.test(i.title))
  const visibleItems = hasRawKey ? [] : items

  const openItem = (ev: NotificationItemView) => {
    const ids = ev.groupIds ?? [ev.id]
    void markNotificationRead(hospitalCode, staffId, ids)
    onClose()
    if (ev.kind === 'own_op_refused' && onOpenConnection) {
      onOpenConnection()
      return
    }
    if (ev.route) {
      void navigate(hospitalPath(hospitalCode, ev.route))
    }
  }

  const toLine = (ev: NotificationItemView) => {
    const spec = NOTIFICATION_KINDS[ev.kind]
    const actionKey = ev.actionLabelKey ?? spec.actionLabelKey
    return {
      id: ev.id,
      icon: <NotificationIcon name={iconNameForKind(ev.kind)} />,
      iconTone: ev.tone ?? spec.tone,
      title: ev.title,
      detail:
        ev.kind === 'own_op_refused' && ev.detail
          ? describeOpReason(ev.detail, lang) || ev.detail
          : ev.detail,
      time: formatTime(ev.at, lang, timeZone),
      unread: ev.unread,
      done: ev.done,
      actionLabel:
        !ev.done && actionKey ? t(`notifications:${actionKey}`) : undefined,
      onAction: () => openItem(ev),
      onOpen: () => openItem(ev),
    }
  }

  const todayItems = visibleItems.filter((i) => i.isToday).map(toLine)
  const earlierItems = visibleItems.filter((i) => !i.isToday).map(toLine)
  const hasUnread = visibleItems.some((i) => i.unread)

  return (
    <NotificationPanel
      open={open}
      title={t('notifications:title')}
      markAllLabel={t('notifications:markAllRead')}
      closeLabel={t('notifications:close')}
      hasUnread={hasUnread}
      emptyText={t('notifications:empty')}
      offlineTitle={offlineTitle}
      offlineBody={offlineBody}
      onClose={onClose}
      onMarkAllRead={() => {
        const allIds = items.flatMap((i) => i.groupIds ?? [i.id])
        void markAllNotificationsRead(hospitalCode, staffId, allIds)
      }}
      groups={[
        {
          id: 'today',
          label: t('notifications:today'),
          items: todayItems,
        },
        {
          id: 'earlier',
          label: t('notifications:earlier'),
          items: earlierItems,
        },
      ]}
    />
  )
}
