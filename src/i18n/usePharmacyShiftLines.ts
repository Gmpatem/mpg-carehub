import { useTranslation } from 'react-i18next'
import type { PharmacyShiftReportRow } from '@/components/shared/PharmacyShiftReportPopup'
import { formatDayMonthYear, formatTime } from '@/lib/format'
import { countWithUnit, type ShiftProductRow } from '@/rules/dispense'
import { dateKeyFromIso } from '@/rules/reports'

/** The words and lines about a shift that its page, report and paper share. */
export function usePharmacyShiftLines(timeZone: string | null) {
  const { t, i18n } = useTranslation(['pharmacy', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const day = (iso: string) => formatDayMonthYear(iso, lang, timeZone)
  const time = (iso: string) => formatTime(iso, lang, timeZone)
  const count = (row: ShiftProductRow, n: number) =>
    countWithUnit(
      n,
      { unitName: row.unitName, unitSize: 1, smallestUnitName: row.unitName },
      lang,
    )

  return {
    dayOf: day,
    timeOf: time,
    /** "27 Dec 2026 · 08:03 – 17:00" */
    periodOf: (from: string | null, to: string) =>
      from
        ? `${day(from)} · ${time(from)} – ${
            dateKeyFromIso(from, timeZone) === dateKeyFromIso(to, timeZone)
              ? ''
              : `${day(to)} · `
          }${time(to)}`
        : `${day(to)} · ${time(to)}`,
    reasonOf: (codes: readonly string[]) =>
      codes
        .map((code) =>
          t(`pharmacy:shift.reasons.${code}`, { defaultValue: code }),
        )
        .join(', ') || '—',
    reportRows: (rows: readonly ShiftProductRow[]): PharmacyShiftReportRow[] =>
      rows.map((r) => ({
        id: r.id,
        name: r.name,
        given: count(r, r.givenOut),
        returned: count(r, r.takenBack),
        removed: count(r, r.removed),
        reason:
          r.removed > 0
            ? r.reasons
                .map((code) =>
                  t(`pharmacy:shift.reasons.${code}`, { defaultValue: code }),
                )
                .join(', ') || '—'
            : '—',
      })),
  }
}
