import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { Field } from '@/components/shared/Field'
import { InlineSelect } from '@/components/shared/InlineControls'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Notice } from '@/components/shared/Notice'
import { SearchBox } from '@/components/shared/SearchBox'
import { OfficeSection } from '@/components/shared/OfficeSection'
import { Status } from '@/components/shared/Status'
import { BodyText, HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import {
  searchActivitySubjects,
  useReportsStaffAndSyncMeta,
  type ActivitySubjectHit,
} from '@/db/reports'
import type { ClinicRecord } from '@/db/types'
import { paymentMethodLabel } from '@/lib/paymentMethod'
import { useReportsLayoutContext } from '@/features/reports/reportsContext'
import { formatTime, formatDateTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { fetchActivityLog, type ActivityLogRow } from '@/sync/reportsOps'

function formatOpSentence(
  row: ActivityLogRow,
  t: (key: string, opts?: Record<string, unknown>) => string,
  currency: string,
  lang: string,
): string {
  const s = row.summary ?? {}
  const amt =
    typeof s.amount === 'number'
      ? formatMoney(s.amount, currency, lang, true)
      : ''
  const method = s.method ? paymentMethodLabel(t as never, s.method) : ''

  switch (row.type) {
    case 'patient.create':
      return t('reports:activity.sentences.patient_create', {
        patient: s.patient_name ?? '',
        number: s.patient_number ?? '',
      })
    case 'patient.update':
      return t('reports:activity.sentences.patient_update', {
        patient: s.patient_name ?? '',
      })
    case 'visit.open':
      if (s.is_emergency) {
        return t('reports:activity.sentences.visit_open_emergency', {
          visit: s.visit_number ?? '',
        })
      }
      if (s.is_walk_in) {
        return t('reports:activity.sentences.visit_open_walkin', {
          visit: s.visit_number ?? '',
        })
      }
      return t('reports:activity.sentences.visit_open', {
        visit: s.visit_number ?? '',
        patient: s.patient_name ?? '',
      })
    case 'visit.move':
      return t('reports:activity.sentences.visit_move', {
        visit: s.visit_number ?? '',
        patient: s.patient_name ?? '',
      })
    case 'visit.admit':
      return t('reports:activity.sentences.visit_admit', {
        patient: s.patient_name ?? '',
        room: s.room_name ?? '',
        bed: s.bed_label ?? '',
        visit: s.visit_number ?? '',
      })
    case 'visit.change_bed':
      return t('reports:activity.sentences.visit_change_bed', {
        patient: s.patient_name ?? '',
        room: s.room_name ?? '',
        bed: s.bed_label ?? '',
        visit: s.visit_number ?? '',
      })
    case 'visit.discharge':
      return t('reports:activity.sentences.visit_discharge', {
        patient: s.patient_name ?? '',
        visit: s.visit_number ?? '',
      })
    case 'visit.undo_discharge':
      return t('reports:activity.sentences.visit_undo_discharge', {
        patient: s.patient_name ?? '',
        visit: s.visit_number ?? '',
      })
    case 'bill.add_items':
      return t('reports:activity.sentences.bill_add_items', {
        count: s.item_count ?? 1,
        patient: s.patient_name ?? '',
        visit: s.visit_number ?? '',
      })
    case 'bill.cancel_item':
      return t('reports:activity.sentences.bill_cancel_item', {
        visit: s.visit_number ?? '',
        reason: s.reason ?? '',
      })
    case 'bill.take_off_return':
      return t('reports:activity.sentences.bill_take_off_return', {
        visit: s.visit_number ?? '',
      })
    case 'bill.set_price':
      return t('reports:activity.sentences.bill_set_price', {
        amount: amt,
        visit: s.visit_number ?? '',
      })
    case 'payment.record':
      return t('reports:activity.sentences.payment_record', {
        amount: amt,
        method,
        patient: s.patient_name ?? s.visit_number ?? '',
        receipt: s.receipt_number ?? '',
      })
    case 'payment.refund':
      return t('reports:activity.sentences.payment_refund', {
        amount: amt,
        method,
        patient: s.patient_name ?? s.visit_number ?? '',
        receipt: s.receipt_number ?? '',
      })
    case 'payment.correct':
      return t('reports:activity.sentences.payment_correct', {
        visit: s.visit_number ?? '',
        receipt: s.receipt_number ?? '',
      })
    case 'cash.close':
      return t('reports:activity.sentences.cash_close', { amount: amt })
    case 'dispense.record':
      return t('reports:activity.sentences.dispense_record', {
        patient: s.patient_name ?? '',
        visit: s.visit_number ?? '',
      })
    case 'dispense.return':
      return t('reports:activity.sentences.dispense_return', {
        patient: s.patient_name ?? '',
        visit: s.visit_number ?? '',
      })
    case 'stock.receive':
      return t('reports:activity.sentences.stock_receive', {
        count: s.line_count ?? 0,
        supplier: s.supplier ?? '',
      })
    case 'stock.transfer':
      return t('reports:activity.sentences.stock_transfer', {
        count: s.line_count ?? 0,
      })
    case 'stock.give':
      return t('reports:activity.sentences.stock_give', {
        count: s.line_count ?? 0,
        department: s.department ?? '',
      })
    case 'stock.remove':
      return s.product_name && s.quantity
        ? t('reports:activity.sentences.stock_remove_named', {
            qty: s.quantity,
            name: s.product_name,
            location: s.location ?? '',
            reason: s.reason ?? '',
          })
        : t('reports:activity.sentences.stock_remove', {
            count: s.line_count ?? 0,
            location: s.location ?? '',
            reason: s.reason ?? '',
          })
    case 'stock.count':
      return s.diff_count !== undefined
        ? t('reports:activity.sentences.stock_count_diff', {
            count: s.line_count ?? 0,
            diff: s.diff_count ?? 0,
            location: s.location ?? '',
          })
        : t('reports:activity.sentences.stock_count', {
            count: s.line_count ?? 0,
            location: s.location ?? '',
          })
    case 'stock.opening':
      return t('reports:activity.sentences.stock_opening', {
        count: s.line_count ?? 0,
      })
    case 'service.save':
      return t('reports:activity.sentences.service_save', {
        name: s.service_name ?? '',
      })
    case 'product.save':
      return s.old_price !== undefined && s.new_price !== undefined
        ? t('reports:activity.sentences.product_save_price', {
            name: s.product_name ?? '',
            oldPrice: s.old_price,
            newPrice: s.new_price,
            currency,
          })
        : t('reports:activity.sentences.product_save', {
            name: s.product_name ?? '',
          })
    case 'barcode.link':
      return t('reports:activity.sentences.barcode_link', {
        name: s.product_name ?? '',
      })
    case 'clinic.save':
      return t('reports:activity.sentences.clinic_save')
    case 'issue.resolve':
      return s.resolved
        ? t('reports:activity.sentences.issue_resolve_checked', {
            kind: s.issue_kind ?? '',
          })
        : t('reports:activity.sentences.issue_resolve_reopened', {
            kind: s.issue_kind ?? '',
          })
    case 'op.set_aside':
      return t('reports:activity.sentences.op_set_aside')
    case 'staff.create':
      return t('reports:activity.sentences.staff_create', {
        name: s.target_staff_name ?? '',
      })
    case 'staff.set_roles':
      return t('reports:activity.sentences.staff_set_roles', {
        name: s.target_staff_name ?? '',
      })
    case 'staff.reset_password':
      return t('reports:activity.sentences.staff_reset_password', {
        name: s.target_staff_name ?? '',
      })
    case 'staff.set_active':
      return t('reports:activity.sentences.staff_set_active', {
        name: s.target_staff_name ?? '',
      })
    case 'staff.activate':
      return t('reports:activity.sentences.staff_activate', {
        name: s.target_staff_name ?? '',
      })
    case 'staff.set_name':
      return t('reports:activity.sentences.staff_set_name', {
        name: s.target_staff_name ?? '',
      })
    default:
      return t('reports:activity.sentences.fallback')
  }
}

export function ActivityLogSection({
  hospitalCode,
  clinic,
  activeStaffId,
  todayDateKey,
}: {
  hospitalCode: string
  clinic: ClinicRecord
  activeStaffId: string
  todayDateKey: string
}) {
  const { t, i18n } = useTranslation(['reports', 'cashier'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const { setExportSpec, setHeading } = useReportsLayoutContext()
  const meta = useReportsStaffAndSyncMeta(hospitalCode, clinic.id)

  const [dateFilter, setDateFilter] = useState(todayDateKey)
  const [staffFilter, setStaffFilter] = useState('')
  const [aboutQuery, setAboutQuery] = useState('')
  const [aboutHits, setAboutHits] = useState<ActivitySubjectHit[]>([])
  const [selectedAbout, setSelectedAbout] = useState<ActivitySubjectHit | null>(
    null,
  )

  const requestVersion = useRef(0)
  const hasShownRows = useRef(false)
  const [rows, setRows] = useState<ActivityLogRow[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [updating, setUpdating] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [offlineError, setOfflineError] = useState(false)

  useEffect(() => {
    setHeading(t('reports:activity.title'))
    setExportSpec(null)
  }, [setExportSpec, setHeading, t])

  // Search local records only for "About" — server is not called until one is chosen
  useEffect(() => {
    if (selectedAbout) return
    const q = aboutQuery.trim()
    if (q.length < 2) {
      setAboutHits([])
      return
    }
    let cancelled = false
    const timer = globalThis.setTimeout(() => {
      void searchActivitySubjects(hospitalCode, clinic.id, q).then((hits) => {
        if (!cancelled) setAboutHits(hits)
      })
    }, 120)
    return () => {
      cancelled = true
      globalThis.clearTimeout(timer)
    }
  }, [aboutQuery, clinic.id, hospitalCode, selectedAbout])

  const loadPage = useCallback(
    async (cursor?: { time: string; id: string }) => {
      if (!activeStaffId) return
      const version = ++requestVersion.current
      if (!cursor) setUpdating(true)
      if (cursor) {
        setLoadingMore(true)
      } else {
        setLoading(!hasShownRows.current)
        setOfflineError(false)
      }
      const res = await fetchActivityLog({
        hospitalCode,
        staffId: activeStaffId,
        date: selectedAbout ? null : dateFilter || null,
        filterStaffId: staffFilter || null,
        recordIds: selectedAbout ? selectedAbout.recordIds : null,
        beforeTime: cursor?.time ?? null,
        beforeId: cursor?.id ?? null,
        limit: 50,
      })
      if (version !== requestVersion.current) return
      setUpdating(false)
      if (res.kind !== 'ok') {
        setOfflineError(true)
        setLoading(false)
        setLoadingMore(false)
        return
      }
      hasShownRows.current = true
      setOfflineError(false)
      if (cursor) {
        setRows((prev) => [...prev, ...res.data.rows])
      } else {
        setRows(res.data.rows)
      }
      setHasMore(res.data.has_more)
      setLoading(false)
      setLoadingMore(false)
    },
    [activeStaffId, dateFilter, hospitalCode, selectedAbout, staffFilter],
  )

  useEffect(() => {
    void loadPage()
    return () => {
      requestVersion.current += 1
    }
  }, [loadPage])

  const columns = useMemo<readonly DataTableColumn<ActivityLogRow>[]>(
    () => [
      {
        key: 'time',
        header: t('reports:activity.colTime'),
        render: (row) => (
          <BodyText weight="bold" numeric>
            {selectedAbout || !dateFilter
              ? formatDateTime(row.device_time, lang, clinic.time_zone)
              : formatTime(row.device_time, lang, clinic.time_zone)}
          </BodyText>
        ),
      },
      {
        key: 'who',
        header: t('reports:activity.colWho'),
        render: (row) => row.staff_name,
      },
      {
        key: 'device',
        header: t('reports:activity.colComputer'),
        render: (row) => row.device_label,
      },
      {
        key: 'what',
        header: t('reports:activity.colWhat'),
        render: (row) =>
          formatOpSentence(
            row,
            (key, opts) => String(t(key as never, opts as never)),
            clinic.currency,
            lang,
          ),
      },
    ],
    [clinic.currency, clinic.time_zone, lang, t, selectedAbout, dateFilter],
  )

  const staffOptions = useMemo(
    () => [
      { value: '', label: t('reports:activity.everyone') },
      ...(meta?.staff ?? []).map((s) => ({
        value: s.id,
        label: s.full_name,
      })),
    ],
    [meta?.staff, t],
  )

  const lastRow = rows[rows.length - 1]

  return (
    <OfficeSection card>
      <div className="flex flex-wrap items-end gap-3">
        <Field
          label={t('reports:activity.dateLabel')}
          type="date"
          disabled={selectedAbout !== null}
          value={dateFilter}
          onChange={(val) => setDateFilter(val)}
        />
        <div className="flex flex-col gap-1">
          <HelpText>{t('reports:activity.whoLabel')}</HelpText>
          <InlineSelect
            ariaLabel={t('reports:activity.whoLabel')}
            value={staffFilter}
            onChange={setStaffFilter}
            options={staffOptions}
          />
        </div>
        <div className="min-w-64 flex-1">
          <div className="flex flex-col gap-1">
            {selectedAbout ? (
              <div className="flex flex-wrap items-center gap-2">
                <Status tone="info" label={selectedAbout.label} />
                <Button
                  type="button"
                  variant="other"
                  onClick={() => {
                    setSelectedAbout(null)
                    setAboutQuery('')
                    setAboutHits([])
                  }}
                >
                  {t('reports:activity.showEverything')}
                </Button>
              </div>
            ) : (
              <SearchBox
                label={t('reports:activity.aboutLabel')}
                placeholder={t('reports:activity.aboutPlaceholder')}
                value={aboutQuery}
                onChange={setAboutQuery}
                autoFocus={false}
                clearOnSelect={false}
                emptyText={t('reports:activity.noMatches')}
                results={aboutHits.map((hit) => ({
                  id: hit.key,
                  name: hit.label,
                  meta:
                    hit.subLabel ||
                    (hit.kind === 'patient'
                      ? t('reports:activity.kindPatient')
                      : hit.kind === 'receipt'
                        ? t('reports:activity.kindReceipt')
                        : t('reports:activity.kindBill')),
                }))}
                onSelect={(res) => {
                  const hit = aboutHits.find((h) => h.key === res.id)
                  if (hit) {
                    setSelectedAbout(hit)
                    setAboutHits([])
                  }
                }}
              />
            )}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <BodyText weight="bold">
          {t(
            updating
              ? 'reports:accountant.updatingActivity'
              : selectedAbout
                ? 'reports:accountant.subjectHistory'
                : 'reports:accountant.hospitalActivity',
          )}
        </BodyText>
        {selectedAbout ? (
          <Status tone="info" label={t('reports:accountant.allDates')} />
        ) : (
          <Button variant="link" onClick={() => setDateFilter(todayDateKey)}>
            {t('reports:accountant.today')}
          </Button>
        )}
      </div>
      {offlineError ? (
        <Notice
          tone="warn"
          title={t('reports:activity.offlineTitle')}
          body={t('reports:activity.offlineBody')}
          action={
            <Button
              type="button"
              variant="other"
              onClick={() => void loadPage()}
            >
              {t('reports:activity.tryAgain')}
            </Button>
          }
        />
      ) : loading ? (
        <LoadingRows rows={6} />
      ) : rows.length === 0 ? (
        <EmptyState
          title={t('reports:activity.emptyTitle')}
          body={t('reports:activity.emptyBody')}
        />
      ) : (
        <>
          <DataTable office columns={columns} rows={rows} />
          {hasMore && lastRow ? (
            <div className="flex justify-center pt-2">
              <Button
                type="button"
                variant="other"
                loading={loadingMore}
                onClick={() =>
                  void loadPage({ time: lastRow.device_time, id: lastRow.id })
                }
              >
                {t('reports:activity.showMore')}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </OfficeSection>
  )
}
