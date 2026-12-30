import { useEffect } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { isValidHospitalCode, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb } from '@/db/database'
import type {
  ClinicRecord,
  StaffRequestRecord,
  SyncStateMeta,
} from '@/db/types'
import {
  datePartsInTimeZone,
  formatDate,
  formatTime,
  todayIsoDateInTimeZone,
} from '@/lib/format'
import { formatMoney } from '@/lib/money'
import {
  FIRST_PRICE_NOTE,
  groupAndLimitNotifications,
  isNotificationVisibleToPerson,
  type NotificationKind,
  type RawNotificationEvent,
} from '@/rules/notifications'
import { canReceiveCashForClinic } from '@/rules/permissions'

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000
const TWO_HOURS_MS = 2 * 60 * 60 * 1000
/** The bell shows this many lines, so it never reads more bill lines or payments. */
const MAX_LINES = 50

export interface NotificationItemView extends RawNotificationEvent {
  unread: boolean
  isToday: boolean
}

export interface NotificationsResult {
  items: NotificationItemView[]
  unreadCount: number
  /** The last sync whose changes these lines already contain. */
  countedSyncAt: string | null
  loading: boolean
}

export async function ensureNotificationsBaseline(
  hospitalCode: string,
  staffId: string,
): Promise<string> {
  const code = normalizeHospitalCode(hospitalCode)
  const db = getHospitalDb(code)
  const key = `notifications_baseline:${staffId}`
  const existing = await db.device_settings.get(key)
  if (existing && typeof existing.value === 'string') {
    return existing.value
  }
  const nowIso = new Date().toISOString()
  await db.device_settings.put({ key, value: nowIso })
  return nowIso
}

export async function markNotificationRead(
  hospitalCode: string,
  staffId: string,
  notificationIds: readonly string[],
): Promise<void> {
  if (!staffId || notificationIds.length === 0) return
  const db = getHospitalDb(normalizeHospitalCode(hospitalCode))
  const nowIso = new Date().toISOString()
  await db.notification_reads.bulkPut(
    notificationIds.map((nid) => ({
      key: `${staffId}:${nid}`,
      staff_id: staffId,
      notification_id: nid,
      read_at: nowIso,
    })),
  )
}

export async function markAllNotificationsRead(
  hospitalCode: string,
  staffId: string,
  notificationIds: readonly string[],
): Promise<void> {
  await markNotificationRead(hospitalCode, staffId, notificationIds)
}

function isoDayKey(iso: string, timeZone?: string | null): string {
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return ''
  const p = datePartsInTimeZone(d, timeZone)
  return `${p.year}-${String(p.month + 1).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`
}

export interface NotificationLabelFns {
  t: (key: string, opts?: Record<string, unknown>) => string
  lang: 'en' | 'fr'
  nsVersion?: number
}

export function useNotifications(
  hospitalCode: string,
  clinic: ClinicRecord | null | undefined,
  staff: { staffId: string; roles: readonly string[] } | null,
  isStorePhone: boolean,
  labels: NotificationLabelFns,
): NotificationsResult {
  const code = normalizeHospitalCode(hospitalCode)
  const clinicId = clinic?.id ?? ''
  const staffId = staff?.staffId ?? ''
  const roles = staff?.roles ?? []
  const rolesKey = roles.join(',')
  const timeZone = clinic?.time_zone ?? null
  const currency = clinic?.currency ?? 'XAF'
  const valid =
    isValidHospitalCode(code) && Boolean(clinicId) && Boolean(staffId)

  useEffect(() => {
    if (!valid || !staffId) return
    void ensureNotificationsBaseline(code, staffId)
  }, [valid, code, staffId])

  const live = useLiveQuery(async () => {
    if (!valid || !clinic) {
      return {
        items: [] as NotificationItemView[],
        unreadCount: 0,
        countedSyncAt: null,
      }
    }
    const db = getHospitalDb(code)
    const nowMs = Date.now()
    const sinceIso = new Date(nowMs - SEVEN_DAYS_MS).toISOString()
    const maxIso = new Date(nowMs + 60_000).toISOString()
    const todayKey = todayIsoDateInTimeZone(new Date(nowMs), timeZone)

    const baselineRow = await db.device_settings.get(
      `notifications_baseline:${staffId}`,
    )
    const syncMeta = (await db.device_settings.get('sync'))?.value as
      SyncStateMeta | undefined
    const baselineIso =
      typeof baselineRow?.value === 'string'
        ? baselineRow.value
        : new Date(nowMs).toISOString()

    // Strictly indexed reads over the last 7 days — never whole tables.
    const [
      staffList,
      devicesList,
      readRows,
      stockDocs,
      stockRequests,
      closings,
      handovers,
      pharmShifts,
      paymentRequests,
      issues,
      billItems,
      payments,
      priceLists,
      staffRequests,
      localRefusedOps,
    ] = await Promise.all([
      db.staff.where('clinic_id').equals(clinicId).toArray(),
      db.devices.where('clinic_id').equals(clinicId).toArray(),
      db.notification_reads.where('staff_id').equals(staffId).toArray(),
      db.stock_documents
        .where('[clinic_id+created_at]')
        .between([clinicId, sinceIso], [clinicId, maxIso], true, true)
        .toArray(),
      db.stock_requests
        .where('[clinic_id+created_at]')
        .between([clinicId, sinceIso], [clinicId, maxIso], true, true)
        .toArray(),
      db.cash_closings
        .where('[clinic_id+closed_at]')
        .between([clinicId, sinceIso], [clinicId, maxIso], true, true)
        .toArray(),
      db.cash_handovers
        .where('[clinic_id+received_at]')
        .between([clinicId, sinceIso], [clinicId, maxIso], true, true)
        .toArray(),
      db.pharmacy_shifts
        .where('[clinic_id+closed_at]')
        .between([clinicId, sinceIso], [clinicId, maxIso], true, true)
        .toArray(),
      db.payment_requests
        .where('[clinic_id+asked_at]')
        .between([clinicId, sinceIso], [clinicId, maxIso], true, true)
        .toArray(),
      db.issues
        .where('clinic_id')
        .equals(clinicId)
        .filter((i) => i.created_at >= sinceIso)
        .toArray(),
      isStorePhone ||
      !(
        roles.includes('admin') ||
        roles.includes('accountant') ||
        roles.includes('treasurer')
      )
        ? Promise.resolve([])
        : db.bill_items
            .where('[clinic_id+missing_price+created_at]')
            .between([clinicId, 1, sinceIso], [clinicId, 1, maxIso], true, true)
            .reverse()
            .limit(MAX_LINES)
            .toArray(),
      isStorePhone || !roles.includes('pharmacist')
        ? Promise.resolve([])
        : db.payments
            .where('[clinic_id+taken_at]')
            .between([clinicId, sinceIso], [clinicId, maxIso], true, true)
            .reverse()
            .filter((p) => p.amount > 0)
            .limit(MAX_LINES)
            .toArray(),
      isStorePhone
        ? Promise.resolve([])
        : db.price_lists
            .where('clinic_id')
            .equals(clinicId)
            .filter((p) => p.entered_at >= sinceIso || p.status === 'waiting')
            .toArray(),
      isStorePhone
        ? Promise.resolve([])
        : db.staff_requests
            .where('clinic_id')
            .equals(clinicId)
            .filter(
              (r) =>
                r.asked_at >= sinceIso ||
                r.status === 'waiting' ||
                r.status === 'approved_away' ||
                r.status === 'approved',
            )
            .toArray(),
      db.local_ops
        .where('status')
        .equals('rejected')
        .filter((op) => op.maker_staff_id === staffId)
        .toArray(),
    ])

    const staffNameById = new Map(staffList.map((s) => [s.id, s.full_name]))
    const staffRolesById = new Map(staffList.map((s) => [s.id, s.roles]))
    const getName = (id: string | null | undefined) =>
      (id ? staffNameById.get(id) : null) ?? '—'
    const handoverByClosingId = new Map(handovers.map((h) => [h.closing_id, h]))
    const receiverSetting = clinic.cash_handover_receiver ?? 'accountant'
    const activeAccountants = staffList.filter(
      (s) => s.active && s.roles.includes('accountant'),
    )
    const activeTreasurers = staffList.filter(
      (s) => s.active && s.roles.includes('treasurer'),
    )
    const canReceiveForClosing = (cashierId: string) => {
      if (canReceiveCashForClinic(roles, receiverSetting)) return true
      const hasOtherAccountant = activeAccountants.some(
        (s) => s.id !== cashierId,
      )
      const hasOtherTreasurer = activeTreasurers.some((s) => s.id !== cashierId)
      if (
        receiverSetting === 'accountant' &&
        !hasOtherAccountant &&
        roles.includes('treasurer')
      ) {
        return true
      }
      if (
        receiverSetting === 'treasurer' &&
        !hasOtherTreasurer &&
        roles.includes('accountant')
      ) {
        return true
      }
      return false
    }

    const events: RawNotificationEvent[] = []
    const { t, lang } = labels

    // 1. Stock documents (transfers sent to pharmacy)
    for (const doc of stockDocs) {
      if (doc.kind !== 'transfer' || doc.location !== 'pharmacy') continue
      const done = Boolean(doc.transfer_confirmed_at)
      events.push({
        id: `transfer:${doc.id}`,
        kind: 'stock_sent',
        at: doc.created_at,
        actorId: doc.created_by,
        title: t('kinds.stock_sent', { count: 1 }),
        detail: done
          ? t('details.confirmedBy', {
              name: getName(doc.transfer_confirmed_by),
              time: formatTime(doc.transfer_confirmed_at!, lang, timeZone),
            })
          : getName(doc.created_by),
        route: 'pharmacy',
        done,
      })
    }

    // 2. Stock requests (opened for storekeeper, closed for asking pharmacist)
    for (const req of stockRequests) {
      if (req.status === 'open') {
        events.push({
          id: `sreq_open:${req.id}`,
          kind: 'stock_request_opened',
          at: req.created_at,
          actorId: req.asked_by,
          title: t('kinds.stock_request_opened', {
            count: req.lines.length,
          }),
          detail: getName(req.asked_by),
          route: 'stock/requests',
          done: false,
        })
      } else if (req.status === 'closed') {
        events.push({
          id: `sreq_closed:${req.id}`,
          kind: 'stock_request_closed',
          at: req.closed_at ?? req.created_at,
          actorId: req.closed_by ?? null,
          targetStaffId: req.asked_by,
          title: t('kinds.stock_request_closed'),
          detail: t('details.closedReason', {
            name: getName(req.closed_by),
            reason: req.reason ?? '—',
          }),
          route: 'pharmacy',
          done: true,
        })
      }
    }

    // 3. Cash closings & handovers
    for (const c of closings) {
      const handover = handoverByClosingId.get(c.id)
      const waitMs = nowMs - Date.parse(c.closed_at)
      const directorFallback =
        !handover &&
        roles.includes('admin') &&
        (waitMs >= TWO_HOURS_MS ||
          (activeAccountants.length === 0 && activeTreasurers.length === 0))

      if (canReceiveForClosing(c.cashier_id) || directorFallback) {
        events.push({
          id: `closing:${c.id}`,
          kind: 'cash_shift_closed',
          at: c.closed_at,
          actorId: c.cashier_id,
          title: t('kinds.cash_shift_closed', {
            name: getName(c.cashier_id),
            amount: formatMoney(c.counted_cash, currency, lang, true),
          }),
          detail: handover
            ? t('details.receivedBy', {
                name: getName(handover.received_by),
                time: formatTime(handover.received_at, lang, timeZone),
              })
            : t('details.stillWaiting'),
          route: 'reports/to-receive',
          done: Boolean(handover),
        })
      }

      if (handover) {
        const receiverRoles = staffRolesById.get(handover.received_by) ?? []
        if (
          receiverRoles.includes('admin') &&
          !receiverRoles.includes('accountant') &&
          !receiverRoles.includes('treasurer')
        ) {
          events.push({
            id: `handover_admin:${handover.id}`,
            kind: 'cash_received_by_admin',
            at: handover.received_at,
            actorId: handover.received_by,
            title: t('kinds.cash_received_by_admin', {
              name: getName(handover.received_by),
            }),
            detail: `${getName(c.cashier_id)} · ${formatMoney(handover.amount_received, currency, lang, true)}`,
            route: 'reports/closings',
            done: false,
          })
        }
      }

      if (handover && c.cashier_id === staffId) {
        const diffText =
          handover.difference !== 0
            ? ` · ${t('details.difference', { amount: formatMoney(handover.difference, currency, lang, true) })}`
            : ''
        events.push({
          id: `handover_cashier:${handover.id}`,
          kind: 'cash_received_for_cashier',
          at: handover.received_at,
          actorId: handover.received_by,
          targetStaffId: c.cashier_id,
          title: t('kinds.cash_received_for_cashier'),
          detail: `${t('details.receivedBy', {
            name: getName(handover.received_by),
            time: formatTime(handover.received_at, lang, timeZone),
          })}${diffText}`,
          route: 'close-day',
          done: true,
        })
      }
    }

    // 4. Pharmacy shifts closed — Accountant, or Director when no Accountant is active
    const notifyPharmShift =
      roles.includes('accountant') ||
      (activeAccountants.length === 0 && roles.includes('admin'))
    if (notifyPharmShift) {
      for (const s of pharmShifts) {
        events.push({
          id: `pshift:${s.id}`,
          kind: 'pharmacy_shift_closed',
          at: s.closed_at,
          actorId: s.pharmacist_id,
          title: t('kinds.pharmacy_shift_closed', {
            name: getName(s.pharmacist_id),
          }),
          detail: s.note ?? formatTime(s.closed_at, lang, timeZone),
          route: `reports/closings?pharmacyShift=${s.id}`,
          done: false,
        })
      }
    }

    // 5. Payment requests results for the asking cashier
    for (const pr of paymentRequests) {
      if (pr.state === 'waiting') continue
      const paid = pr.state === 'paid'
      events.push({
        id: `preq:${pr.id}:${pr.state}`,
        kind: 'payment_request_result',
        at: pr.answered_at ?? pr.asked_at,
        actorId: null,
        targetStaffId: pr.asked_by,
        title: t(
          paid ? 'kinds.payment_request_paid' : 'kinds.payment_request_failed',
        ),
        detail: `${formatMoney(pr.amount, currency, lang, true)}${pr.reason ? ` · ${pr.reason}` : ''}`,
        route: `cashier/bill/${pr.visit_id}`,
        done: paid,
        tone: paid ? 'ok' : 'bad',
      })
    }

    // 6. Payments for bills that have drugs (grouped within 10 minutes!)
    if (!isStorePhone && roles.includes('pharmacist')) {
      for (const p of payments) {
        events.push({
          id: `pay:${p.id}`,
          kind: 'payment_for_drugs',
          at: p.taken_at,
          actorId: p.created_by,
          title: t('kinds.payment_for_drugs', { name: p.receipt_number }),
          detail: formatMoney(p.amount, currency, lang, true),
          route: `pharmacy/dispense/${p.visit_id}`,
          done: false,
        })
      }
    }

    // 7. Missing prices on bills
    if (
      !isStorePhone &&
      (roles.includes('admin') ||
        roles.includes('accountant') ||
        roles.includes('treasurer'))
    ) {
      for (const bi of billItems) {
        events.push({
          id: `noprice:${bi.id}`,
          kind: 'price_missing',
          at: bi.created_at,
          actorId: bi.created_by,
          title: t('kinds.price_missing'),
          detail: bi.name,
          route: 'reports/missing-prices',
          done: false,
        })
      }
    }

    // 8. Issues to check (Director)
    for (const issue of issues) {
      const issueLabel = t(`issues.${issue.kind}`, {
        defaultValue: t('kinds.issue_to_check'),
      })
      events.push({
        id: `issue:${issue.id}`,
        kind: 'issue_to_check',
        at: issue.created_at,
        actorId: issue.created_by,
        title: t('kinds.issue_to_check'),
        detail: issue.resolved_at
          ? t('details.confirmedBy', {
              name: getName(issue.resolved_by),
              time: formatTime(issue.resolved_at, lang, timeZone),
            })
          : issueLabel,
        route: 'reports/issues',
        done: Boolean(issue.resolved_at),
      })
    }

    // 9. Own refused ops on this computer (reason translated lazily in NotificationsDrawer)
    for (const op of localRefusedOps) {
      events.push({
        id: `op_refused:${op.op_id}`,
        kind: 'own_op_refused',
        at: op.created_at,
        actorId: op.maker_staff_id,
        targetStaffId: staffId,
        title: t('kinds.own_op_refused'),
        detail: op.reason ?? op.detail ?? '',
        route: '',
        done: false,
      })
    }

    // 10. Price lists waiting or decided (#12)
    for (const pl of priceLists) {
      if (pl.status === 'waiting') {
        if (pl.entered_by !== staffId) {
          events.push({
            id: `pl_wait:${pl.id}`,
            kind: 'price_list_waiting',
            at: pl.entered_at,
            actorId: pl.entered_by,
            title: t('kinds.price_list_waiting'),
            detail: t('details.askedBy', {
              name: getName(pl.entered_by),
              time: formatTime(pl.entered_at, lang, timeZone),
            }),
            route:
              pl.kind === 'cash_receiver'
                ? 'settings/hospital'
                : 'settings/prices',
            done: false,
          })
        }
      } else if (
        pl.note === FIRST_PRICE_NOTE &&
        pl.decided_by === pl.entered_by
      ) {
        pl.items.forEach((item, index) => {
          events.push({
            id: `pl_first:${pl.id}:${index}`,
            kind: 'price_first',
            at: pl.entered_at,
            actorId: pl.entered_by,
            title: t('kinds.price_first', {
              name: item.name ?? '—',
              amount: formatMoney(item.new_price ?? 0, currency, lang, true),
            }),
            detail: t('details.by', {
              name: getName(pl.entered_by),
              time: formatTime(pl.entered_at, lang, timeZone),
            }),
            route:
              item.target_type === 'service'
                ? 'settings/services'
                : 'settings/prices',
            done: false,
          })
        })
      } else if (
        pl.status === 'confirmed' ||
        pl.status === 'refused' ||
        pl.status === 'unconfirmed'
      ) {
        const titleKey =
          pl.status === 'confirmed'
            ? 'kinds.price_list_decided_confirmed'
            : pl.status === 'refused'
              ? 'kinds.price_list_decided_refused'
              : 'kinds.price_list_decided_unconfirmed'
        events.push({
          id: `pl_dec:${pl.id}:${pl.status}`,
          kind: 'price_list_decided',
          at: pl.decided_at ?? pl.entered_at,
          actorId: pl.decided_by,
          targetStaffId: pl.status === 'refused' ? pl.entered_by : undefined,
          title: t(titleKey),
          detail: pl.decision_reason ?? getName(pl.decided_by),
          route:
            pl.kind === 'cash_receiver'
              ? 'settings/hospital'
              : 'settings/prices',
          done: true,
          tone: pl.status === 'refused' ? 'bad' : 'ok',
        })
      }
    }

    // 11. Staff requests (#13)
    const roleNames = (list: readonly string[]) =>
      list.map((r) => t(`roles.${r}`)).join(', ')
    const rolesOf = (sr: StaffRequestRecord) =>
      sr.action === 'set_roles' && sr.previous_roles
        ? t('details.rolesChange', {
            before: roleNames(sr.previous_roles),
            after: roleNames(sr.roles),
          })
        : roleNames(sr.roles)
    for (const sr of staffRequests) {
      if (sr.status === 'waiting') {
        events.push({
          id: `sr_wait:${sr.id}`,
          kind: 'staff_request_waiting',
          at: sr.asked_at,
          actorId: sr.asked_by,
          title: t(`kinds.staff_ask.${sr.action}`, { name: sr.full_name }),
          detail: `${rolesOf(sr)} · ${t('details.askedBy', {
            name: getName(sr.asked_by),
            time: formatTime(sr.asked_at, lang, timeZone),
          })}`,
          route: 'settings/staff',
          done: false,
        })
      } else if (sr.status === 'approved_away') {
        events.push({
          id: `sr_away:${sr.id}`,
          kind: 'staff_approved_away',
          at: sr.asked_at,
          actorId: sr.asked_by,
          title: t(`kinds.staff_away.${sr.action}`, { name: sr.full_name }),
          detail: `${rolesOf(sr)} · ${t('details.by', {
            name: getName(sr.asked_by),
            time: formatTime(sr.asked_at, lang, timeZone),
          })}`,
          route: 'settings/staff',
          done: false,
        })
      } else if (sr.action === 'reset_password' && sr.status === 'done') {
        if (sr.target_staff_id === staffId) {
          events.push({
            id: `sr_pw_self:${sr.id}`,
            kind: 'staff_request_answered',
            at: sr.asked_at,
            actorId: sr.asked_by,
            targetStaffId: staffId,
            title: t('kinds.password_reset_self', {
              name: getName(sr.asked_by),
            }),
            detail: formatTime(sr.asked_at, lang, timeZone),
            route: '',
            done: true,
            tone: 'warn',
          })
        } else if (roles.includes('admin')) {
          events.push({
            id: `sr_pw_dir:${sr.id}`,
            kind: 'staff_request_waiting',
            at: sr.asked_at,
            actorId: sr.asked_by,
            title: t('kinds.password_reset_director', {
              target: sr.full_name,
              name: getName(sr.asked_by),
            }),
            detail: formatTime(sr.asked_at, lang, timeZone),
            route: 'settings/staff',
            done: true,
            tone: 'warn',
          })
        }
      } else if (
        sr.status === 'approved' ||
        // A role change or switch-off counts as soon as the Director says yes.
        (sr.status === 'used' &&
          sr.decided_by &&
          (sr.action === 'set_roles' || sr.action === 'deactivate')) ||
        sr.status === 'refused' ||
        sr.status === 'undone'
      ) {
        const yes = sr.status === 'approved' || sr.status === 'used'
        events.push({
          id: `sr_ans:${sr.id}:${sr.status}`,
          kind: 'staff_request_answered',
          at: sr.decided_at ?? sr.asked_at,
          actorId: sr.decided_by,
          targetStaffId: sr.asked_by,
          title: t(
            yes
              ? `kinds.staff_yes.${sr.action}`
              : 'kinds.staff_request_answered_no',
            { name: sr.full_name },
          ),
          detail: sr.decision_reason ?? getName(sr.decided_by),
          route: `settings/staff?request=${sr.id}`,
          done: sr.status !== 'approved',
          actionLabelKey:
            sr.status === 'approved' ? 'actions.makePassword' : 'actions.open',
          tone: yes ? 'ok' : 'warn',
        })
      }
    }

    // 12. Day report ready (yesterday) for office roles
    if (
      !isStorePhone &&
      (roles.includes('accountant') ||
        roles.includes('treasurer') ||
        roles.includes('admin'))
    ) {
      const yDate = new Date(nowMs - 24 * 60 * 60 * 1000)
      const yKey = isoDayKey(yDate.toISOString(), timeZone)
      const staleDevice = devicesList.find(
        (d) =>
          d.last_seen &&
          Date.parse(d.last_seen) <
            Date.parse(`${todayKey}T00:00:00.000Z`) - 30 * 60 * 1000,
      )
      events.push({
        id: `day_ready:${yKey}`,
        kind: 'day_report_ready',
        at: new Date(`${todayKey}T00:01:00.000Z`).toISOString(),
        actorId: null,
        title: t('kinds.day_report_ready', {
          day: formatDate(yDate.toISOString(), lang, timeZone),
        }),
        detail: staleDevice
          ? t('details.dayIncomplete', {
              device: staleDevice.label,
              time: formatTime(staleDevice.last_seen!, lang, timeZone),
            })
          : '',
        route: 'reports/money',
        done: false,
      })
    }

    const visible = events.filter((ev) =>
      isNotificationVisibleToPerson(ev, {
        staffId,
        roles,
        isStorePhone,
      }),
    )

    const grouped = groupAndLimitNotifications(
      visible,
      (kind: NotificationKind, count: number) => t(`groups.${kind}`, { count }),
      MAX_LINES,
    )

    const readSet = new Set(readRows.map((r) => r.notification_id))
    const items: NotificationItemView[] = grouped.map((ev) => {
      const ids = ev.groupIds ?? [ev.id]
      const isOlderThanBaseline =
        ev.at < baselineIso && ev.kind !== 'own_op_refused'
      const allRead = ids.every((id) => readSet.has(id))
      const unread = !ev.done && !isOlderThanBaseline && !allRead
      return {
        ...ev,
        unread,
        isToday: isoDayKey(ev.at, timeZone) === todayKey,
      }
    })

    return {
      items,
      unreadCount: items.filter((i) => i.unread).length,
      countedSyncAt: syncMeta?.last_sync_at ?? null,
    }
  }, [
    code,
    clinicId,
    staffId,
    rolesKey,
    isStorePhone,
    valid,
    timeZone,
    currency,
    labels.lang,
    labels.nsVersion ?? 0,
  ])

  return {
    items: live?.items ?? [],
    unreadCount: live?.unreadCount ?? 0,
    countedSyncAt: live?.countedSyncAt ?? null,
    loading: live === undefined,
  }
}
